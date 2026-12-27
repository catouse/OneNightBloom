import { V, FPS, clamp, mix, smooth } from './anatomy.js'
import { sections, trace, fold, vertex, ROWS, COLS, waterPetal, shapeBud } from './petals.js'
import { bladePose, leafContact, receiver, leafPhase } from './blade.js'

// The two drops travel on the same vein. Record passage in petal coordinates,
// not a list of positions in the garden (the whole petal is still growing).
export const TRACK = 512

export function dewPair(canopy) {
  const petals = canopy.petals
  const petal = waterPetal(petals)
  const p = petals[petal]
  const lines = sections(p)
  for (const line of lines) {
    line.center = fold(p, line, 0)
    line.left = fold(p, line, -2 / COLS)
    line.right = fold(p, line, 2 / COLS)
  }
  const drops = [
    [0.461, 0.202],
    [0.655, 0.136],
  ].map(([v, r]) => ({
    v,
    r,
    petal,
    place: 'petal',
    speed: 0,
    pos: V(),
    normal: V(0, 1, 0),
    crossSlope: V(),
    curvature: 0,
    velocity: V(),
    flow: V(),
    spread: 0,
    stretch: 0.83,
  }))
  const track = Array(TRACK).fill(-1)
  return { lines, drops, track, bend: 0, speed: 0, bridge: null, merged: null, released: null, impact: null }
}

function groove(f, water, petal) {
  // Evaluate the same vertices as the mesh, only along the central vein.
  const sites = []
  const first = Math.floor(ROWS * water.drops[0].v)
  const last = Math.min(ROWS, Math.ceil(ROWS * Math.max(...water.drops.map((d) => d.v))) + 2)
  trace(
    petal,
    f.age,
    petal.flex,
    water.lines,
    (i, l, row) => {
      if (i < first - 2) return
      const point = ({ across, height, pleat }) => shapeBud(vertex(row, across, height, V(), pleat), f.age)
      const pos = point(l.center),
        right = point(l.right),
        left = point(l.left)
      const lateral = right.clone().sub(left)
      const rise = right.add(left).multiplyScalar(0.5).sub(pos)
      sites[i] = { pos, lateral, bend: rise.multiplyScalar(4 / Math.max(0.0001, lateral.lengthSq())) }
    },
    last
  )
  return (drop) => {
    const i = Math.min(ROWS - 1, Math.floor(ROWS * drop.v)),
      fraction = drop.v * ROWS - i
    const a = sites[i],
      b = sites[i + 1]
    const tangent = sites[Math.min(ROWS, i + 2)].pos
      .clone()
      .sub(sites[i - 1].pos)
      .normalize()
    const side = a.lateral.clone().lerp(b.lateral, fraction)
    drop.normal.crossVectors(tangent, side).normalize()
    drop.curvature = clamp(a.bend.clone().lerp(b.bend, fraction).dot(drop.normal), -1.4, 1.4)
    drop.crossSlope.copy(side).normalize().applyQuaternion(f.q)
    drop.normal.applyQuaternion(f.q)
    drop.pos
      .copy(a.pos)
      .lerp(b.pos, fraction)
      .applyQuaternion(f.q)
      .add(f.pos)
      .addScaledVector(drop.normal, drop.r * 0.49)
    return tangent.applyQuaternion(f.q)
  }
}

function followLeaf(d, q) {
  d.pos.copy(d.anchor.local).applyQuaternion(q).add(receiver[0])
  d.normal.copy(d.anchor.normal).applyQuaternion(q)
}

// Reproject attached beads without advancing flow, wetting the vein or
// writing the render pose back into a simulation checkpoint.
export function restingWater(water, f, t, env) {
  const [large] = water.drops
  if (large.place !== 'petal' && large.place !== 'leaf') return water
  const drops = water.drops.map((d) => ({
    ...d,
    pos: d.pos.clone(),
    normal: d.normal.clone(),
    crossSlope: d.crossSlope.clone(),
  }))
  if (large.place === 'petal') {
    const at = groove(f, water, f.canopy.petals[large.petal])
    for (const d of drops) if (d.place === 'petal') at(d)
  } else followLeaf(drops[0], bladePose(t, env, leafPhase, water.bend))
  return { ...water, drops }
}

// Fill every crossed station, including the shift of the centre of mass
// during coalescence. A stationary bead must not extend the track.
function moisten(track, start, end, step) {
  if (end > start) track.fill(step, Math.round(start * (TRACK - 1)), Math.round(end * (TRACK - 1)) + 1)
}

