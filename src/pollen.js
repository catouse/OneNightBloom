import { Quaternion } from 'three'
import {
  ANTHER,
  ANTHER_OFFSET,
  lip,
  LOBE,
  FPS,
  GRAINS,
  STIGMA,
  STIGMA_OFFSET,
  TAU,
  V,
  clamp,
  inFlower,
  onMoth,
  random,
  smooth,
} from './anatomy.js'
import { bladePose, catchers, leafContact } from './blade.js'

const { sin, cos, sqrt, hypot } = Math
const along = lip.axis
const vertical = V(0, 1, 0)
const transverse = V().crossVectors(along, vertical).normalize()
const up = V().crossVectors(transverse, along)
const antherCenter = ANTHER.clone().sub(ANTHER_OFFSET)
const lobe = STIGMA.clone().sub(STIGMA_OFFSET)

// Sample a uniform pole and a separate turn around it. The shell's
// orientation must not consume any of the placement or adhesion sequence.
function shellPose(rng) {
  const y = 2 * rng() - 1,
    r = sqrt(1 - y * y),
    a = TAU * rng()
  return new Quaternion()
    .setFromUnitVectors(vertical, V(r * cos(a), y, r * sin(a)))
    .multiply(new Quaternion().setFromAxisAngle(vertical, TAU * rng()))
}

// The exposed chamber follows the packing ellipse between the rolled
// valves. The prominent grain at the lip is the one the camera starts on.
export function pollenPatch(seed) {
  const rng = random(seed + 338)
  const pose = random(seed + 791)
  const grains = []
  for (let i = 0; i < GRAINS; i++) {
    const radius = i ? 0.0115 + 0.007 * rng() : 0.022
    let local = ANTHER.clone()
    if (i) {
      // Loose pockets of grains follow the lip. Try to seat a neighbour
      // against an existing grain before scattering on bare anther tissue.
      const host = i % 3 === 2 ? grains[i - 1] : i % 3 === 0 ? grains[i - 2] : null
      const base = host && host.local.clone().sub(antherCenter)
      for (let attempt = 0; ; attempt++) {
        let x, angle
        const close = host && attempt < 7
        if (close) {
          const a = rng() * Math.PI * 2
          const d = radius + host.radius + 0.002 + rng() * 0.004
          // Use the common packing ellipse for azimuth. The actual two
          // radii determine the separation and the height of each centre.
          x = base.dot(along) / (lip.length + host.radius) + (cos(a) * d) / (lip.length + 0.019)
          angle = Math.atan2(base.dot(transverse), base.dot(up)) + (sin(a) * d) / (lip.radius + 0.012)
          if (Math.abs(x) > 0.95 || angle < -0.58 || angle > 1.87) continue
        } else {
          x = 1.86 * rng() - 0.93
          angle = rng() * 2.32 - 0.47
        }
        const r = (lip.radius + radius * 0.72) * sqrt(1 - x * x)
        local
          .copy(antherCenter)
          .addScaledVector(along, (lip.length + radius) * x)
          .addScaledVector(up, r * cos(angle))
          .addScaledVector(transverse, r * sin(angle))
        if (close && local.distanceTo(host.local) > radius + host.radius + 0.008) continue
        if (!grains.some((g) => local.distanceTo(g.local) < radius + g.radius + 0.002)) break
      }
    }
    grains.push({
      id: i + 1,
      radius,
      local,
      origin: local.clone(),
      place: 'anther',
      tack: 0.2 + 0.8 * rng(),
      patch: rng(),
      dose: 0,
      shear: 0,
      orientation: shellPose(pose),
      picked: null,
      deposited: null,
      released: null,
    })
  }
  return grains
}

function landingPose(p, i) {
  return bladePose(p.t, p.env, catchers[i].phase, i === 0 ? p.water.bend : 0)
}

