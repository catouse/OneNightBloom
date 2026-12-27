import { Euler, Quaternion, Ray } from 'three'
import { TAU, V } from './anatomy.js'

const { sin, cos, PI } = Math

export function bladeSurface(base, point, breadth, twist, sag, phase) {
  const axis = point.clone().sub(base)
  const side = V()
    .crossVectors(axis, V(0, 0, 1))
    .normalize()
  const length = axis.length()
  const dir = axis.clone().normalize()
  return function at(u, v) {
    const lateral = side.clone().applyAxisAngle(dir, twist + 0.44 * sin(v * 4.5 + phase))
    const normal = V().crossVectors(lateral, dir)
    const x = u * 2 - 1
    const warp = 0.07 * sin(14 * v + phase + x * 1.5) + 0.035 * cos(31 * v + x)
    const curl = (x * x * 0.55 - 0.09 * Math.abs(x)) * breadth * (0.65 + 0.4 * sin(v * 5 + phase))
    return axis
      .clone()
      .multiplyScalar(v)
      .addScaledVector(lateral, x * breadth * (1 + 0.065 * sin(TAU * v + phase)) + 0.03 * length * sin(v * PI))
      .addScaledVector(normal, -curl + warp * x * x * breadth + Math.sin(PI * v) * sag)
      .add(V(0, length * 0.12 * sin(v * PI), 0))
  }
}

export function bladePose(t, env, phase, bend = 0) {
  let roll = 0.006 * sin(0.55 * t + phase) + env.wind * (0.054 + 0.034 * sin(phase + t * 2.2))
  let pitch = 0.005 * cos(0.42 * t + phase) + env.gust * 0.042 * sin(phase + t * 3.9)
  if (env.idle) {
    const { sway, ripple } = env.idle
    roll += 0.016 * (sway * cos(phase) + ripple * sin(phase))
    pitch += 0.009 * (ripple * cos(phase) - sway * sin(phase))
  }
  return new Quaternion().setFromEuler(new Euler(pitch, 0, roll + bend))
}

export const receiver = [V(-18, -19, 5.8), V(3.1, -15.1, 10.15), 6.2, -0.97, 1.34]
export const leafPhase = 1.15
// The two foreground leaves under the flight path share their pose and
// triangulation with the pollen simulation. The last two entries are bead count and phase.
export const flightLeaves = [
  [[28, -14, 7], [8.2, -10.65, 6.3], 5.8, -0.88, 0.91, 76, 5.44559],
  [[28, -16, 7], [10.4, -13.5, 8.4], 4.55, -0.51, 0.8, 43, 5.59659],
]
export const catchers = [
  { base: receiver[0], phase: leafPhase, surface: bladeSurface(...receiver, leafPhase) },
  ...flightLeaves.map(([from, to, width, twist, sag, , phase]) => {
    const base = V(...from)
    return { base, phase, surface: bladeSurface(base, V(...to), width, twist, sag, phase) }
  }),
]
function cellsFor(surface) {
  const cells = []
  // Use the same triangles as the rendered blade and exclude its transparent margins.
  for (let i = 1; i < 27; i++) {
    for (let j = 0; j < 16; j++) {
      if (Math.abs(j - 7.5) > 5.9 * sin((PI * (i + 0.5)) / 28) ** 0.66) continue
      const a = surface(j / 16, i / 28),
        b = surface((j + 1) / 16, i / 28)
      const c = surface(j / 16, (i + 1) / 28),
        d = surface((j + 1) / 16, (i + 1) / 28)
      cells.push([a, b, c], [b, d, c])
    }
  }

  return cells
}

// Sweep the lower pole across the moving blade in its own rest frame.
export function leafContact(start, end, radius, q, leaf = catchers[0]) {
  if (end.y > -5 || start.y < -21) return
  const cells = (leaf.cells ??= cellsFor(leaf.surface))
  const inv = q.clone().invert()
  const from = start.clone().sub(leaf.base).applyQuaternion(inv)
  const dir = end.clone().sub(start).applyQuaternion(inv)
  const distance = dir.length()
  const ray = new Ray(from, dir.normalize())
  const hit = V()
  for (const [a, b, c] of cells) {
    if (!ray.intersectTriangle(a, b, c, false, hit)) continue
    if (hit.distanceTo(from) > distance + radius * 0.55) continue
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize()
    if (normal.dot(dir) > 0) normal.negate()
    return { local: hit.addScaledVector(normal, radius * 0.43), normal }
  }
}
