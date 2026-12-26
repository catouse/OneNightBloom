import { V, FPS, TAU, clamp, mix, smooth, random, wingPhase } from './anatomy.js'

const { sin, cos, PI } = Math
export const ROWS = 43
export const COLS = 20

// From outer sepals to inner petals. Each row grows along its bent centreline.
const layers = [
  // count, length, half width, basal angle, fan, tip curl, first and last opening time
  [13, 14.1, 0.62, 1.12, 0.79, 0.52, 6, 44],
  [11, 12.3, 1.58, 0.82, 0.79, 0.74, 13, 51],
  [9, 11.3, 2.08, 0.6, 0.74, 0.68, 19, 58],
  [8, 9.75, 1.94, 0.474, 0.69, 0.61, 25, 65],
]

export function layout(rng) {
  const petals = []
  for (let j = 0; j < layers.length; j++) {
    const [n, L, W, a0, fan, curl, start, end] = layers[j]
    const offset = rng() * TAU
    for (let i = 0; i < n; i++) {
      const a = offset + ((i + 0.39 * (rng() - 0.5)) * TAU) / n
      const phase = rng() * TAU
      const len = L * (0.9 + 0.18 * rng())
      const width = W * (0.89 + 0.22 * rng())
      const inclination = a0 + (rng() - 0.5) * (j >= 2 ? 0.15 : 0.26) + 0.035 * sin(a)
      const spread = fan + (rng() - 0.5) * 0.23
      const recurved = curl * (0.44 + rng() * 1.26)
      const twist = 0.76 * (rng() - 0.5)
      const lag = (rng() - 0.5) * 6
      const tint = j === 0 ? rng() * 0.7 : 0
      // The small variations belong to this blade, independently of the
      // sequence used by stamens and pinned water.
      const shape = random(phase * 1e8)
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
        bias: (shape() - 0.5) * 0.36,
        taper: (shape() - 0.5) * (j ? 0.64 : 0.38),
        curl: 0.11 + shape() * 0.25,
        hook: (shape() - 0.5) * 0.24,
        flank: shape() > 0.5 ? 1 : -1,
        notch: shape() > 0.69 ? 0.48 + 0.44 * shape() : -1,
        lead: (shape() - 0.5) * 7.4,
        flare: shape(),
        lean: shape() - 0.5,
        reflex: 0.42 - shape(),
        foldAt: 0.41 + 0.43 * shape(),
        split: shape() < 0.19 ? 0.71 + 0.23 * shape() : -1,
        start: start + lag,
        end: end + lag,
      })
    }
  }
  for (const [i, p] of petals.entries()) {
    const count = layers[p.j][0]
    const left = petals[petals[i - 1]?.j === p.j ? i - 1 : i + count - 1]
    const right = petals[petals[i + 1]?.j === p.j ? i + 1 : i + 1 - count]
    p.left = ((p.a - left.a + TAU) % TAU) * 0.5
    p.right = ((right.a - p.a + TAU) % TAU) * 0.5
    // The inner whorls grow into the volume left by the preceding one.
    // Reserve more clearance where a shoulder lies under another blade.
    if (p.j < 2) continue
    const reach = p.inclination + 0.56 * p.spread
    let crowd = 0
    for (const outer of petals) {
      if (outer.j !== p.j - 1) continue
      const overlap = smooth(0.75, 0.94, cos(outer.a - p.a))
      const stop = outer.inclination + 0.56 * outer.spread
      crowd = Math.max(crowd, (reach + 0.164 - stop) * overlap)
    }
    p.inclination -= 0.68 * crowd
    p.spread -= 0.57 * crowd
  }
  return petals
}

export function waterPetal(petals) {
  // Look for the downward-facing outer white petal, even when the seed changes.
  let petal = 13
  for (let i = 14; i < 24; i++) if (Math.cos(petals[i].a - 4.28) > Math.cos(petals[petal].a - 4.28)) petal = i
  return petal
}

// A narrow outer lance and a round-shouldered inner blade can converge
// on equally fine tips. Move the broadest part independently of the tip.
function halfWidth(p, v, s) {
  const broad = smooth(0.25, 0.88, v)
  const taper = p.j ? mix(0.69, 0.92 - 0.54 * p.flare + 0.68 * p.taper, broad) : 0.72 + p.taper * broad
  const shoulder = p.j ? (0.11 + 0.15 * p.flare) * sin(PI * smooth(0.42, 1, v)) : 0
  return s ** Math.max(0.4, taper) * (0.81 + 0.36 * v + 0.12 * sin(6.4 * v + p.phase) + shoulder) * p.width
}

