import { V, FPS, TAU, clamp, mix, smooth, random, wingPhase } from './anatomy.js'

const { sin, cos, PI } = Math
export const ROWS = 43
export const COLS = 20

// From outer sepals to inner petals. Each row grows along its bent centreline.
const layers = [
  // count, length, half width, basal angle, fan, tip curl, first and last opening time
  [13, 14.1, 0.62, 1.12, 0.79, 0.52, 6, 44],
  [11, 12.3, 1.58, 0.82, 0.79, 0.74, 13, 51],
  [9, 11.3, 2.08, 0.62, 0.74, 0.68, 19, 58],
  [8, 9.75, 1.94, 0.56, 0.745, 0.61, 25, 65],
]

export function layout(rng) {
  const petals = []
  for (let j = 0; j < layers.length; j++) {
    const [n, L, W, a0, fan, curl, start, end] = layers[j]
    const offset = rng() * TAU
    for (let i = 0; i < n; i++) {
      const a = offset + ((i + 0.24 * (rng() - 0.5)) * TAU) / n
      const phase = rng() * TAU
      const len = L * (0.9 + 0.18 * rng())
      const width = W * (0.89 + 0.22 * rng())
      const inclination = a0 + (rng() - 0.5) * 0.26 + 0.035 * sin(a)
      const spread = fan + (rng() - 0.5) * 0.23
      const recurved = curl * (0.44 + rng() * 1.26)
      const twist = 0.76 * (rng() - 0.5)
      const lag = (rng() - 0.5) * 6
      const tint = j === 0 ? rng() * 0.7 : 0
      petals.push({
        a,
        j,
        len,
        width,
        phase,
        twist,
        inclination,
        spread,
        recurved,
        tint,
        start: start + lag,
        end: end + lag,
      })
    }
  }
  return petals
}

export function waterPetal(petals) {
  // Look for the downward-facing outer white petal, even when the seed changes.
  let petal = 13
  for (let i = 14; i < 24; i++) if (Math.cos(petals[i].a - 4.28) > Math.cos(petals[petal].a - 4.28)) petal = i
  return petal
}

// The mesh and moving contacts use the same longitudinal samples and surface folds.
export function sections(p, rows = ROWS) {
  return Array.from({ length: rows + 1 }, (_, i) => {
    const v = i / rows
    const s = Math.max(0.001, sin(PI * v))
    const half = s ** (p.j ? 0.66 + v * 0.16 : 0.72) * (0.81 + 0.36 * v) * p.width
    const openAngle =
      p.inclination + p.spread * (1 - (1 - v) ** 2) + p.recurved * v ** 5 + 0.052 * sin(v * 10 + p.phase)
    const budAngle = (0.74 - 0.085 * p.j) * cos(PI * v) - 0.098 - (3 - p.j) * 0.019
    return { v, s, openAngle, budAngle, half, sweep: 0.105 * sin(p.phase + v * 3.7) * v }
  })
}

export function fold(p, line, x) {
  const { phase, twist } = p
  const { v, half } = line
  const edge = Math.abs(x)
  const wave = 0.047 * sin(19 * v + 4 * x + phase) + 0.025 * sin(33 * v + x * 6 + phase)
  const ripple = 0.017 * sin(x * 18 + 4 * v + phase) + 0.026 * sin(x * 10 + phase + v)
  const across = half * x * (1 + wave * edge * v)
  const pleat = 0.013 * sin(x * 28 + v * 2.9 + phase) * edge
  const height =
    half * (0.175 * x * x + twist * v * x + ripple + pleat + wave * edge ** 3) + 0.014 * sin(x * PI * 8)
  return { across, height }
}

// Integrate the tangent, so a change in curvature moves every point beyond it.
// Flex is zero at the base. The distal third has the greatest freedom to bend.
export function trace(p, age, flex, lines, visit, last = lines.length - 1) {
  const swelling = smooth(-3, 27, age)
  const open = smooth(p.start, p.end, age)
  const size = ((0.72 + 0.128 * swelling + 0.152 * open) * p.len) / (lines.length - 1)
  let r = 1.17 - 0.177 * p.j,
    z = -0.88 + p.j * 0.27
  const row = { open }
  for (let i = 0; i <= last; i++) {
    const l = lines[i],
      v = l.v
    const loosen = smooth(p.start - 4 + 7 * v, p.end - 3.5 + 5 * v, age)
    const bend = mix(l.budAngle * (0.75 + 0.25 * swelling), l.openAngle, loosen) + flex * v * (0.62 + 0.38 * v)
    row.sd = sin(bend)
    row.cd = cos(bend)
    if (i) {
      r += size * row.sd
      z += size * row.cd
    }
    const angle = p.a + l.sweep + (1 - open) * v * 0.21
    row.ca = cos(angle)
    row.sa = sin(angle)
    row.width = mix(Math.min(1.27, (0.15 + 0.44 * Math.max(0, r)) / (l.half + 0.04)), 1, open)
    row.r = r + (1 - loosen) * v ** 5 * 0.27
    row.z = z - open * 0.3 * v * v
    visit(i, l, row)
  }
}

