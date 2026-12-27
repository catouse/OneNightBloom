import { Matrix4, Quaternion } from 'three'
import { FPS, MOUTH, V, clamp, mix, smooth, headPoint, onMoth, poseRotation } from './anatomy.js'

const { sin, cos, sqrt } = Math
const length = 5.53
const rest = V(-0.958, 0.18, 0.146).normalize()
export const proboscisRadius = (u) => 0.014 + 0.015 * (1 - u) ** 0.7 + 0.003 * smooth(0.963, 1, u)

// A flattened outer loop folds behind the palps. The tighter inner turns
// are offset laterally, with unequal gaps between adjacent coils. Sample
// this resting shape once at equal material distances along the tube.
const resolution = 1024
function wound() {
  const path = [],
    distance = []
  let total = 0
  for (let i = 0; i <= resolution; i++) {
    const u = i / resolution
    const a = 23.6 * u,
      r = mix(0.394, 0.079, u) + 0.006 * sin(3 * Math.PI * u + 0.3)
    // Neighbouring turns follow the same flattening under the palps.
    // Keep the smaller lateral wander below the clearance between them.
    const wide = 1 + 0.074 * sin(2 * a + 0.28) - 0.039 * cos(3 * a) + 0.019 * sin(0.61 * a)
    const x = r * wide * sin(a) + 0.009 * sin(0.76 * a)
    const y = -r * (0.77 + 0.052 * cos(a - 0.61) + 0.024 * sin(3 * a + 0.6)) * cos(a) + 0.011 * sin(a * 0.39)
    const z = 0.023 * sin(a * 0.89) + 0.102 * u + 0.016 * sin(0.34 * a)
    const p = V(x, y, z)
    if (i) total += p.distanceTo(path[i - 1])
    path.push(p)
    distance.push(total)
  }
  let j = 1
  return path.map((_, i) => {
    const d = (total * i) / resolution
    while (j < resolution && distance[j] < d) j++
    return V()
      .lerpVectors(path[j - 1], path[j], (d - distance[j - 1]) / (distance[j] - distance[j - 1]))
      .multiplyScalar(length / total)
  })
}
const turns = wound()
function coilAt(u, p) {
  const ix = u * resolution,
    i = Math.min(resolution - 1, Math.floor(ix))
  return p.lerpVectors(turns[i], turns[i + 1], ix - i)
}

// Integrate the length of a bent shaft with an off-centre bend and a
// transverse S curve. Symmetric Gauss points keep the solve independent
// of the number of rings used by the renderer.
const nodes = [0.183434643, 0.52553241, 0.796666477, 0.960289856]
const weights = [0.362683783, 0.313706646, 0.222381034, 0.101228536]
function bow(distance, span, bend, sweep) {
  if (span - distance < 1e-7) return 0
  let height = sqrt((span * span - distance * distance) / (16 / 3 + 3.2 * (bend * bend + sweep * sweep)))
  for (let pass = 0; pass < 3; pass++) {
    let sum = 0,
      slope = 0
    for (let i = 0; i < 4; i++) {
      const x = nodes[i],
        k = 2 - 6 * x * x
      for (let s = -1; s <= 1; s += 2) {
        const rate = (s * 4 * x + k * bend) ** 2 + (k * sweep) ** 2
        const speed = sqrt(distance * distance + height * height * rate)
        sum += speed * weights[i]
        slope += ((height * rate) / speed) * weights[i]
      }
    }
    height += (2 * span - sum) / slope
  }
  return height
}

// Pay out a little excess length even during the approach. The terminal
// tangent of the flexible shaft carries the remaining coil, so the join
// cannot form a hinge. Both ends of the shaft are constrained explicitly.
function profile(mouth, lead, reach, phase, aim, twist) {
  const distance = lead.length()
  const chord = distance / length
  const slack = Math.max(0, 0.055 * reach - Math.abs(chord - reach))
  const reserve = 0.026 * smooth(0, 0.19, reach) * smooth(1, 0.71, reach) * reach
  // Ease out the bend as the last free millimetres are reeled back in.
  const extra = Math.max(0, reach - chord) + reserve + (slack * slack) / Math.max(0.0001, 0.22 * reach)
  const paid = clamp(chord + extra * smooth(0, 0.17, reach) ** 2)
  const along = distance > 1e-8 ? lead.clone().divideScalar(distance) : aim
  const across = V(-0.16, -0.58, 0.68).projectOnPlane(along).normalize()
  const side = V().crossVectors(along, across)
  const bend = 0.29 + 0.19 * sin(phase) + 0.1 * twist
  const sweep = 0.28 * cos(0.63 * phase) + 0.11 * twist
  const height = bow(distance, paid * length, bend, sweep)
  const normal = across.multiplyScalar(height)
  const kink = side.multiplyScalar(height * sweep).addScaledVector(normal, bend)
  const forward = lead.clone().addScaledVector(normal, -4).addScaledVector(kink, -4)
  if (forward.lengthSq() < 1e-13) forward.copy(aim)
  forward.normalize()
  const down = V(0, -1, 0)
    .projectOnPlane(forward)
    .normalize()
    .applyAxisAngle(forward, -0.39 + 0.23 * paid + 0.23 * twist)
  const origin = coilAt(paid, V())
  const tangent = coilAt(Math.min(1, paid + 0.002), V())
    .sub(coilAt(Math.max(0, paid - 0.002), V()))
    .normalize()
  const radial = V(-tangent.y, tangent.x, 0).normalize()
  const oldFrame = new Matrix4().makeBasis(tangent, radial, V().crossVectors(tangent, radial))
  const local = new Matrix4().makeBasis(forward, down, V().crossVectors(forward, down))
  const rotation = new Quaternion().setFromRotationMatrix(local.multiply(oldFrame.transpose()))
  const offset = mouth.clone().add(lead).sub(origin.applyQuaternion(rotation))
  return { mouth, lead, paid, normal, kink, offset, rotation }
}
const closed = profile(MOUTH, V(), 0, 0, rest, 0)