export function advanceWater(w, p) {
  const water = w.water
  const [large, small] = water.drops
  const f = p.flowers[0],
    petal = f.canopy.petals[large.petal]
  if (large.place === 'petal') {
    const sample = groove(f, water, petal)
    const origin = large.v
    const satellite = small.v
    for (const d of water.drops) {
      if (d.place !== 'petal') continue
      const before = d.pos.clone()
      const tangent = sample(d)
      // Weight increases with volume, pinning with the contact perimeter.
      const threshold = 0.345 * (0.202 / d.r) ** 2
      const slope = -tangent.y + p.env.wind * (0.22 + 0.09 * tangent.x)
      const drive = slope - threshold * (d.speed > 0.002 ? 0.57 : 1)
      d.speed = clamp(d.speed + (4.6 * drive - 1.85 * d.speed) / FPS, 0, 1.95)
      if (d.speed > 0) {
        d.v = Math.min(1, d.v + d.speed / (petal.len * FPS))
        sample(d)
      }
      if (w.step) d.velocity.subVectors(d.pos, before).multiplyScalar(FPS)
      d.stretch = 0.83 - d.speed * 0.058
      // The contact line trails the crown, then contracts near the tip.
      const edge = smooth(0.9, 1, d.v)
      d.flow.lerp(tangent.multiplyScalar(0.093 * d.speed + 0.17 * edge), 0.16)
      d.spread = 0.33 * smooth(0.01, 0.86, d.speed) - edge * 0.57
      d.stretch += 0.217 * edge
    }
    // A rolling crown reaches the stationary bead before two ideal
    // spheres of equal volume would touch.
    const span = large.r * (1 + 0.73 * large.flow.length()) * Math.cbrt(0.83 / large.stretch)
    if (small.place === 'petal' && !water.bridge && large.pos.distanceTo(small.pos) <= span + small.r)
      water.bridge = { step: w.step, volume: small.r ** 3, neck: 0 }
    if (water.bridge) {
      // A neck forms on first contact, then drains the smaller drop into the
      // larger one. Conserve both volume and tangential momentum at each step.
      const fraction = smooth(0, 0.26, (w.step - water.bridge.step) / FPS)
      water.bridge.neck = smooth(0, 0.117, (w.step - water.bridge.step + 1) / FPS)
      const remaining = (1 - fraction) * water.bridge.volume
      const absorbed = small.r ** 3 - remaining
      const volume = large.r ** 3 + absorbed
      large.r = Math.cbrt(volume)
      large.v = mix(large.v, small.v, absorbed / volume)
      large.speed = mix(large.speed, small.speed, absorbed / volume)
      large.stretch -= 0.13 * Math.sin(Math.PI * fraction)
      small.r = Math.cbrt(remaining)
      sample(large)
      sample(small)
      if (fraction === 1) {
        small.place = 'merged'
        water.merged = w.step
        water.bridge = null
      }
    }
    if (water.merged !== null) {
      const dt = (w.step - water.merged) / FPS
      large.stretch += 0.21 * Math.exp(-3.1 * dt) * Math.sin(17 * dt)
    }
    moisten(water.track, origin, large.v, w.step)
    moisten(water.track, satellite, small.v, w.step)
    if (large.v >= 1) {
      large.place = 'air'
      large.spread = 0
      large.flow.set(0, 0, 0)
      water.released = w.step
    }
    return
  }

  const descending = water.speed < 0
  water.speed += (-102 * water.bend - 5.3 * water.speed) / FPS
  if (water.impact !== null && descending && water.speed >= 0) water.rebound ??= w.step
  water.bend += water.speed / FPS
  const q = bladePose(p.t, p.env, leafPhase, water.bend)
  if (large.place === 'air') {
    large.curvature = 0
    const before = large.pos.clone()
    const t = (w.step - water.released) / FPS
    large.velocity.y -= 19.5 / FPS
    large.velocity.x += ((p.env.air.x * 0.48 - large.velocity.x) * 0.65) / FPS
    large.velocity.z += ((p.env.air.z * 0.44 - large.velocity.z) * 0.65) / FPS
    large.pos.addScaledVector(large.velocity, 1 / FPS)
    large.normal.copy(large.velocity).normalize()
    large.stretch = 1 + 0.19 * Math.exp(-2.2 * t) * Math.sin(17 * t)
    const anchor = leafContact(before, large.pos, large.r, q)
    if (anchor) {
      large.place = 'leaf'
      large.anchor = anchor
      water.impact = w.step
      large.flow.copy(large.velocity).projectOnPlane(anchor.normal.clone().applyQuaternion(q)).setLength(0.19)
      water.speed += large.velocity.y * large.r ** 3 * 1.8
    } else if (large.pos.y < -25) {
      large.place = 'ground'
    }
  }
  if (large.place === 'leaf') {
    followLeaf(large, q)
    const dt = (w.step - water.impact) / FPS
    large.flow.multiplyScalar(0.92)
    large.spread = Math.exp(-3.7 * dt) * (0.86 + 0.14 * Math.cos(19 * dt))
    large.stretch = 0.83 - 0.28 * Math.exp(-4 * dt) * Math.cos(19 * dt)
  }
}