// Orientation is local to the same surface as the centre, or in world
// space during flight. Sampling between ticks never advances the model.
export function pollenOrientation(p, g, out = new Quaternion()) {
  out.copy(g.orientation)
  if (g.place === 'coat') return out.premultiply(p.moth.q)
  if (g.place === 'anther') return out.premultiply(p.flowers[0].q)
  if (g.place === 'stigma') return out.premultiply(p.flowers[1].q)
  if (g.place === 'fallen' && g.leaf !== undefined) return out.premultiply(landingPose(p, g.leaf))
  if (g.place === 'air') tumble(g, out, p.t - p.step / FPS)
  return out
}

export function pollenPoint(p, grain) {
  switch (grain.place) {
    case 'anther':
      return inFlower(p.flowers[0], grain.local)
    case 'coat':
      return onMoth(p.moth, grain.local)
    case 'stigma':
      return inFlower(p.flowers[1], grain.local)
    case 'air':
      return grain.local.clone().addScaledVector(grain.velocity, p.t - p.step / FPS)
    case 'fallen':
      if (grain.leaf === undefined) return grain.local.clone()
      return grain.local.clone().applyQuaternion(landingPose(p, grain.leaf)).add(catchers[grain.leaf].base)
  }
}

// Contact with the scale tips varies across the thorax. A grain can touch
// only the distal hairs, or press deeper into a locally denser patch.
export function fibers(local) {
  return 0.5 + 0.25 * sin(59 * local.x + 7.4 * local.z) + 0.25 * cos(45 * local.z - 18 * local.x)
}

export const fiberHeight = (density) => 0.083 + 0.084 * density

const coatDistance = (v) => 0.72 * (hypot(v.x / 0.952, v.y / 0.72, v.z / 0.705) - 1)

const coatGradient = V(0.57, 1, 1.043)
function surfaceNormal(g, out) {
  out.copy(g.local)
  if (g.place === 'coat') out.multiply(coatGradient)
  else if (g.place === 'anther') out.sub(antherCenter).addScaledVector(along, -0.82 * out.dot(along))
  else out.sub(lobe).divide(LOBE).divide(LOBE)
  return out.normalize()
}

// Signed gap along the normal to the ellipsoid under the papillae.
function lobeGap(local, normal) {
  const d = local.clone().sub(lobe)
  normal.copy(d).divide(LOBE).divide(LOBE).normalize()
  return d.dot(normal) * (1 - 1 / Math.max(0.001, d.divide(LOBE).length()))
}

// A protruding grain presses back into the soft tuft as it reaches the
// lobe. Resolve this while the grain is still carried, before wetting.
function cushion(grains, flower, moth) {
  const scale = flower.scale * flower.core
  const inverse = flower.q.clone().invert()
  const toCoat = moth.q.clone().invert().multiply(flower.q)
  const normal = V()
  for (const g of grains) {
    if (g.place !== 'coat') continue
    const local = onMoth(moth, g.local).sub(flower.pos).applyQuaternion(inverse).divideScalar(scale)
    const press = 0.83 * g.radius - scale * lobeGap(local, normal)
    if (press <= 0) continue
    // The socket itself gives way. Only motion relative to it rolls the shell.
    normal.applyQuaternion(toCoat).multiplyScalar(press)
    g.local.add(normal)
    slides[g.id - 1].add(normal)
  }
}

