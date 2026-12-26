import { FPS, MOUTH, V, clamp, mix, smooth, onMoth } from './anatomy.js'

// Material distance along the proboscis, in cm. The radius of a wound
// strip is proportional to the square root of the length still on the roll.
const length = 5.53,
  inner = 0.094,
  outer = 0.364
const radius = (u) => Math.sqrt(mix(outer * outer, inner * inner, u))
const angle = (u) => (2 * length * u) / (outer + radius(u))
const rest = V(-0.958, 0.18, 0.146).normalize()

// Form a circular arc from the mouth to the first still-wound section.
// Solve sin(a)/a = chord/arc so moving closer does not shrink the tube.
function profile(lead, reach) {
  const distance = lead.length()
  const chord = distance / length
  const slack = Math.max(0, 0.055 * reach - Math.abs(chord - reach))
  const paid = clamp(Math.max(reach, chord) + (slack * slack) / Math.max(0.0001, 0.22 * reach))
  const along = distance > 1e-7 ? lead.clone().divideScalar(distance) : rest
  const across = V(-0.16, -0.58, 0.68).projectOnPlane(along).normalize()
  const ratio = paid ? Math.min(1, distance / (paid * length)) : 1
  let a = Math.sqrt(6 * (1 - ratio))
  if (a > 0.001)
    for (let i = 0; i < 3; i++) {
      a -= (Math.sin(a) - ratio * a) / (Math.cos(a) - ratio)
    }
  const forward = along.clone().multiplyScalar(Math.cos(a)).addScaledVector(across, -Math.sin(a))
  forward.lerp(rest, 1 - smooth(0, 0.27, paid)).normalize()
  const down = V(0, -1, 0)
    .projectOnPlane(forward)
    .normalize()
    .applyAxisAngle(forward, -0.39 + 0.16 * paid)
  const side = V().crossVectors(forward, down)
  const arcRadius = a < 0.001 ? 0 : distance / (2 * Math.sin(a))
  return { lead, paid, along, across, a, arcRadius, forward, down, side }
}
const closed = profile(V(), 0)

// The camera, nectar transfer and the rendered tube use one tip.
export function proboscisPoint(shape, u, p = V()) {
  const { lead, paid, along, across, a, arcRadius, forward, down, side } = shape
  p.copy(MOUTH)
  if (u < paid) {
    if (a < 0.001) return p.addScaledVector(lead, u / paid)
    const phase = a * ((2 * u) / paid - 1)
    return p
      .addScaledVector(lead, 0.5)
      .addScaledVector(along, arcRadius * Math.sin(phase))
      .addScaledVector(across, arcRadius * (Math.cos(phase) - Math.cos(a)))
  }
  const t = angle(u) - angle(paid)
  const r = radius(u)
  return p
    .add(lead)
    .addScaledVector(forward, r * Math.sin(t))
    .addScaledVector(down, radius(paid) - r * Math.cos(t))
    .addScaledVector(side, 0.021 * Math.sin(t * 0.83) + 0.054 * (u - paid))
}

export function probe(m, w, nectar, t) {
  m.mouth = onMoth(m, MOUTH)
  m.tube = closed
  if (m.reach > 0) {
    let lead
    if (w.state === 'probe' || w.state === 'sip') {
      lead = nectar.clone().sub(m.mouth).applyQuaternion(m.q.clone().invert()).multiplyScalar(m.reach)
      // Sweep across the throat, then settle onto the nectar bead.
      const hunt = smooth(0.13, 0.59, m.reach) * smooth(0.998, 0.865, m.reach)
      const phase = (t - w.since / FPS) * 5.12 + w.phaseOffset
      lead.x += 0.089 * hunt * Math.sin(phase * 0.81)
      lead.y += 0.144 * hunt * Math.cos(phase)
      lead.z += 0.239 * hunt * Math.sin(phase)
    } else {
      lead = w.startLead.clone().multiplyScalar(m.reach / w.startReach)
    }
    m.tube = profile(lead, m.reach)
  }
  m.tip = onMoth(m, proboscisPoint(m.tube, 1))
}
