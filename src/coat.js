import * as T from 'three'
import {
  ANTHER,
  ANTHER_OFFSET,
  STIGMA,
  STIGMA_OFFSET,
  V,
  FPS,
  GRAINS,
  inFlower,
  smooth,
  random,
} from './anatomy.js'
import { instance, mesh, MICRO_CASTERS } from './geometry.js'
import { resistance } from './pollen.js'
import { residue } from './pollenkitt.js'

const organs = [ANTHER.clone().sub(ANTHER_OFFSET), STIGMA.clone().sub(STIGMA_OFFSET)]
// Put most of the arc length samples where a loaded hair curls round the
// exine. Each cross section is an ellipse with two independent terminal tips.
const lengths = [0, 0.275, 0.49, 0.605, 0.672, 0.728, 0.78, 0.865, 0.94, 1]
export const shaftVertices = (lengths.length - 1) * 4 + 2
const weights = lengths.map((t) => t ** 1.43)

// Bind to real guard hairs on opposite sides of the pickup spot. Sorting
// by contact time makes the same follicles carry a grain after a seek.
function follicles(hairs) {
  const bound = Array(hairs.length).fill(null)
  const scores = new Float32Array(4),
    best = new Int32Array(4)
  const delta = V()
  return (grains, approaching) => {
    bound.fill(null)
    const taken = grains.filter((g) => g.socket).sort((a, b) => a.picked - b.picked)
    taken.push(...approaching)
    for (const grain of taken) {
      scores.fill(Infinity)
      best.fill(-1)
      for (let i = 0; i < hairs.length; i++) {
        if (bound[i]) continue
        const h = hairs[i]
        delta.subVectors(h.tip, grain.socket)
        const d = delta.lengthSq()
        if (d > 0.017) continue
        const quadrant = (delta.x > 0 ? 1 : 0) + (delta.z > 0 ? 2 : 0)
        const reach = h.root.distanceToSquared(grain.socket)
        const slack = h.root.distanceToSquared(h.tip)
        const score = d + 1.9 * Math.max(0, reach - slack)
        if (score >= scores[quadrant]) continue
        scores[quadrant] = score
        best[quadrant] = i
      }
      for (const i of best) if (i >= 0) bound[i] = grain
    }
    return bound
  }
}