// Project the last little roll onto the receiving surface. The coat holds
// the grain in its nap; the wet lobe pushes back as the papillae compress.
function adhere(g, local, receiving, scale) {
  const normal = local.clone()
  const radius = g.radius / scale
  let seat = 0
  if (receiving) {
    // The flexible brush has already compressed the crown. Roll along
    // that seat first, then let the wet front draw the shell further in.
    seat = Math.min(0, 0.83 * radius - lobeGap(local, normal))
    g.sink = radius * (0.075 + 0.079 * g.tack)
  } else {
    normal.multiply(coatGradient).normalize()
    // The guard tips are still flattened onto the anther here. Store the
    // local packing depth, letting the tufts open up only on withdrawal.
    const density = fibers(local)
    const crush = clamp((fiberHeight(density) - coatDistance(local)) / (4 * radius))
    g.burial = smooth(0.19, 0.81, 0.48 * (1 - g.patch) + 0.26 * (1 - density) + 0.26 * crush)
    g.recovery = 0
  }
  const slide = (receiving ? -0.36 : 0.25) * (0.68 + g.tack * 0.53)
  const tangent = V(1, -0.04, -0.22).projectOnPlane(normal).normalize()
  g.roll = tangent.multiplyScalar(slide * radius).addScaledVector(normal, seat)
}

export function wetFraction(g, age) {
  return 0.24 * smooth(0, 0.37, age) + 0.76 * smooth(0.09, 1.22 + 0.61 * g.tack, age)
}

function settle(g, step) {
  const age = (step - (g.deposited ?? g.picked)) / FPS
  const fraction = smooth(0, 0.39, age) - smooth(0, 0.39, age - 1 / FPS)
  g.local.addScaledVector(g.roll, fraction)
  if (g.place === 'stigma') {
    const wet = wetFraction(g, age)
    const drop = g.sink * (wet - wetFraction(g, age - 1 / FPS))
    g.local.addScaledVector(surfaceNormal(g, V()), -drop)
    if (wet < 1) return
  }
  if (age >= 0.39) g.roll = null
}

export function resistance(g, receiving) {
  // The area presented to a brush grows with the square of the radius.
  // Wet papillae wick the grain sooner than the dry coat.
  const area = (g.radius / 0.013) ** 2
  return (receiving ? 0.67 * (0.46 + g.tack) : 1.49 - g.tack) / area
}

export function brush(w, p) {
  const receiving = w.target === 1
  const host = receiving ? p.flowers[1] : p.moth
  const inverse = host.q.clone().invert()
  const scale = receiving ? host.scale * host.core : 1
  const donor = p.flowers[0]
  const stroke = !receiving && along.clone().applyQuaternion(donor.q)
  for (const g of w.pollen) {
    // The tuft keeps sweeping after it takes a grain. Record the two
    // furthest excursions of that socket along the anther, not the roll
    // of the grain inside the tuft. Only sustained contact clears powder.
    if (!receiving && g.rake && g.place === 'coat') {
      const d = onMoth(p.moth, g.socket).sub(inFlower(donor, g.imprint))
      const extent = d.dot(stroke) / (donor.scale * donor.core * g.radius)
      g.rake.back = Math.max(g.rake.back, Math.min(3.2, -extent))
      g.rake.forward = Math.max(g.rake.forward, Math.min(3.2, extent))
    }
    if (g.place !== (receiving ? 'coat' : 'anther')) continue
    const local = pollenPoint(p, g).sub(host.pos).applyQuaternion(inverse).divideScalar(scale)
    const fiber = fibers(receiving ? g.local : local)
    let gap
    if (receiving) {
      const d = local.clone().sub(lobe)
      gap = scale * (LOBE.z * (hypot(d.x / LOBE.x, d.y / LOBE.y, d.z / LOBE.z) - 1) - 0.033)
    } else {
      gap = coatDistance(local) - fiberHeight(fiber)
    }
    const compression = g.radius - gap
    if (compression <= 0) {
      g.dose *= 0.955
      continue
    }
    // A deeply embedded grain also touches the shorter undercoat.
    const grip = receiving
      ? 1.28 - 0.57 * fiber
      : (0.54 + 0.72 * fiber) * (1 + 0.22 * smooth(0.046, 0.07, compression))
    const depth = receiving ? 0.87 * g.radius : 0.04
    g.dose += (grip * smooth(0, depth, compression) * (1 - p.env.wind * 0.66)) / FPS
    if (g.dose < resistance(g, receiving)) continue
    // Rebase both the centre and the shell at the instant of contact.
    // Do not rotate a furrow to match the axes of the new support.
    if (receiving) {
      // Map the last four tip contacts into shell space. Their wet marks
      // will stay on the same spines as the freed grain rolls.
      g.toShell = g.orientation.clone().invert()
      g.shed = g.local.clone()
    } else {
      // The impression stays in flower space even after the grain changes
      // host a second time or falls off in flight.
      g.imprint = g.local.clone()
      g.socket = local.clone()
      g.rake = { back: 0, forward: 0 }
    }
    g.orientation.premultiply(receiving ? p.moth.q : donor.q).premultiply(inverse).normalize()
    adhere(g, local, receiving, scale)
    g.local.copy(local)
    g.shear = 0
    g.dose = 0
    if (receiving) {
      g.place = 'stigma'
      g.deposited = w.step
    } else {
      g.place = 'coat'
      g.picked = w.step
    }
  }
}

