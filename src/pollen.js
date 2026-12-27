import {
  ANTHER,
  ANTHER_OFFSET,
  lip,
  LOBE,
  FPS,
  GRAINS,
  STIGMA,
  STIGMA_OFFSET,
  V,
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

// The exposed chamber follows the packing ellipse between the rolled
// valves. The prominent grain at the lip is the one the camera starts on.
export function pollenPatch(seed) {
  const rng = random(seed + 338)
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
      spin: i * 2.39996,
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

// Project the last little roll onto the receiving surface. The coat holds
// the grain in its nap; the wet lobe pushes back as the papillae compress.
function adhere(g, local, receiving, scale) {
  const normal = local.clone()
  const radius = g.radius / scale
  let seat = 0
  if (receiving) {
    const d = local.clone().sub(lobe)
    normal.copy(d).divide(LOBE).divide(LOBE).normalize()
    const gap = d.dot(normal) * (1 - 1 / Math.max(0.001, d.clone().divide(LOBE).length()))
    seat = 0.83 * radius + 0.009 - gap
  } else normal.multiply(V(0.57, 1, 1.043)).normalize()
  const spin = (receiving ? -0.36 : 0.25) * (0.68 + g.tack * 0.53)
  const tangent = V(1, -0.04, -0.22).projectOnPlane(normal).normalize()
  g.roll = { delta: tangent.multiplyScalar(spin * radius).addScaledVector(normal, seat), spin }
}

function settle(g, step) {
  const age = (step - (g.deposited ?? g.picked)) / FPS
  const fraction = smooth(0, 0.39, age) - smooth(0, 0.39, age - 1 / FPS)
  g.local.addScaledVector(g.roll.delta, fraction)
  g.spin += fraction * g.roll.spin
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
    // Changing coordinates leaves the centre at the very same world point.
    if (receiving) g.shed = g.local.clone()
    else {
      // The impression stays in flower space even after the grain changes
      // host a second time or falls off in flight.
      g.imprint = g.local.clone()
      g.socket = local.clone()
      g.rake = { back: 0, forward: 0 }
    }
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
        const normal = g.local.clone()
        if (coat) normal.multiply(V(0.57, 1, 1.043))
        else if (g.place === 'anther') {
          normal.sub(antherCenter).addScaledVector(along, -0.82 * normal.dot(along))
        } else normal.sub(lobe).divide(LOBE).divide(LOBE)
        normal.applyQuaternion(host.q).normalize()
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
        g.spin += shift / g.radius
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
  for (const g of w.pollen) {
    if (g.roll) settle(g, w.step)
    if (g.place === 'air') {
      const prior = g.local.clone()
      g.velocity.lerp(V(air.x * 0.56, -1.8 - g.radius * 24, air.z * 0.7), 0.074)
      g.local.addScaledVector(g.velocity, 1 / FPS)
      g.spin += (g.velocity.length() * 2.4) / FPS
      if (g.local.y < -5) {
        for (const [i, leaf] of catchers.entries()) {
          const q = landingPose(p, i)
          const at = leafContact(prior, g.local, g.radius, q, leaf)
          if (!at) continue
          g.leaf = i
          g.local.copy(at.local).addScaledVector(at.normal, 0.48 * g.radius)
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
    const lift = flow * (1.38 - grip) * (0.016 / g.radius) * (1.54 - g.tack)
    g.shear = Math.max(0, g.shear + (lift - grip * 0.78) / FPS)
    if (age < 0.12) continue
    const friction = drag ? (drag.get(g) ?? grip) : grip
    const slip = ((flow * (1 - friction) + (1 - p.moth.support) * 0.025) * 0.044) / FPS
    if (slip) {
      const move = air.clone().applyQuaternion(p.moth.q.clone().invert())
      const normal = g.local
        .clone()
        .multiply(V(0.57, 1, 1.043))
        .normalize()
      move.projectOnPlane(normal).setLength(slip)
      g.local.add(move)
      g.spin += slip / g.radius
    }
    if (g.shear > 0.425 + g.patch * 0.244 + grip * 0.29 + g.tack * 0.1) {
      g.roll = null
      g.released = w.step
      g.shed = g.local.clone()
      g.place = 'air'
      g.rotation = p.moth.q.clone()
      g.velocity = air.clone().multiplyScalar(0.32).addScaledVector(w.velocity, 0.32)
      g.local.copy(onMoth(p.moth, g.local))
    }
  }
  if (p.moth.support > 0.7 || wind > 0.03) keepApart(w.pollen, p)
}
