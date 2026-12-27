import { FPS, TAU, V, headPoint, inFlower, onMoth, smooth } from './anatomy.js'

// A puff represents a short emission from the throat, not a visible grain.
// Its Gaussian width grows as it is transported through the courtyard.
const interval = FPS / 4
export const puffLimit = 52
const { sin, cos, exp, sqrt } = Math

export function breeze(t, phase, gust) {
  return V(
    1.47 + 0.17 * sin(0.7 * t + phase) + gust * 2.7,
    0.72 + 0.12 * cos(t * 0.63),
    0.61 + 0.17 * cos(0.57 * t + phase) - gust * 5.7
  )
}

export function disperse(w, p) {
  const { air, gust } = p.env
  for (let i = 0; i < p.flowers.length; i++) {
    const f = p.flowers[i]
    const stream = w.plumes[i]
    const rate = smooth(37, 68, f.age - w.delay) * (0.28 + 0.72 * w.nectar[i])
    if (w.step % interval === 0 && rate > 0) {
      stream.unshift({
        pos: inFlower(f, V(0.18, -0.18, 5.32)),
        born: w.step,
        phase: w.phaseOffset + p.t * 1.23 + i * 2.1,
        rate,
      })
    }
    if (stream.length && w.step - stream.at(-1).born >= puffLimit * interval) stream.pop()
    for (const puff of stream) {
      const age = (w.step - puff.born) / FPS
      const spin = puff.phase + age * 1.9
      const x = puff.pos.x,
        y = puff.pos.y
      // The lower part of the garden has an updraft. A gust shears the
      // plume sideways. Old scent takes time to clear after the gust.
      const rise = smooth(0, -3, y) * 0.58
      puff.pos.x += (air.x + 0.17 * cos(spin) + 0.14 * sin(y - p.t)) / FPS
      puff.pos.y += (air.y + rise + 0.24 * sin(spin) + 0.12 * cos(x * 0.47)) / FPS
      puff.pos.z += (air.z + 0.27 * cos(spin + x * 0.41) + rise * 0.4) / FPS
      puff.rate *= 1 - (gust * 1.05) / FPS
      const variance = 1.95 + age * 0.79
      puff.width = sqrt(variance)
      puff.falloff = -0.5 / variance
      puff.strength = (puff.rate * (1 - smooth(9, 13, age)) * 0.63) / (variance * puff.width)
    }
  }
}

export function concentration(stream, pos) {
  let value = 0
  for (const cloud of stream) {
    const d = pos.distanceToSquared(cloud.pos) * cloud.falloff
    if (d > -9) value += cloud.strength * exp(d)
  }
  return value
}

// The same sweep is used for the two rendered antennae and for sampling.
export const root = (side) => V(-1.3, 0.29, 0.19 * side)
export const tip = (side) => V(-3.17, 1.07, 1.195 * side)
export function antenna(t, side, { support, feel }) {
  const yaw = side * (0.104 * sin(t * 0.81 * TAU + side * 0.6) - support * 0.13) + 0.108 * feel
  const pitch = 0.082 * sin(t * 3.5 + side * 1.9) + 0.11 * support + (0.045 + 0.034 * side) * feel
  return { yaw, pitch }
}
export function sensor(p, side) {
  const { yaw, pitch } = antenna(p.t, side, p.moth)
  const base = root(side)
  const end = tip(side)
    .sub(base)
    .applyAxisAngle(V(0, 0, 1), pitch)
    .applyAxisAngle(V(0, 1, 0), yaw)
  return onMoth(p.moth, headPoint(p.moth, end.add(base)))
}

export function smell(w, p) {
  const left = sensor(p, -1),
    right = sensor(p, 1)
  for (let i = 0; i < w.plumes.length; i++) {
    const a = concentration(w.plumes[i], left)
    const b = concentration(w.plumes[i], right)
    const strength = 0.5 * (a + b)
    // Short receptor memory prevents chatter at the edge of a plume.
    w.signals[i] += (strength - w.signals[i]) * 0.075
    w.bias[i] += ((b - a) / (0.01 + a + b) - w.bias[i]) * 0.095
  }
}