// The mesh and moving contacts use the same longitudinal samples and surface folds.
export function sections(p, rows = ROWS) {
  return Array.from({ length: rows + 1 }, (_, i) => {
    const v = i / rows
    const s = Math.max(0.00004, sin(PI * v))
    const half = halfWidth(p, v, s)
    const distal = smooth(0.69, 1, v)
    const wrinkle = (v - p.foldAt) / 0.16
    const curl = p.curl * smooth(0.36, 0.71, v) * (0.5 + 0.5 * cos(15 * v - p.phase))
    const openAngle =
      p.inclination +
      p.spread * (1 - (1 - v) ** 2) +
      p.recurved * v ** 5 +
      0.094 * sin(v * 10 + p.phase) +
      p.hook * 3.7 * smooth(0.82, 1, v) +
      (1.28 - p.recurved) * p.reflex * distal
    const budAngle = (0.74 - 0.085 * p.j) * cos(PI * v) - 0.098 - (3 - p.j) * 0.019
    return {
      v,
      s,
      openAngle,
      budAngle,
      half,
      curl,
      sweep: 0.13 * sin(p.phase + v * 3.7) * v,
      hook: p.hook * smooth(0.62, 1, v) + p.lean * (0.13 * distal + 0.07 * distal * distal),
      shoulder: smooth(0.18, 0.62, v) * (1 - 0.62 * smooth(0.72, 1, v)),
      arch: Math.exp(-wrinkle * wrinkle),
      tip: distal,
      basal: 1 - smooth(0.36, 0.6, v),
      outer: smooth(0.6, 0.81, v),
      nick: 0.098 * smooth(0.049, 0, Math.abs(p.notch - v)) + 0.18 * smooth(0.026, 0, Math.abs(p.split - v)),
    }
  })
}

export function fold(p, line, x) {
  const { phase, twist } = p
  const { v, half } = line
  const edge = Math.abs(x)
  const wave = 0.047 * sin(19 * v + 4 * x + phase) + 0.025 * sin(33 * v + x * 6 + phase)
  const ripple = 0.017 * sin(x * 18 + 4 * v + phase) + 0.026 * sin(x * 10 + phase + v)
  const rolled = (line.curl + 0.38 * line.arch * p.flare) * Math.max(0, x * p.flank) ** 3
  const nick = line.nick * Math.max(0, -x * p.flank) ** 6
  const bias = (p.bias * (0.85 + 0.53 * sin(7 * v + phase)) + p.lean * line.tip * 0.44) * x
  const across = half * x * (1 + bias + wave * edge * v - rolled * 0.43 - nick)
  // The reserve length is in shallow accordion folds. The midrib stays stiff.
  const ribs = x * (15 + 3.2 * sin(phase)) + v * (3.4 + p.hook * 9) + phase + 0.65 * sin(6 * v + 4 * x)
  const pleat =
    half *
    (p.j ? 0.058 : 0.023) *
    edge *
    (sin(ribs) + 0.29 * sin(1.76 * ribs + v * 5)) *
    (0.67 + 0.33 * cos(12 * v - 3 * x + phase))
  const height =
    half *
    (0.175 * x * x +
      (twist * v + line.tip * 0.74 * p.lean) * x +
      ripple +
      (wave + 0.026 * sin(61 * v + 5 * x - phase)) * edge ** 3 +
      rolled * (p.bias > 0 ? 1 : -1) +
      0.115 * line.arch * sin(7 * x + phase + 11 * v) * edge +
      0.031 * sin(6 * x + phase - v * 3))
  return { across, height, pleat }
}