export function vertex(row, across, height, out) {
  const w = across * row.width
  const cup = height * row.width + (1 - row.open) * w * w * 0.14
  const r = Math.max(0.025, row.r - row.cd * cup)
  return out.set(r * row.ca - w * row.sa, r * row.sa + w * row.ca, row.z + row.sd * cup)
}

// For contact we only need an envelope at the shoulder of each petal.
// Neighbours in successive whorls load each other until their edges part.
export function canopy(seed) {
  const petals = layout(random(seed))
  const pairs = []
  for (const [i, p] of petals.entries()) {
    p.bud = (0.74 - 0.085 * p.j) * 0.61 - 0.098 - (3 - p.j) * 0.019
    p.open = p.inclination + 0.46 * p.spread
    p.ca = cos(p.a)
    p.sa = sin(p.a)
    p.stiffness = 45 + 6.4 * p.j + 9 * cos(p.phase)
    p.flex = p.speed = p.pressure = p.force = 0
    p.angle = p.bud
    for (let j = 0; j < i; j++) {
      const other = petals[j]
      if (other.j + 1 !== p.j) continue
      const overlap = cos(other.a - p.a)
      if (overlap < 0.77) continue
      pairs.push({ outer: j, inner: i, contact: false, coverage: smooth(0.77, 0.985, overlap) })
    }
  }
  return { petals, pairs, settled: false, revision: 0 }
}

export function bendPetals(f, p, drops) {
  const { age, canopy } = f
  const { petals, pairs } = canopy
  const near = smooth(10, 4.5, p.moth.pos.distanceTo(f.pos) / f.scale) * f.open
  if (age < -3 || (canopy.settled && !p.env.wind && !near)) return
  const local = p.moth.pos.clone().sub(f.pos).applyQuaternion(f.q.clone().invert())
  const wash = near * (0.044 - 0.027 * p.moth.support) * (0.6 + 0.4 * cos(wingPhase(p.t)))
  const swelling = 0.75 + 0.25 * smooth(-3, 27, age)
  // Wind projected on each blade. Its base remains fixed to the floral tube.
  const gust = V(2.7, 0, -5.7).normalize().applyQuaternion(f.q.clone().invert())
  for (const petal of petals) {
    const opening = smooth(petal.start - 2.1, petal.end - 2.2, age)
    petal.angle = mix(petal.bud * swelling, petal.open, opening) + petal.flex * 0.31
    const adjacency = smooth(0, 5, local.x * petal.ca + local.y * petal.sa)
    const wind = p.env.wind * (gust.x * petal.ca + gust.y * petal.sa - gust.z * 0.71)
    petal.force = (0.17 * wind * opening + wash * adjacency - petal.flex) * petal.stiffness
    petal.pressure = 0
  }
  if (drops)
    for (const drop of drops) {
      if (drop.place !== 'petal') continue
      const petal = petals[drop.petal]
      petal.force -= 195 * drop.r ** 3 * drop.v * petal.sa * smooth(0.08, 0.68, f.open)
    }
  for (const pair of pairs) {
    const outer = petals[pair.outer],
      inner = petals[pair.inner]
    const mean = 0.5 * (outer.angle + inner.angle)
    // Project the distance between the two stems onto their common normal.
    const gap = 0.177 * cos(mean) + 0.27 * sin(mean) + 10 * sin(0.5 * (outer.angle - inner.angle))
    const packing = 0.38 + pair.coverage * 0.14 - gap
    if (packing < (pair.contact ? -0.15 : 0)) {
      pair.contact = false
      continue
    }
    // Pinning resists the first slip. The contact can then release and ring down.
    const pressure = clamp(packing / 0.23, -0.34, 1) * pair.coverage
    const drag = (outer.speed - inner.speed) * (pair.contact ? 2.7 : 1.2)
    const force = 2.3 * pressure - drag
    outer.force += force
    inner.force -= force
    outer.pressure = Math.max(outer.pressure, pressure)
    inner.pressure = Math.max(inner.pressure, pressure)
    pair.contact = true
  }
  let still = age > 69 && !p.env.wind && !near
  for (const petal of petals) {
    petal.speed += (petal.force - 4.8 * petal.speed) / FPS
    petal.flex += petal.speed / FPS
    if (Math.abs(petal.speed) > 0.00002) still = false
  }
  canopy.settled = still
  canopy.revision++
}
