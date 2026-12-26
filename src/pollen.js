import {
  ANTHER,
  ANTHER_OFFSET,
  LOBE,
  FPS,
  GRAINS,
  STIGMA,
  STIGMA_OFFSET,
  V,
  inFlower,
  onMoth,
  random,
  clamp,
  smooth,
} from './anatomy.js'
import { bladePose, catchers, leafContact } from './blade.js'

const { sin, cos, sqrt, hypot } = Math
const along = V(1, -0.04, -0.22).normalize()
const vertical = V(0, 1, 0)
const transverse = V().crossVectors(along, vertical).normalize()
const up = V().crossVectors(transverse, along)
const antherCenter = ANTHER.clone().sub(ANTHER_OFFSET)
const lobe = STIGMA.clone().sub(STIGMA_OFFSET)

// The flower's first anther is an ellipsoid, with a dusting on its exposed
// surface. The prominent grain at the lip is the one the camera starts on.
export function pollenPatch(seed) {
  const rng = random(seed + 338)
  const grains = []
  for (let i = 0; i < GRAINS; i++) {
    const radius = i ? 0.009 + 0.01 * rng() : 0.046
    let local = ANTHER.clone()
    if (i) {
      do {
        const x = 1.86 * rng() - 0.93,
          angle = rng() * 2.32 - 0.47
        const r = (0.107 + radius * 0.72) * sqrt(1 - x * x)
        local = antherCenter
          .clone()
          .addScaledVector(along, (0.253 + radius) * x)
          .addScaledVector(up, r * cos(angle))
          .addScaledVector(transverse, r * sin(angle))
      } while (grains.some((g) => local.distanceTo(g.local) < radius + g.radius + 0.011))
    }
    grains.push({
      id: i + 1,
      radius,
      local,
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
    seat = clamp(0.83 * radius + 0.009 - gap, -0.016, 0.029)
  } else normal.multiply(V(0.57, 1, 1.043)).normalize()
  const spin = (receiving ? -0.31 : 0.19) * (0.68 + g.tack * 0.53)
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
  return (receiving ? 0.46 + g.tack : 1.49 - g.tack) * (0.013 / g.radius)
}

export function brush(w, p) {
  const receiving = w.target === 1
  const host = receiving ? p.flowers[1] : p.moth
  const inverse = host.q.clone().invert()
  const scale = receiving ? host.scale * host.core : 1
  for (const g of w.pollen) {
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
    const grip = receiving ? 1.28 - 0.57 * fiber : 0.54 + 0.72 * fiber
    g.dose += (grip * smooth(0, 0.04, compression) * (1 - p.env.wind * 0.66)) / FPS
    if (g.dose < resistance(g, receiving)) continue
    // Changing coordinates leaves the centre at the very same world point.
    if (receiving) g.shed = g.local.clone()
    else g.socket = local.clone()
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
  // Move the looser neighbour along its supporting surface. The separation
  // is resolved in the simulation, so the next touch sees the displaced grain.
  const near = grains.map((g) => pollenPoint(p, g))
  const delta = V()
  for (let j = 1; j < grains.length; j++) {
    const g = grains[j]
    if (g.place === 'air' || g.place === 'fallen') continue
    for (let k = 0; k < j; k++) {
      const other = grains[k]
      const gap = g.radius + other.radius + 0.002
      delta.subVectors(near[j], near[k])
      if (delta.lengthSq() >= gap * gap) continue
      const coat = g.place === 'coat'
      const host = coat ? p.moth : p.flowers[g.place === 'anther' ? 0 : 1]
      const scale = coat ? 1 : host.scale * host.core
      const normal = g.local.clone()
      if (coat) normal.multiply(V(0.57, 1, 1.043))
      else if (g.place === 'anther') {
        normal.sub(antherCenter).addScaledVector(along, -0.82 * normal.dot(along))
      } else normal.sub(lobe).divide(LOBE).divide(LOBE)
      normal.applyQuaternion(host.q).normalize()
      const z = delta.dot(normal)
      delta.projectOnPlane(normal)
      const shift = sqrt(gap * gap - z * z) - delta.length()
      delta.setLength(shift)
      near[j].add(delta)
      g.local.add(delta.applyQuaternion(host.q.clone().invert()).divideScalar(scale))
      g.spin += shift / g.radius
    }
  }
}

// Integrate wind exposure over time. Loose grains roll along the fibres first.
export function carry(w, p) {
  const { wind, air } = p.env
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
    const press = fibers(g.local)
    const grip = 0.16 + press * 0.52 + 0.23 * g.tack
    const flow = wind * (1 - p.moth.support * 0.86)
    const lift = flow * (1.44 - grip) * (0.016 / g.radius)
    g.shear = Math.max(0, g.shear + (lift - grip * 0.78) / FPS)
    if (age < 0.12) continue
    const slip = ((flow * (1 - grip) + (1 - p.moth.support) * 0.025) * 0.044) / FPS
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
    if (g.shear > 0.32 + g.patch * 0.46 + grip * 0.25) {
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
