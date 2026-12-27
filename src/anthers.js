import * as T from 'three'
import { GRAINS, lip, V, smooth, mix, TAU } from './anatomy.js'
import { instance, instances } from './geometry.js'
import { residue } from './pollenkitt.js'

const { cos, sin, PI } = Math

// Local Y runs along the connective. Keep the exposed face of the +X sac
// on the packing ellipse used for pollen and the tips of the tarsi.
export function sac(x, y, z, out = V()) {
  const groove = 1 - smooth(0, 0.294, Math.abs(x) / Math.max(0.001, Math.hypot(x, z)))
  const back = smooth(0, -0.7, x)
  return out.set(
    x * (1 - back * (0.13 + 0.14 * y)),
    y * (1 - 0.14 * groove * (1 - y * y)) + back * 0.063,
    z * (1 - 0.47 * groove - back * (0.08 - 0.1 * sin(3 * y))) + 0.095 * back * y
  )
}

export function pollenBed() {
  const geometry = new T.SphereGeometry(1, 32, 18)
  const { position } = geometry.attributes
  const p = V()
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i)
    sac(p.x, p.y, p.z, p).toArray(position.array, i * 3)
  }
  geometry.computeVertexNormals()
  return geometry
}

// Project flakes onto the actual split sac, just outside each pickup
// mark. They stay behind even when the departing grain changes host.
export function loosePowder(parent, sacs) {
  const dust = residue(parent, GRAINS * 3)
  const matrix = new T.Matrix4()
  sacs.getMatrixAt(0, matrix)
  const inverse = matrix.clone().invert()
  const normals = new T.Matrix3().getNormalMatrix(matrix)
  const direction = V(),
    point = V(),
    axis = V()
  return (grains) => {
    dust.count = 0
    for (const g of grains) {
      if (!g.imprint) continue
      direction.copy(g.imprint).applyMatrix4(inverse)
      for (let j = 0; j < 3; j++) {
        const a = g.patch * TAU + j * 2.2
        const r = g.radius * (0.57 + 0.35 * sin(g.id + j))
        point
          .set(0, (r * cos(a)) / lip.length, (r * sin(a)) / lip.radius)
          .add(direction)
          .normalize()
        axis.copy(point).applyMatrix3(normals).normalize()
        sac(point.x, point.y, point.z, point).applyMatrix4(matrix)
        const w = g.radius * (0.15 + 0.057 * cos(a + g.id))
        instance(dust, dust.count++, point, w, w, w, axis)
      }
    }
    dust.instanceMatrix.needsUpdate = true
    dust.boundingSphere = null
  }
}

