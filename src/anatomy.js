import { Euler, Quaternion, Vector3 } from 'three'

export const FPS = 60
export const END = 120
export const DEFAULT_SEED = 528
export const GRAINS = 28
export const TAU = Math.PI * 2
export const V = (x, y, z) => new Vector3(x, y, z)
export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
export const mix = (a, b, k) => a + (b - a) * k
export function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export function random(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

// Distances in centimetres. Local +Z follows the floral tube, +X points to the moth's tail.
export const flowers = [
  { id: 'first', base: V(-5.45, -1.2, 0), yaw: 0.57, tilt: 0.555, scale: 1, lag: 0 },
  { id: 'second', base: V(18.25, -6.15, -15.1), yaw: -0.84, tilt: 0.59, scale: 0.703, lag: 35 },
]
export const ANTHER = V(2.48, -0.77, 6.14)
export const STIGMA = V(0.21, 0.96, 7.24)
export const COAT = V(-0.275, -0.746, 0.18)
export const NECK = V(-0.725, 0.045, 0)
export const MOUTH = V(-1.35, -0.23, 0.055)
export const headPoint = (m, point) => point.clone().sub(NECK).applyQuaternion(m.head).add(NECK)
// The forelegs reach first. The trailing side and rear pair are still
// folding into position while the first claws start to bear weight.
export const plantAt = (i) => 0.764 + 0.044 * (i % 3) + (i < 3 ? 0.032 : 0)
export const footReach = (support, i) => smooth(0.045 + 0.09 * (i % 3) + (i < 3 ? 0.067 : 0), plantAt(i), support)
export const eyeCenter = (side) => V(-1.202, 0.094, 0.344 * side)
export const eyeAxis = (side) => V(-0.36, 0.086, 0.935 * side).normalize()
export const ANTHER_OFFSET = V(-0.024, 0.074, 0.109)
export const lip = { axis: V(1, -0.04, -0.22).normalize(), radius: 0.107, length: 0.253 }
export const LOBE = V(0.168, 0.096, 0.083)
export const STIGMA_OFFSET = V(0.049, 0.079, 0.105)
export const NECTAR = V(0.15, -0.34, 0.36)
export const landing = [-0.42, -2.14]
export const poseRotation = (yaw, pitch = 0.1, bank = 0) =>
  new Quaternion().setFromEuler(new Euler(bank, yaw, pitch, 'YXZ'))
const worldPoint = (f, v) => v.clone().multiplyScalar(f.scale).applyQuaternion(f.q).add(f.pos)
export const inFlower = (f, v) => worldPoint(f, v.clone().multiplyScalar(f.core))
export const onMoth = (m, v) => v.clone().applyQuaternion(m.q).add(m.pos)

export const wingPhase = (t) => (t * 2.36 + 0.08 * Math.sin(t * 4.24)) * TAU