// Integrate the tangent, so a change in curvature moves every point beyond it.
// Flex is zero at the base. The distal third has the greatest freedom to bend.
export function trace(p, age, flex, lines, visit, last = lines.length - 1) {
  const swelling = smooth(-3, 27, age)
  const open = smooth(p.start, p.end, age)
  const strain = smooth(p.start - p.lead, p.end - p.lead, age) - smooth(p.start + p.lead, p.end + p.lead, age)
  const margin = p.margin
  const size = ((0.72 + 0.128 * swelling + 0.152 * open) * p.len) / (lines.length - 1)
  let r = 1.17 - 0.177 * p.j,
    z = -0.88 + p.j * 0.27
  const row = { open, flank: p.flank }
  for (let i = 0; i <= last; i++) {
    const l = lines[i],
      v = l.v
    const loosen = smooth(p.start - 4 + 7 * v, p.end - 3.5 + 5 * v, age)
    const held = margin
      ? margin[0].held * l.basal + margin[1].held * (1 - l.basal - l.outer) + margin[2].held * l.outer
      : 0
    const crease = margin
      ? margin[0].crease * l.basal + margin[1].crease * (1 - l.basal - l.outer) + margin[2].crease * l.outer
      : 0
    // Folded edges expand in patches as the denser midrib straightens.
    // A short, elastic bulge fades out. Only a compressed seam leaves a ridge.
    const release = smooth(p.start + 9 * v - p.lead, p.end - 10 + 8 * v - p.lead, age)
    row.billow = l.arch * release * (1 - release) * (p.j ? 1.12 : 0.34)
    row.crease = crease * l.shoulder
    row.inverseWidth = 1 / (l.half + 0.003)
    const bend =
      mix(l.budAngle * (0.75 + 0.25 * swelling), l.openAngle, loosen) +
      flex * v * (0.62 + 0.38 * v) -
      (p.held || 0) * l.shoulder
    row.sd = sin(bend)
    row.cd = cos(bend)
    if (i) {
      r += size * row.sd
      z += size * row.cd
    }
    const angle = p.a + l.sweep + loosen * l.hook + (1 - open) * v * 0.21 + strain * v * 0.29
    row.ca = cos(angle)
    row.sa = sin(angle)
    row.width = mix(Math.min(1.27, (0.15 + 0.44 * Math.max(0, r)) / (l.half + 0.04)), 1, open)
    row.strain = strain * l.shoulder + row.billow * p.lean * 0.57
    row.hinge = p.flank * held * l.shoulder
    // Extension propagates from the base. Packing temporarily keeps slack
    // in the blade, and the advancing side comes under tension first.
    row.tension =
      0.54 * loosen +
      0.31 * open +
      0.15 * smooth(0.52, 1.1, row.width) -
      l.shoulder * (1.2 * Math.max(held, 0) + 0.12 * (p.pressure || 0))
    row.r = r + (1 - loosen) * v ** 5 * 0.27
    row.z = z - open * 0.3 * v * v
    const drift = (angle - p.a - (1 - open) * v * 0.21) * 0.72
    row.left = 1 / Math.max(0.25, r * (p.left + drift))
    row.right = 1 / Math.max(0.25, r * (p.right - drift))
    visit(i, l, row)
  }
}

export function tension(row, across) {
  return clamp(row.tension + across * (0.41 * row.strain - row.hinge))
}

export function vertex(row, across, height, out, pleat = 0) {
  const side = across * row.inverseWidth * row.flank
  const ridge = Math.max(0, 1 - 3.45 * Math.abs(side - 0.69))
  let w = across * row.width * (1 + 0.38 * row.strain * across + row.billow * side * 0.27)
  const overlap = smooth(0.55, 1.19, Math.abs(w) * (w < 0 ? row.left : row.right))
  w *= 1 - 0.168 * overlap
  const slack = pleat * (1 - 0.84 * tension(row, across))
  const buckle = w * side * (0.56 * row.billow + row.crease * (1.82 * ridge * ridge - 0.4))
  const natural =
    (height + slack) * row.width +
    buckle +
    (1 - row.open) * w * w * 0.14 +
    w * (1.34 * row.strain + 1.9 * row.hinge)
  // A crowded whorl closes like overlapping scales. On contact one lip
  // lifts while its neighbour yields on the underside.
  const cup = mix(natural, 0.38 * w, overlap * 0.78)
  const r = Math.max(0.025, row.r - row.cd * cup)
  const slide = w * row.strain * 0.82
  return out.set(
    (r + row.sd * slide) * row.ca - w * row.sa,
    (r + row.sd * slide) * row.sa + w * row.ca,
    row.z + row.sd * cup + row.cd * slide
  )
}

