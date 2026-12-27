import * as T from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { FPS, GRAINS, TAU, V, clamp, lip, random, smooth } from './anatomy.js'
import { instance, instances, MICRO_CASTERS } from './geometry.js'
import { sac } from './anthers.js'

// Powder and chips on the wall of the donor's exposed chamber, below the
// scale of the individually tracked grains. One irregular, dimpled fragment
// is instanced with different proportions and orientations.
function fragment() {
  const piece = mergeVertices(new T.IcosahedronGeometry(1, 1).deleteAttribute('uv'))
  const { position } = piece.attributes
  const tint = new T.BufferAttribute(new Float32Array(position.count * 3), 3)
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    const d = Math.sin(10.5 * x + 3 * y) * Math.cos(9 * z - x)
    const r = 1 + 0.2 * d - 0.28 * smooth(0.76, 1, y)
    position.setXYZ(i, x * r, y * r, z * r)
    const value = 0.78 + 0.18 * y + 0.21 * d
    tint.setXYZ(i, value, value * (0.88 + 0.19 * d), value * 0.78)
  }
  piece.computeVertexNormals()
  return piece.setAttribute('color', tint)
}

export function powderLayer(core, sacs) {
  const material = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.76,
    emissive: 0x321401,
  })
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      // Diffuse return from the surrounding gold walls, as on the exine.
      outgoingLight+=diffuseColor.rgb*vec3(.32,.235,.085);
      #include <opaque_fragment>
    `
    )
  }
  const count = 2640
  const bed = instances(core, material, count, fragment(), false)
  bed.name = 'Loose anther powder'
  bed.layers.enable(MICRO_CASTERS)
  bed.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const matrix = new T.Matrix4()
  sacs.getMatrixAt(0, matrix)
  const back = matrix.clone().invert()
  const normals = new T.Matrix3().getNormalMatrix(matrix)
  const axis = V(),
    dir = V(),
    point = V()
  function seat(unit, out) {
    return sac(unit.x, unit.y, unit.z, out).applyMatrix4(matrix)
  }

  // Uniforms and displaced fragments use exactly the same brush footprints.
  const marks = Array.from({ length: GRAINS }, () => new T.Vector4())
  const spans = Array.from({ length: GRAINS }, () => new T.Vector3())
  const lifted = { value: 0 }
  const flakes = []
  const sides = Array.from({ length: GRAINS }, () => V())
  const offset = V()
  const orient = new T.Quaternion(),
    roll = new T.Quaternion()
  const yAxis = V(0, 1, 0)
  const tint = new T.Color(),
    honey = new T.Color(0xff971b),
    lemon = new T.Color(0xffd258)
  function place(f, force, across) {
    const { index, base, radius, ratio, angle, lift } = f
    // Move the loosened clump across the grain of the sac, then project
    // back onto its curved surface. The lower edge stays embedded.
    dir.copy(base)
    if (force) {
      const a = (force * across) / (lip.radius * Math.max(0.45, Math.hypot(base.x, base.z)))
      const x = base.x * Math.cos(a) - base.z * Math.sin(a)
      dir.z = base.z * Math.cos(a) + base.x * Math.sin(a)
      dir.x = x
    }
    axis.copy(dir).applyMatrix3(normals).normalize()
    const r = radius * (1 - force * f.loss)
    seat(dir, point).addScaledVector(axis, r * (lift + 0.19 * force))
    orient.setFromUnitVectors(yAxis, axis).multiply(roll.setFromAxisAngle(yAxis, angle + force * 1.83))
    instance(bed, index, point, r * ratio, r * 0.86, r / ratio, orient)
  }

  function seed(grains) {
    // An undisturbed grain can also be nudged by its neighbours before
    // being picked up. Its origin alone defines the untouched powder.
    const rng = random(128 + 1e6 * grains[0].patch)
    const sites = grains.map((g) => ({ foot: g.origin.clone().applyMatrix4(back).normalize(), radius: g.radius }))
    // Nest the coarse crumbs around the bases of the intact grains. Small
    // satellites also occur in irregular islands well outside that patch.
    let cluster = 0
    while (flakes.length < count) {
      const anchor = sites[cluster++ % sites.length]
      const crowded = cluster <= GRAINS * 3
      const azimuth = TAU * rng()
      const dist = (0.69 + 0.75 * rng()) * anchor.radius
      const y = crowded ? anchor.foot.y + (Math.cos(azimuth) * dist) / lip.length : (rng() - 0.5) * 1.96
      const a = crowded
        ? Math.atan2(anchor.foot.z, anchor.foot.x) + (Math.sin(azimuth) * dist) / lip.radius
        : (rng() - 0.5) * 2.74
      const radius = (0.0023 + 0.004 * rng() ** 2) * (crowded ? 1.08 : 1)
      const group = 4 + Math.floor(11 * rng())
      const color = rng()
      for (let j = 0; j < group && flakes.length < count; j++) {
        const index = flakes.length
        const size = j ? radius * (0.17 + 0.64 * rng() ** 2) : radius
        const spread = j ? (0.54 + 2.78 * rng()) * radius : 0
        const turn = TAU * rng()
        const u = clamp(y + (spread * Math.cos(turn)) / lip.length, -0.978, 0.978)
        const v = clamp(a + (spread * Math.sin(turn)) / lip.radius, -1.35, 1.35)
        const w = Math.sqrt(1 - u * u)
        const base = V(w * Math.cos(v), u, w * Math.sin(v))
        const pos = seat(base, V())
        const f = {
          index,
          base,
          radius: size,
          ratio: 0.81 + 0.57 * rng(),
          angle: TAU * rng(),
          lift: 0.08 + 0.46 * rng(),
          loss: rng() < 0.27 ? 0.95 : 0.09 + 0.32 * rng(),
          edge: 0.86 + 0.41 * rng(),
          pos,
        }
        flakes.push(f)
        tint
          .copy(honey)
          .lerp(lemon, 0.65 * color + 0.35 * rng())
          .multiplyScalar(0.8 + 0.47 * rng())
        bed.setColorAt(index, tint)
        place(f, 0, 0)
      }
    }
    bed.instanceColor.needsUpdate = true
    bed.instanceMatrix.needsUpdate = true
    bed.computeBoundingSphere()
    bed.boundingSphere.radius += 0.04
  }

  function update(flower) {
    const grains = flower.pollen
    if (!flakes.length) seed(grains)
    let changed = false,
      k = 0
    for (const g of grains) {
      if (!g.rake) continue
      dir.copy(g.imprint).applyMatrix4(back).normalize()
      seat(dir, point)
      const { back: reverse, forward } = g.rake
      const pressure = smooth(0, 0.22, flower.age - g.picked / FPS)
      const mark = marks[k],
        span = spans[k]
      if (
        !point.equals(mark) ||
        mark.w !== g.radius ||
        span.x !== reverse ||
        span.y !== forward ||
        span.z !== pressure
      ) {
        changed = true
        mark.set(point.x, point.y, point.z, g.radius)
        span.set(reverse, forward, pressure)
        sides[k].set(-dir.z, 0, dir.x).normalize().transformDirection(matrix)
      }
      k++
    }
    if (!changed && lifted.value === k) return
    lifted.value = k
    // Overlapping strokes sweep a fleck only once. Always start from its
    // rest site so a time jump and a slow traversal leave identical ridges.
    for (const f of flakes) {
      let force = 0,
        across = 0
      for (let i = 0; i < lifted.value; i++) {
        const mark = marks[i],
          span = spans[i]
        offset.subVectors(f.pos, mark)
        const dx = offset.dot(lip.axis) / mark.w
        if (dx < -span.x - 1.28 || dx > span.y + 1.28) continue
        offset.addScaledVector(lip.axis, -mark.w * clamp(dx, -span.x, span.y))
        const dist = offset.lengthSq() / (mark.w * mark.w)
        if (dist >= f.edge * f.edge) continue
        const w = span.z * smooth(f.edge * f.edge, 0.07, dist)
        if (w > force) {
          const d = offset.dot(sides[i])
          force = w
          across = Math.sign(d) * mark.w * f.edge - d
        }
      }
      if (!force && !f.moved) continue
      f.moved = force > 0
      place(f, force, across)
    }
    bed.instanceMatrix.needsUpdate = true
  }
  return { bed, marks, spans, lifted, update }
}