// Each chamber splits lengthwise. Its wall rolls away from the middle
// before the ends open. The last two rows curl back, revealing a thin rim.
const cols = 7
function valves(phase, rows) {
  const stride = (rows + 1) * (cols + 1)
  const geometry = new T.BufferGeometry()
  const position = new T.BufferAttribute(new Float32Array(4 * stride * 3), 3).setUsage(T.DynamicDrawUsage)
  const color = new T.BufferAttribute(new Float32Array(position.array.length), 3)
  const uv = new T.BufferAttribute(new Float32Array(4 * stride * 2), 2)
  const indices = []
  for (let face = 0; face < 4; face++) {
    for (let row = 0; row <= rows; row++) {
      for (let c = 0; c <= cols; c++) {
        const k = face * stride + row * (cols + 1) + c
        const edge = smooth(3, 6, c)
        const t = row / rows
        const vein = 0.95 + 0.19 * sin(4.1 * c + phase + t * 13) + 0.16 * cos(21 * t + face)
        color.setXYZ(k, (0.71 + 0.78 * edge) * vein, (0.36 + 0.72 * edge) * vein, (0.11 + 0.44 * edge) * vein)
        uv.setXY(
          k,
          0.07 + 0.84 * t + 0.032 * sin(face + c + 7 * t),
          0.04 + face * 0.244 + 0.026 * c + 0.017 * cos(15 * t + face)
        )
        if (c === cols || row === rows) continue
        const b = k + cols + 1
        if (face === 0 || face === 3) indices.push(k, b, k + 1, b, b + 1, k + 1)
        else indices.push(k, k + 1, b, b, k + 1, b + 1)
      }
    }
  }
  geometry.setAttribute('position', position)
  geometry.setAttribute('color', color)
  geometry.setAttribute('uv', uv)
  geometry.setIndex(indices)
  geometry.boundingSphere = new T.Sphere(V(), 1.5)
  let previous
  function open(age) {
    const maturity = smooth(31 + phase, 59 + phase, age)
    if (maturity === previous) return
    previous = maturity
    const shape = V()
    for (let face = 0; face < 4; face++) {
      const side = face < 2 ? 1 : -1,
        sign = face % 2 ? -1 : 1
      for (let row = 0; row <= rows; row++) {
        const y = sin(PI * (row / rows - 0.5)) * 0.992
        const radius = Math.sqrt(1 - y * y)
        const wave = sin(phase + face * 2.14 + y * 5.7)
        const slit = smooth(0.27 * y * y + 0.044 * wave, 0.83 + 0.15 * y * y, maturity)
        const wrinkle = 0.017 * sin(24 * y + face * 3.7) + 0.012 * cos(39 * y - phase) + 0.009 * sin(70 * y + face)
        const curl = slit * (1.32 + 0.085 * wave + 0.045 * sin(13 * y + face) + wrinkle)
        for (let c = 0; c <= cols; c++) {
          const u = Math.min(1, c / 5)
          const a = mix(1.54, 0.004 + curl, u) + Math.max(0, c - 5) * (0.011 + 0.019 * slit)
          const turn = c === 6 ? 0.097 : c === 7 ? 0.032 : 0.04 * u ** 4
          const r = radius * (1.019 + turn * (0.21 + 0.79 * slit) + (0.027 * wave - wrinkle) * u)
          const x = side * r * cos(a),
            z = sign * r * sin(a)
          const k = face * stride + row * (cols + 1) + c
          sac(x, y, z, shape)
          // The rim lifts clear of the bed as it curls into the cleft.
          const lift = slit * smooth(0, 5, c) * (0.58 + 0.13 * wave)
          position.setXYZ(k, shape.x, shape.y, mix(shape.z, z, lift))
        }
      }
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
  }
  return { geometry, open }
}

// Shared meshes per ripening cohort keep the actual moving wall in the
// picking and shadow passes. The pollen bed carries the same transforms.
export function chambers(parent, anthers, strands, second) {
  const dust = anthers.material.map
  const skin = new T.MeshStandardMaterial({
    vertexColors: true,
    map: dust,
    bumpMap: dust,
    bumpScale: 0.0025,
    side: T.DoubleSide,
    roughness: 0.62,
    emissiveMap: dust,
    emissive: 0xffa534,
    emissiveIntensity: 0.225,
  })
  // Reserve the fine folds for the single lip seen at pollen scale.
  const cohort = (s) => Math.round((s.delay + 6) / 6)
  const phases = [-5, 0, 5]
  if (!second) phases.push(phases[cohort(strands[0])])
  const batches = phases.map((phase, group) => {
    const slots = []
    for (let i = 0; i < strands.length; i++) {
      if ((!second && i === 0 ? 3 : cohort(strands[i])) === group) slots.push(i)
    }
    const lid = valves(phase, group === 3 ? 72 : 12)
    const mesh = instances(parent, skin, slots.length, lid.geometry)
    mesh.name = 'Anther valves'
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    const tint = new T.Color()
    for (const [k, id] of slots.entries()) {
      const tone = 0.5 + 0.5 * cos(id * TAU * 0.386)
      mesh.setColorAt(k, tint.setRGB(0.86 + tone * 0.33, 0.67 + tone * 0.54, 0.44 + tone * 0.6))
    }
    return { slots, mesh, open: lid.open }
  })
  return (age, moved) => {
    for (const { slots, mesh, open } of batches) {
      open(age)
      if (!moved) continue
      const data = anthers.instanceMatrix.array
      for (const [k, id] of slots.entries())
        mesh.instanceMatrix.array.set(data.subarray(id * 16, id * 16 + 16), k * 16)
      mesh.instanceMatrix.needsUpdate = true
      mesh.boundingSphere = anthers.boundingSphere
    }
  }
}
