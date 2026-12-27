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

// A split sac is long and narrow. Resolve contact along a separating plane,
// using the projected half-width of the two tilted chambers, including the
// curled rims. The pollen-bearing lip is the fixed reference for the brush.
export function antherContacts(strands, tips, anthers) {
  const shade = recess(anthers)
  shadeFacing(anthers.material)
  const pairs = []
  const d = V(),
    side = V(),
    axis = V()
  const twist = new T.Quaternion()
  for (const [i, s] of strands.entries()) {
    s.tip = tips[i]
    s.free = V()
    s.tilt = new T.Quaternion()
    s.pole = V()
    s.radius2 = (1.17 * s.r) ** 2
    s.elongation = (1.09 * s.h) ** 2 - s.radius2
    s.shade = V()
  }
  function extent(s, n) {
    return Math.sqrt(s.radius2 + s.elongation * n.dot(s.pole) ** 2)
  }
  function separatingAxis(n, a, b) {
    const u = -0.42 * n.dot(a.pole),
      v = -0.42 * n.dot(b.pole)
    return n.addScaledVector(a.pole, u).addScaledVector(b.pole, v).normalize()
  }
  function darken(s, n, amount) {
    s.shade.addScaledVector(n, amount)
    s.loss += Math.abs(amount)
  }
  return (wall) => {
    let count = 0
    for (let i = 0; i < strands.length; i++) {
      const a = strands[i]
      a.give = i ? 1 / (1.3 + 9 * a.r + 0.94 * Math.max(0, a.load)) : 0
      a.lastPush = -1
      a.tip.copy(a.free)
      a.pole.copy(a.axis).applyQuaternion(a.tilt)
      a.shade.set(0, 0, 0)
      a.loss = 0
      for (let j = 0; j < i; j++) {
        const b = strands[j]
        d.subVectors(a.free, b.free)
        const r2 = d.lengthSq()
        if (r2 > (a.h + b.h + 0.48) ** 2) continue
        const pair = (pairs[count++] ??= { n: V() })
        pair.a = a
        pair.b = b
        // At a head-on encounter favour the sides the stems grow towards.
        // The same bud must open identically after a seek in either direction.
        const n = pair.n.copy(d)
        if (r2 < 0.09)
          n.addScaledVector(side.subVectors(a.rest, b.rest).normalize(), 0.093 * smooth(0.09, 0, r2))
        separatingAxis(n, a, b)
        pair.width = extent(a, n) + extent(b, n)
      }
    }
    // Alternate sweeps to distribute the pressure through a crowded cluster.
    // The free end slides less when a foot is already planted.
    for (let pass = 0; pass < 11; pass++) {
      for (let k = 0; k < count; k++) {
        const pair = pairs[pass % 2 ? count - 1 - k : k]
        const { a, b, n } = pair
        if (a.lastPush < pass - 1 && b.lastPush < pass - 1) continue
        let gap = d.subVectors(a.tip, b.tip).dot(n) - pair.width
        if (gap >= 0.026) continue
        // A tip pinned against a petal has to slip around its neighbour.
        // Follow the bent stems without flipping sides at a grazing contact.
        if (pass % 3 === 2) {
          n.lerp(separatingAxis(axis.copy(d), a, b), 0.49 * smooth(0.026, -0.018, gap)).normalize()
          pair.width = extent(a, n) + extent(b, n)
          gap = d.dot(n) - pair.width
          if (gap >= 0.026) continue
        }
        const push = (gap < -0.026 ? -gap : (0.026 - gap) ** 2 / 0.104) / (a.give + b.give)
        a.tip.addScaledVector(n, a.give * push)
        b.tip.addScaledVector(n, -b.give * push)
        a.lastPush = b.lastPush = pass
      }
      for (const s of strands) {
        // Only a moved tip can acquire a new contact with the petal.
        if (s.lastPush !== pass || !s.give) continue
        const r = Math.sqrt(s.tip.x * s.tip.x + s.tip.y * s.tip.y)
        const limit = Math.max(0.08, wall.radius(s.tip) - s.h - 0.031)
        if (r > limit) {
          s.tip.x *= limit / r
          s.tip.y *= limit / r
        }
      }
    }
    for (const s of strands) {
      d.subVectors(s.tip, s.free)
      const torque = axis.crossVectors(s.tangent.at(-1), d).addScaledVector(s.pole, 0.48 * d.dot(s.pole))
      const amount = torque.length()
      if (amount > 1e-8)
        s.tilt.premultiply(twist.setFromAxisAngle(axis.normalize(), (0.23 * amount) / (0.22 + amount)))
      s.pole.copy(s.axis).applyQuaternion(s.tilt)
    }
    for (let k = 0; k < count; k++) {
      const { a, b, n } = pairs[k]
      const gap = d.subVectors(a.tip, b.tip).dot(n) - extent(a, n) - extent(b, n)
      const weight = smooth(0.128, 0, gap) * smooth(0.6, 0.23, d.length())
      darken(a, n, -weight)
      darken(b, n, weight)
    }
    for (const [i, s] of strands.entries()) {
      const v = s.shade
      shade.setXYZW(i, v.x, v.y, v.z, s.loss)
    }
    shade.needsUpdate = true
  }
}

// Ambient light falls off on the sides facing another chamber. Both the
// powder bed and the rolling valves use the same object-space direction.
function recess(mesh) {
  const field = new T.InstancedBufferAttribute(new Float32Array(mesh.count * 4), 4).setUsage(T.DynamicDrawUsage)
  mesh.geometry.setAttribute('recess', field)
  return field
}

function shadeFacing(material) {
  const prepare = material.onBeforeCompile
  material.onBeforeCompile = (shader, renderer) => {
    prepare.call(material, shader, renderer)
    shader.vertexShader =
      'attribute vec4 recess; varying float vShade;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
       vec3 face=normalize(mat3(instanceMatrix)*position);
       float toward=dot(face,recess.xyz)/max(.24,length(recess.xyz));
       vShade=min(1.,recess.w)*smoothstep(.06,.91,toward)+.12*min(2.,recess.w);`
      )
    shader.fragmentShader =
      'varying float vShade;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `outgoingLight*=exp(-vec3(.69,1.07,1.36)*vShade);
       #include <opaque_fragment>`
      )
  }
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
    emissiveIntensity: 0.065,
  })
  shadeFacing(skin)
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
    const shade = recess(mesh)
    mesh.name = 'Anther valves'
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    const tint = new T.Color()
    for (const [k, id] of slots.entries()) {
      const tone = 0.5 + 0.5 * cos(id * TAU * 0.386)
      mesh.setColorAt(k, tint.setRGB(0.86 + tone * 0.33, 0.67 + tone * 0.54, 0.44 + tone * 0.6))
    }
    return { slots, mesh, shade, open: lid.open }
  })
  return (age, moved) => {
    for (const { slots, mesh, shade, open } of batches) {
      open(age)
      if (!moved) continue
      const data = anthers.instanceMatrix.array
      for (const [k, id] of slots.entries()) {
        mesh.instanceMatrix.array.set(data.subarray(id * 16, id * 16 + 16), k * 16)
        shade.copyAt(k, anthers.geometry.attributes.recess, id)
      }
      shade.needsUpdate = true
      mesh.instanceMatrix.needsUpdate = true
      mesh.boundingSphere = anthers.boundingSphere
    }
  }
}