// For contact we only need an envelope at the shoulder of each petal.
// Neighbours in successive whorls load each other until their edges part.
export function canopy(seed) {
  const petals = layout(random(seed))
  const pairs = []
  let mass = 0
  for (const [i, p] of petals.entries()) {
    p.bud = (0.74 - 0.085 * p.j) * 0.61 - 0.098 - (3 - p.j) * 0.019
    p.open = p.inclination + 0.46 * p.spread
    p.ca = cos(p.a)
    p.sa = sin(p.a)
    p.stiffness = 45 + 6.4 * p.j + 9 * cos(p.phase)
    p.flex = p.speed = p.pressure = p.force = 0
    p.angle = p.bud
    p.weight = p.len * p.len * p.width
    mass += p.weight
    // The tucked margin can catch under its neighbour in the same whorl.
    const count = layers[p.j][0]
    const next = i + p.flank
    p.neighbor = petals[next]?.j === p.j ? next : next - p.flank * count
    const other = petals[p.neighbor]
    p.chord = 2 * (1 - cos(p.a - other.a))
    p.margin = [0.36, 0.6, 0.81].map((v) => {
      const s = sin(PI * v)
      const width = halfWidth(p, v, s) + halfWidth(other, v, s)
      // Compare the chord at each section with the width of both folded
      // margins. The outer end of the seam has a longer lever arm.
      const span = (0.9 * width) / (0.19 + 1.35 * v)
      return { span: span * span, pinned: null, slipped: false, velocity: 0, held: 0, crease: 0 }
    })
    p.held = 0
    p.slipped = false
    for (let j = 0; j < i; j++) {
      const other = petals[j]
      if (other.j + 1 !== p.j) continue
      const overlap = cos(other.a - p.a)
      if (overlap < 0.77) continue
      pairs.push({ outer: j, inner: i, contact: false, coverage: smooth(0.77, 0.985, overlap) })
    }
  }
  const feet = Array.from({ length: 6 }, () => ({ load: 0, speed: 0 }))
  return { petals, pairs, feet, mass, settled: false, revision: 0 }
}

const extension = (petal, age) => smooth(petal.start - 2.1, petal.end - 2.2, age)

function peel(petal, peer, age) {
  const chord = (petal.arm - peer.arm) ** 2 + petal.chord * petal.arm * peer.arm
  for (const m of petal.margin) {
    if (m.slipped && !m.velocity && !m.held) continue
    let load = 0
    if (!m.slipped) {
      const gap = chord / m.span
      if (gap > 0.76 && m.pinned === null) m.pinned = petal.angle - 0.16 * peer.angle
      if (m.pinned !== null) {
        const strain = Math.max(0, petal.angle - 0.16 * peer.angle - m.pinned)
        if (gap >= 1 || strain >= 0.076 + petal.curl * 0.14) m.slipped = true
        else load = strain
      }
      if (age >= petal.end - 2.2) m.slipped = true
    }
    // The free edge recovers faster than the permanent crease left by
    // tangential drag. Keep both in the fixed-step state for rewinding.
    m.velocity += (1.55 * petal.stiffness * (load - m.held) - 8.4 * m.velocity) / FPS
    m.held += m.velocity / FPS
    if (!m.slipped) m.crease += (Math.max(0, m.held - 0.018) - m.crease) * (3.2 / FPS)
    if (m.slipped && Math.abs(m.held) + Math.abs(m.velocity) < 1e-6) m.velocity = m.held = 0
  }
  petal.held = petal.margin[1].held
  petal.slipped = petal.margin[1].slipped
}

export function neckLift({ petals, mass }, age) {
  if (age >= 69) return 0
  let moment = 0
  for (const petal of petals) moment += petal.weight * extension(petal, age)
  return 0.091 * (1 - moment / mass)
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
    const opening = extension(petal, age)
    petal.arm = 1.17 - 0.177 * petal.j + petal.len * (0.126 + 0.36 * opening)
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
    peel(petal, petals[petal.neighbor], age)
    petal.pressure = Math.max(petal.pressure, Math.max(0, petal.held) * 6)
    petal.speed += (petal.force - 4.8 * petal.speed) / FPS
    petal.flex += petal.speed / FPS
    if (still && (Math.abs(petal.speed) > 0.00002 || petal.margin.some((m) => m.velocity))) still = false
  }
  canopy.settled = still
  canopy.revision++
}