function keepApart(grains, p) {
  // Wet grains anchor in arrival order. Let the mobile ones roll around
  // them without changing the permanent indices used by the camera.
  if (grains.some((g) => g.deposited))
    grains = grains.slice().sort((a, b) => (a.deposited ?? p.step) - (b.deposited ?? p.step))
  const near = grains.map((g) => pollenPoint(p, g))
  const delta = V()
  for (let j = 1; j < grains.length; j++) {
    const g = grains[j]
    if (g.place === 'air' || g.place === 'fallen') continue
    // Project again when a second neighbour pushes us back into the first.
    // Interleave sweep directions so a tight cluster can settle on both sides.
    for (let pass = 0; pass < 5; pass++) {
      let moved = false
      for (let i = 0; i < j; i++) {
        const k = pass % 2 ? i : j - 1 - i
        const other = grains[k]
        const gap = g.radius + other.radius + 0.002
        delta.subVectors(near[j], near[k])
        if (delta.lengthSq() >= gap * gap - 1e-10) continue
        moved = true
        const coat = g.place === 'coat'
        const host = coat ? p.moth : p.flowers[g.place === 'anther' ? 0 : 1]
        const scale = coat ? 1 : host.scale * host.core
        const normal = surfaceNormal(g, V()).applyQuaternion(host.q)
        // The elastic brush can give way into the coat at a wet contact.
        const z = coat && other.place === 'stigma' ? 0 : delta.dot(normal)
        delta.addScaledVector(normal, -z)
        const shift = sqrt(gap * gap - z * z) - delta.length()
        delta.setLength(shift).applyQuaternion(host.q.clone().invert()).divideScalar(scale)
        if (g.place === 'stigma') {
          // A tangent step lifts a grain off a curved lobe. Preserve its
          // current layer of wet tissue as it rolls around its neighbours.
          const layer = g.local.sub(lobe).divide(LOBE)
          const extent = layer.length()
          layer.add(delta.divide(LOBE)).setLength(extent).multiply(LOBE).add(lobe)
        } else g.local.add(delta)
        near[j].copy(pollenPoint(p, g))
      }
      if (!moved) break
    }
  }
}

// The oily coat between neighbouring grains can carry shear over a short
// distance. Use this same reach for the visible strands of pollenkitt.
export function adhesion(a, b, distance) {
  return smooth(0.009, 0.002, distance - a.radius - b.radius) * (0.42 + 0.58 * sqrt(a.tack * b.tack))
}

const hold = (g) => 0.16 + fibers(g.local) * 0.52 + 0.23 * g.tack

// Scratch indexed by the stable grain IDs. Only the final displacement of
// a step counts, never the intermediate corrections of the packing solver.
const slides = Array.from({ length: GRAINS }, () => V())
const shifts = Array.from({ length: GRAINS }, () => V())
const turns = Array.from({ length: GRAINS }, () => V())
const rotation = new Quaternion()