// The camera, nectar transfer and the rendered tube use one tip.
export function proboscisPoint(shape, u, p = V()) {
  const { mouth, lead, paid, normal, kink, offset, rotation } = shape
  if (u < paid) {
    const s = u / paid
    const y = 4 * s * (1 - s)
    return p
      .copy(mouth)
      .addScaledVector(lead, s)
      .addScaledVector(normal, y)
      .addScaledVector(kink, y * (2 * s - 1))
  }
  return coilAt(u, p).applyQuaternion(rotation).add(offset)
}

// A brief check at the lip, then a small withdrawal and correction before
// touching nectar. The landing trajectory continues through both checks.
export function extension(elapsed, phase) {
  const d = 0.072 * sin(phase)
  return (
    0.283 * smooth(0.09, 1.26 + d, elapsed) +
    0.397 * smooth(1.44 + d, 2.54, elapsed) +
    0.263 * smooth(2.57, 3.14 + d, elapsed) -
    0.024 * smooth(3.14 + d, 3.34 + d, elapsed) +
    0.081 * smooth(3.34 + d, 3.74, elapsed)
  )
}

export function probe(m, w, nectar, t) {
  const elapsed = t - (w.probeAt ?? w.step) / FPS
  const phase = w.phaseOffset + elapsed * 3.41
  const explore = smooth(0.02, 0.26, m.reach) * (1 - smooth(0.85, 1, m.reach))
  const check = smooth(0.82, 1.33, elapsed) * smooth(1.86, 1.44, elapsed)
  const correction = smooth(2.8, 3.22, elapsed) * smooth(3.73, 3.34, elapsed)
  const searching = w.state === 'probe' || w.state === 'sip'
  const release = searching ? 0 : t - w.since / FPS
  const recoil =
    searching || !m.reach ? 0 : smooth(0, 0.075, m.reach) * Math.exp(-4.9 * release) * sin(15.2 * release)
  const draw = m.reach * (1 - 0.46 * m.support)
  // The head leads the searching arc, the abdomen counterbalances later.
  m.balance = m.reach * (0.62 * sin(phase - 0.97) + 0.34 * sin(1.57 * phase - 0.52)) + 0.33 * recoil
  m.feel = m.reach * (0.63 * sin(phase - 0.5) + 0.41 * cos(phase * 1.37 - 0.39)) + 0.46 * recoil
  m.head = poseRotation(
    draw * (0.112 * sin(phase + 0.34) - 0.174 * check + 0.19 * correction),
    0.153 * draw + 0.076 * explore + 0.044 * m.reach * cos(phase) + 0.037 * recoil,
    -0.053 * m.reach * sin(phase * 0.86)
  )
  const mouth = headPoint(m, MOUTH)
  m.mouth = onMoth(m, mouth)
  m.tube = closed
  if (m.reach > 0) {
    let lead
    if (searching) {
      lead = nectar.clone().sub(m.mouth).applyQuaternion(m.q.clone().invert()).multiplyScalar(m.reach)
      lead.x += explore * (0.089 * sin(phase * 0.81) + 0.13 * check)
      lead.y += explore * (0.158 * cos(phase) - 0.17 * check + 0.12 * correction)
      lead.z += explore * (0.267 * sin(phase) - 0.21 * check + 0.23 * correction)
    } else {
      lead = w.startLead.clone().multiplyScalar(m.reach / w.startReach)
    }
    const aim = rest.clone().applyQuaternion(m.head)
    const turn = smooth(0, searching ? 0.16 : Math.min(0.16, w.startReach), m.reach)
    const distance = lead.length()
    if (turn < 1) lead.lerp(aim.clone().multiplyScalar(distance), 1 - turn).setLength(distance)
    const twist = explore * sin(phase - 0.41) + 0.83 * recoil
    m.tube = profile(mouth, lead, m.reach, phase, aim, twist)
  }
  m.tip = onMoth(m, proboscisPoint(m.tube, 1))
}