// Only the ventral patch needs flexible shafts. The root never moves on the
// thorax, and pressure bends the distal part more than the anchored base.
export function coat(parent, hairs, material) {
  const geometry = new T.BufferGeometry()
  const rest = new Float32Array(hairs.length * shaftVertices * 3)
  const normals = new Float32Array(rest.length)
  const colors = new Float32Array(rest.length)
  const indices = []
  const rng = random(517)
  const point = V(),
    tangent = V(),
    wide = V(),
    narrow = V()
  hairs.forEach(({ root, n, tip, width, col }, i) => {
    // A swept guard hair has its own twist and a slightly chipped or split
    // margin. The long tine always ends at the simulated point of contact.
    tangent.subVectors(tip, root).normalize()
    wide.copy(width).projectOnPlane(tangent).normalize()
    narrow.crossVectors(tangent, wide)
    const base = i * shaftVertices
    const split = rng() < 0.32
    const twist = (rng() - 0.5) * 1.4
    const bow = (rng() - 0.5) * 0.019
    const lift = 0.002 + rng() * 0.009
    const worn = 0.67 + 0.47 * rng()
    const fork = base + shaftVertices - 2
    const end = fork + 1
    lengths.forEach((t, j) => {
      const k = base + 4 * j
      if (t === 1) {
        tip.toArray(rest, end * 3)
        point.copy(tip)
        if (split) {
          point.lerp(root, 0.004 + 0.019 * rng()).addScaledVector(narrow, (0.77 + 1.26 * rng()) * width.length())
          indices.push(k - 4, k - 2, fork, k - 2, k - 4, end)
        }
        point.toArray(rest, fork * 3)
        for (const dest of [fork, end]) {
          point
            .copy(tangent)
            .addScaledVector(n, 0.29)
            .normalize()
            .toArray(normals, 3 * dest)
          col
            .clone()
            .multiplyScalar(dest === fork ? worn : 1.13)
            .toArray(colors, 3 * dest)
        }
        return
      }
      wide.applyAxisAngle(tangent, j ? twist * (t - lengths[j - 1]) : 0)
      narrow.crossVectors(tangent, wide)
      const center = root
        .clone()
        .lerp(tip, t)
        .addScaledVector(n, lift * Math.sin(t * Math.PI))
        .addScaledVector(wide, bow * Math.sin(t * Math.PI) * (1.4 - t))
      const radius = width.length() * (0.95 + 0.27 * (worn - 0.8)) * (1 - t ** 3.4) ** 0.79
      for (let side = 0; side < 4; side++) {
        const axis = side % 2 ? narrow : wide
        const sign = side < 2 ? 1 : -1
        const offset = (k + side) * 3
        point
          .copy(center)
          .addScaledVector(axis, sign * radius * (side % 2 ? 0.62 : 1))
          .toArray(rest, offset)
        point.copy(axis).multiplyScalar(sign).addScaledVector(n, 0.28).normalize().toArray(normals, offset)
        const tint = 0.58 + 0.53 * t
        colors[offset] = tint * col.r
        colors[offset + 1] = tint * col.g
        colors[offset + 2] = tint * col.b
        const next = k + ((side + 1) % 4)
        if (j === lengths.length - 2) indices.push(k + side, next, split && side < 2 ? fork : end)
        else indices.push(k + side, next, k + side + 4, next, next + 4, k + side + 4)
      }
    })
  })
  const position = new T.BufferAttribute(rest.slice(), 3).setUsage(T.DynamicDrawUsage)
  geometry.setIndex(indices)
  geometry.setAttribute('position', position)
  const normal = new T.BufferAttribute(normals.slice(), 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('normal', normal)
  const tint = new T.BufferAttribute(colors.slice(), 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('color', tint)
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += 0.16
  const shaft = material.clone()
  shaft.side = T.DoubleSide
  shaft.roughness = 0.62
  shaft.emissive.set(0x392714)
  const tuft = mesh(parent, geometry, shaft, false)
  tuft.name = 'Guard hairs'
  tuft.layers.enable(MICRO_CASTERS)
  const dust = residue(parent, GRAINS * 4)
  const delta = V(),
    bent = V(),
    local = V(),
    splay = V(),
    grip = V(),
    radial = V(),
    hook = V()
  const bind = follicles(hairs)
  const stained = new Uint8Array(hairs.length)
  const curled = new Uint8Array(hairs.length)
  const rotation = new T.Quaternion()
  const turn = new T.Quaternion()
  const curve = lengths.map(() => V())
  const baseLine = lengths.map(() => V())
  const last = lengths.length - 1
  const approach = new T.CubicBezierCurve3()
  // Carry the local cross section (including its split tip) through the
  // bend. Only the handful of load-bearing hairs need new surface normals.
  function wrap(h, center, radius, arc, load) {
    const { n, root, tip } = hairs[h]
    const base = h * shaftVertices
    // Join the shaft to a short spiral with matching position and tangent.
    // The spiral tightens until its final point lies on the grain itself.
    const join = 0.78,
      sweep = 0.81
    const angle = arc - sweep
    approach.v0.copy(root)
    approach.v1.lerpVectors(root, tip, 0.34)
    hook.copy(radial).multiplyScalar(Math.sin(angle)).addScaledVector(n, -Math.cos(angle))
    approach.v3.copy(center).addScaledVector(hook, radius * 1.22)
    tangent.copy(radial).multiplyScalar(Math.cos(angle)).addScaledVector(n, Math.sin(angle))
    tangent.multiplyScalar(sweep * 1.22).addScaledVector(hook, -0.22)
    approach.v2.copy(approach.v3).addScaledVector(tangent, (-radius * join) / (3 * (1 - join)))
    for (let j = 0; j <= last; j++) {
      const i = 3 * (base + 4 * j)
      const restSite = baseLine[j]
      if (j === last) restSite.copy(tip)
      else restSite.fromArray(rest, i).lerp(point.fromArray(rest, i + 6), 0.5)
      const t = lengths[j]
      const site = curve[j].copy(restSite).addScaledVector(delta, weights[j])
      if (!j) continue
      if (j === last) {
        site.lerp(grip, load)
        continue
      }
      if (t <= join) approach.getPoint(t / join, hook)
      else {
        const u = (1 - t) / (1 - join)
        const a = arc - sweep * u
        const r = radius * (1 + 0.22 * u)
        hook
          .copy(center)
          .addScaledVector(radial, r * Math.sin(a))
          .addScaledVector(n, -r * Math.cos(a))
      }
      site.lerp(hook, load)
      hook.subVectors(site, center)
      const gap = hook.length()
      const r = radius * (1 + 0.92 * (1 - t))
      if (gap < r) site.addScaledVector(hook, load * (r / Math.max(1e-6, gap) - 1))
    }
    for (let j = 1; j <= last; j++) {
      const to = Math.min(last, j + 1)
      tangent.subVectors(baseLine[to], baseLine[j - 1]).normalize()
      wide.subVectors(curve[to], curve[j - 1]).normalize()
      turn.setFromUnitVectors(tangent, wide)
      for (let s = 0; s < (j === last ? 2 : 4); s++) {
        const offset = 3 * (base + j * 4 + s)
        point
          .fromArray(rest, offset)
          .sub(baseLine[j])
          .applyQuaternion(turn)
          .add(curve[j])
          .toArray(position.array, offset)
        point.fromArray(normals, offset).applyQuaternion(turn).toArray(normal.array, offset)
      }
    }
    curled[h] = 1
  }
  let deformed = false
  return (p, w) => {
    const m = p.moth,
      i = m.supportTarget ?? w.target,
      f = p.flowers[i]
    const inv = rotation.copy(m.q).invert()
    const organ = inFlower(f, organs[i]).sub(m.pos).applyQuaternion(inv)
    const touching = organ.y > -1.09 && m.support > 0.03
    const attached = [],
      approaching = []
    for (const g of w.pollen) {
      if (g.place === 'coat') attached.push(g)
      else if (touching && g.place === (i ? 'stigma' : 'anther')) {
        const local = inFlower(f, g.local).sub(m.pos).applyQuaternion(inv)
        attached.push({ local, radius: g.radius })
        if (!i && w.state === 'sip' && g.dose) {
          const load = smooth(0.62, 1, g.dose / resistance(g, false))
          if (load) approaching.push({ local, socket: local, radius: g.radius, load })
        }
      }
    }
    const loaded = w.pollen.some((g) => g.socket)
    if (!touching && !attached.length && !deformed && !loaded) return
    deformed = touching || attached.length > 0 || loaded
    const bindings = bind(w.pollen, approaching)
    dust.count = 0
    const align = f.q.clone().invert().multiply(m.q)
    const scale = f.scale * f.core
    if (!i) align.premultiply(antherBasis)
    let changedNormals = false
    for (let h = 0; h < hairs.length; h++) {
      const { root, tip, n } = hairs[h]
      bent.copy(tip)
      if (touching) {
        local.subVectors(tip, organ).applyQuaternion(align)
        const d = i
          ? Math.hypot(local.x / 0.228, local.y / 0.161, local.z / 0.151)
          : Math.hypot(local.x / 0.31, local.y / 0.174, local.z / 0.174)
        const pressure = (1 - smooth(0.63, 1.32, d / scale)) * m.support
        bent.addScaledVector(n, -0.058 * pressure)
        bent.x += 0.029 * pressure
      }
      // A captured grain parts the soft hairs even after leaving the flower.
      // The same geometry relaxes as the grain rolls away or changes host.
      let compression = 0
      splay.set(0, 0, 0)
      for (const g of attached) {
        delta.subVectors(bent, g.local)
        const r = g.radius,
          reach = r * 2.9 + 0.041,
          d2 = delta.lengthSq()
        if (d2 >= reach * reach) continue
        // Use the inward hemisphere as a stop. Adjacent fibres deflect
        // together, spreading the load over a wider patch than the grain.
        const height = delta.dot(n)
        const lateral = Math.max(0, d2 - height * height)
        const cap = Math.sqrt(Math.max(0, r * r - lateral))
        const force =
          smooth(reach * reach, 2.15 * r * r, lateral) * smooth(reach * reach, 0.47 * reach * reach, d2)
        compression = Math.max(compression, (height + cap) * force)
        if (lateral > 1e-8)
          splay.addScaledVector(delta.addScaledVector(n, -height), (0.46 * r * force) / Math.sqrt(lateral))
      }
      bent.addScaledVector(n, -compression).add(splay.clampLength(0, 0.025))
      // The shorter undercoat stops a compressed shaft from folding back
      // through its own root when the thorax presses into the flower.
      const rise = delta.subVectors(tip, root).dot(n)
      const crushed = delta.subVectors(tip, bent).dot(n)
      if (crushed > 0.66 * rise) bent.addScaledVector(n, crushed - 0.66 * rise)
      const grain = bindings[h]
      let load = 0,
        arc = 0
      if (grain) {
        const place = grain.shed ?? grain.local
        const free = grain.deposited ?? grain.released
        load = grain.load ?? (grain.shed ? 1 - smooth(0, 0.33, p.t - free / FPS) : 1)
        if (load > 0) {
          // The side of the socket is fixed even as the grain rolls. The
          // tines reach different heights on the flanks of the same grain.
          radial.subVectors(tip, grain.socket).projectOnPlane(n)
          if (radial.lengthSq() < 1e-10) radial.copy(hairs[h].width).projectOnPlane(n)
          radial.normalize()
          arc = 1.48 + 0.28 * Math.sin(h * 2.39)
          grip
            .copy(place)
            .addScaledVector(radial, Math.sin(arc) * grain.radius)
            .addScaledVector(n, -Math.cos(arc) * grain.radius)
        }
      }
      // A fine ochre trace on a brushed scale belongs to that scale. It is
      // never a second grain and disappears on a rewind before contact.
      const stain = Number(!!grain?.shed)
      if (stained[h] !== stain) {
        stained[h] = stain
        for (let j = 12; j < shaftVertices; j++) {
          const k = shaftVertices * h + j,
            amount = stain * (j === shaftVertices - 1 ? 0.79 : lengths[j >> 2] > 0.84 ? 0.59 : 0.18)
          tint.setXYZ(
            k,
            colors[3 * k] + amount * 0.8,
            colors[3 * k + 1] * (1 - 0.42 * amount),
            colors[3 * k + 2] * (1 - 0.84 * amount)
          )
        }
        tint.needsUpdate = true
      }
      delta.subVectors(bent, tip)
      if (load) {
        wrap(h, grain.shed ?? grain.local, grain.radius, arc, load)
        changedNormals = true
      } else {
        const offset = h * shaftVertices * 3
        if (curled[h]) {
          normal.array.set(normals.subarray(offset, offset + shaftVertices * 3), offset)
          curled[h] = 0
          changedNormals = true
        }
        for (let j = 4; j < shaftVertices; j++) {
          const k = offset + j * 3,
            amount = weights[j >> 2]
          position.array[k] = rest[k] + delta.x * amount
          position.array[k + 1] = rest[k + 1] + delta.y * amount
          position.array[k + 2] = rest[k + 2] + delta.z * amount
        }
      }
      if (stain) {
        // Attach flakes to a vertex of the recovering shaft, not the
        // empty socket in which the grain used to sit.
        const index = shaftVertices * h + 4 * (last - 1 - (h % 3)) + (h % 4)
        point.fromBufferAttribute(position, index)
        narrow.fromBufferAttribute(normal, index)
        const r = grain.radius * (0.09 + 0.035 * Math.cos(h))
        instance(dust, dust.count++, point, r, r, r, narrow)
      }
    }
    dust.instanceMatrix.needsUpdate = true
    dust.boundingSphere = null
    position.needsUpdate = true
    if (changedNormals) normal.needsUpdate = true
  }
}

const antherBasis = new T.Quaternion().setFromUnitVectors(V(1, -0.04, -0.22).normalize(), V(1, 0, 0))