// The nap springs back at different rates on neighbouring parts of the
// thorax. An oily bridge pulls on both grains during this short rearrangement.
// Accumulate first so a pair doesn't depend on which end was visited first.
function gather(grains, support) {
  if (support >= 1) return false
  const moving = grains.filter((g) => g.place === 'coat' && g.recovery < 1)
  if (!moving.length) return false
  const axis = V()
  for (const g of moving) shifts[g.id - 1].set(0, 0, 0)
  for (let i = 0; i < moving.length; i++) {
    const g = moving[i]
    const shift = shifts[g.id - 1]
    const lift = Math.min(1 - g.recovery, ((1 - support) * (0.53 + 0.74 * g.patch)) / FPS)
    const amount = smooth(0, 1, g.recovery + lift) - smooth(0, 1, g.recovery)
    shift.addScaledVector(surfaceNormal(g, axis), amount * g.radius * (1.22 - 1.64 * g.burial))
    g.recovery += lift
    for (let k = 0; k < i; k++) {
      const peer = moving[k]
      const d = axis.subVectors(peer.local, g.local).length()
      // A shared tuft draws the grains together just before their oil
      // films meet. Leave room for the two exines.
      const gap = d - g.radius - peer.radius
      if (gap < 0.002 || gap > 0.014) continue
      const pull = (gap - 0.002) * smooth(0.014, 0.005, gap) * Math.sqrt(g.tack * peer.tack)
      axis.multiplyScalar((pull * (1 - support) * 7.8) / (FPS * d))
      shift.addScaledVector(axis, 1 - 0.56 * g.burial)
      shifts[peer.id - 1].addScaledVector(axis, 0.56 * peer.burial - 1)
    }
  }
  for (const g of moving) g.local.add(shifts[g.id - 1])
  return true
}

function contactScale(p, g) {
  if (g.place === 'coat') return 1
  const flower = p.flowers[g.place === 'anther' ? 0 : 1]
  return flower.scale * flower.core
}

function rollContacts(grains, p) {
  const surface = grains.filter((g) => g.place !== 'air' && g.place !== 'fallen')
  const axis = V(),
    relative = V()
  for (const g of surface) {
    const i = g.id - 1
    slides[i].subVectors(g.local, slides[i])
    turns[i].set(0, 0, 0)
    if (!slides[i].lengthSq()) continue
    const grip = g.place === 'coat' ? hold(g) : 0.38 + 0.51 * g.tack
    // Pure compression into the nap or a wet papilla has no rolling moment.
    turns[i].crossVectors(surfaceNormal(g, axis), slides[i]).multiplyScalar(grip)
  }
  for (const a of surface) {
    const i = a.id - 1
    if (!slides[i].lengthSq()) continue
    const scale = contactScale(p, a)
    for (const b of surface) {
      const j = b.id - 1
      if (a.place !== b.place || i === j || (j < i && slides[j].lengthSq())) continue
      const link = adhesion(a, b, a.local.distanceTo(b.local) * scale)
      if (!link) continue
      // Shearing a short oil bridge tugs on opposite points of the two
      // walls. A shared translation, or stretching along the bridge, adds no twist.
      relative.subVectors(slides[j], slides[i])
      axis.subVectors(b.local, a.local).normalize().cross(relative).multiplyScalar(0.31 * link)
      turns[i].add(axis)
      turns[j].add(axis)
    }
  }
  for (const g of surface) {
    const turn = turns[g.id - 1]
    const length = turn.length()
    if (!length) continue
    const angle = (length * contactScale(p, g)) / g.radius
    // Rapid slips exceed the static friction available in one step.
    const limit = 0.08 + 0.09 * g.tack
    rotation.setFromAxisAngle(turn.normalize(), limit * Math.tanh(angle / limit))
    g.orientation.premultiply(rotation).normalize()
  }
}

function tumble(g, out, dt) {
  if (dt) out.premultiply(rotation.setFromAxisAngle(g.tumbleAxis, g.velocity.length() * 2.4 * dt)).normalize()
}

// Share the drag on a cluster before moving any member. The strength of
// each individual anchor still decides when the grain breaks loose.
function sharedDrag(grains) {
  const carried = grains.filter((g) => g.place === 'coat')
  const drag = new Map()
  for (const a of carried) {
    let sum = hold(a),
      weight = 1
    for (const b of carried) {
      if (a === b) continue
      const link = adhesion(a, b, a.local.distanceTo(b.local))
      if (!link) continue
      sum += link * hold(b)
      weight += link
    }
    if (weight > 1) drag.set(a, sum / weight)
  }
  return drag
}

// Integrate wind exposure over time. Loose grains roll along the fibres first.
export function carry(w, p) {
  const { wind, air } = p.env
  const drag = wind && sharedDrag(w.pollen)
  let seating = false
  for (const g of w.pollen) {
    slides[g.id - 1].copy(g.local)
    if (g.roll) {
      settle(g, w.step)
      if (g.place === 'stigma') seating = true
    }
    if (g.place === 'air') {
      const prior = g.local.clone()
      tumble(g, g.orientation, 1 / FPS)
      g.velocity.lerp(V(air.x * 0.56, -1.8 - g.radius * 24, air.z * 0.7), 0.074)
      g.local.addScaledVector(g.velocity, 1 / FPS)
      if (g.local.y < -5) {
        for (const [i, leaf] of catchers.entries()) {
          const q = landingPose(p, i)
          const at = leafContact(prior, g.local, g.radius, q, leaf)
          if (!at) continue
          g.leaf = i
          g.local.copy(at.local).addScaledVector(at.normal, 0.48 * g.radius)
          g.orientation.premultiply(q.invert()).normalize()
          g.place = 'fallen'
          break
        }
      }
      if (g.place === 'air' && g.local.y <= -24) {
        g.place = 'fallen'
        g.local.y = -24
      }
      continue
    }
    if (g.place !== 'coat') continue
    const age = (w.step - g.picked) / FPS
    const grip = hold(g)
    const flow = wind * (1 - p.moth.support * 0.86)
    const exposed = g.recovery ? (1 - g.burial) * g.recovery : 0
    const lift = flow * (1 + 0.11 * exposed) * (1.38 - grip) * (0.016 / g.radius) * (1.54 - g.tack)
    g.shear = Math.max(0, g.shear + (lift - grip * 0.78) / FPS)
    if (age < 0.12) continue
    const friction = drag ? (drag.get(g) ?? grip) : grip
    const slip = ((flow * (1 - friction) + (1 - p.moth.support) * 0.025) * 0.044) / FPS
    if (slip) {
      const move = air.clone().applyQuaternion(p.moth.q.clone().invert())
      const normal = surfaceNormal(g, V())
      move.projectOnPlane(normal).setLength(slip)
      g.local.add(move)
    }
    if (g.shear > 0.425 + g.patch * 0.244 + grip * 0.29 + g.tack * 0.1) {
      g.roll = null
      g.released = w.step
      g.shed = g.local.clone()
      g.tumbleAxis = surfaceNormal(g, V()).applyQuaternion(p.moth.q).cross(air).normalize()
      g.orientation.premultiply(p.moth.q).normalize()
      g.place = 'air'
      g.velocity = air.clone().multiplyScalar(0.32).addScaledVector(w.velocity, 0.32)
      g.local.copy(onMoth(p.moth, g.local))
    }
  }
  const settling = gather(w.pollen, p.moth.support)
  if (p.flowers[1].visitor) cushion(w.pollen, p.flowers[1], p.moth)
  if (seating || settling || p.moth.support > 0.7 || wind > 0.03) keepApart(w.pollen, p)
  rollContacts(w.pollen, p)
}
