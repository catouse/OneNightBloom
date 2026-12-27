import { V, FPS, TAU, clamp, mix, smooth, random, wingPhase } from './anatomy.js'

const { sin, cos, PI } = Math
export const ROWS = 43
export const COLS = 20

// After the blades have nested, close the whole cap together. Pinching
// each tip by its own fractional length would reverse their order where
// short petals lie under long ones. Water uses the same local section.
export function shapeBud(p, age) {
  if (age >= 27) return p
  const sleeve = smooth(27, 6, age) * smooth(-0.9, 2.5, p.z)
  const waist = 1 - 0.7 * smooth(18, -2, age) * smooth(4.88, 6.88, p.z)
  const lean = sleeve * smooth(1.1, 6.6, p.z)
  p.x = p.x * waist * (1 - 0.154 * sleeve) + 0.169 * lean - 0.27 * sleeve * smooth(6.6, 9.6, p.z)
  p.y = p.y * waist * (1 - 0.054 * sleeve) + 0.127 * lean + 0.19 * sleeve * smooth(6.7, 9.5, p.z)
  p.z *= 1 + 0.083 * sleeve
  return p
}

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
        droop: 0.26 + 0.74 * shape(),
        skew: shape() * 2 - 1,
        start: start + lag,
        end: end + lag,
      })
      if (!j) {
        // The outer lances grow in staggered courses. A short broad
        // shoulder sheaths the base of the finer blade beside it.
        const p = petals.at(-1)
        const rank = 0.66 * sin(5 * a + offset) + 0.34 * p.skew
        p.len += 0.76 * (len - L) + 0.57 * rank
        p.width *= 1.31 - 0.26 * rank + 0.27 * p.lean
        p.taper = 0.54 * p.taper + 0.33 * rank
        p.start = start + 1.24 * lag + 1.68 * rank
        p.end += 2.3 * rank
        p.twist += 0.49 * p.lean + 0.23 * p.skew
        p.hook += 0.13 * rank
        p.ridge = 0.59 + 0.37 * shape() - 0.13 * rank
        p.blush = shape()
      }
    }
  }
  // Blades growing side by side share space even across whorls. Draw
  // their tips into loose fans, while keeping every insertion fixed.
  const phase = petals[0].phase
  for (const [i, p] of petals.entries()) {
    const count = layers[p.j][0]
    const left = petals[petals[i - 1]?.j === p.j ? i - 1 : i + count - 1]
    const right = petals[petals[i + 1]?.j === p.j ? i + 1 : i + 1 - count]
    p.left = ((p.a - left.a + TAU) % TAU) * 0.5
    p.right = ((right.a - p.a + TAU) % TAU) * 0.5
    const sector = p.a - phase + 0.087 * p.j
    p.sweep = 0.112 * sin(2 * sector) + 0.061 * sin(3 * sector + phase) + 0.21 * (p.right - p.left)
    p.vigour = 0.57 * cos(2 * sector) - 0.23 * sin(3 * sector + phase) + 0.4 * p.lean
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
  const shoulder = p.j
    ? (0.11 + 0.15 * p.flare) * sin(PI * smooth(0.42, 1, v))
    : (0.12 + 0.17 * p.flare) * sin(PI * smooth(0, 0.63, v)) - 0.09 * smooth(0.57, 0.94, v)
  return s ** Math.max(0.4, taper) * (0.81 + 0.36 * v + 0.12 * sin(6.4 * v + p.phase) + shoulder) * p.width
}

// The mesh and moving contacts use the same longitudinal samples and surface folds.
export function sections(p, rows = ROWS) {
  return Array.from({ length: rows + 1 }, (_, i) => section(p, i / rows))
}

function section(p, v) {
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
  // Short stretches of thin margin roll independently. The deepest nick
  // sits inside a curl, so its two shoulders turn under at different rates.
  function lip(side) {
    const u = v - (0.62 + 0.26 * sin(p.phase * 3 + side * 2.3))
    const curl =
      smooth(0.31, 0.51, v) *
      smooth(1, 0.91, v) *
      (0.68 * Math.exp(-u * u * (102 + 61 * p.skew)) + 0.32 * smooth(-0.33, 1, cos(31 * v + side * p.phase)))
    return { curl, nick: curl * (0.024 + 0.049 * smooth(0.023, 0, Math.abs(u))) }
  }
  return {
    v,
    s,
    openAngle,
    budAngle,
    // A travelling band of slower expansion lingers in the folded
    // shoulder. The two margins reach it at different times.
    pause: mix(p.start, p.end, 0.26 + 0.39 * v + 0.081 * sin(6 * v + p.phase) - 0.085 * p.vigour),
    delay: (1.65 + 1.32 * p.flare) * (0.48 + 0.52 * Math.exp(-wrinkle * wrinkle)),
    half,
    curl,
    sweep: 0.13 * sin(p.phase + v * 3.7) * v + (p.j ? 0 : 0.093 * p.skew * sin(v * 4.8) * v),
    hook: p.hook * smooth(0.62, 1, v) + p.lean * (0.13 * distal + 0.07 * distal * distal),
    shoulder: smooth(0.18, 0.62, v) * (1 - 0.62 * smooth(0.72, 1, v)),
    arch: Math.exp(-wrinkle * wrinkle),
    ruffle:
      (p.j ? 1 : 0.27) *
      (0.44 + 0.56 * distal) *
      (sin(39 * v + p.phase + 1.6 * sin(9 * v + p.phase)) +
        0.46 * sin(64 * v - 2 * p.phase) +
        0.24 * cos(87 * v + p.phase)),
    tip: distal,
    give: smooth(0.42, 0.97, v) * (0.63 + 0.37 * sin(6 * v + p.phase)),
    basal: 1 - smooth(0.36, 0.6, v),
    outer: smooth(0.6, 0.81, v),
    leftLip: p.j ? lip(-1) : null,
    rightLip: p.j ? lip(1) : null,
    nick: 0.091 * smooth(0.049, 0, Math.abs(p.notch - v)) + 0.134 * smooth(0.026, 0, Math.abs(p.split - v)),
  }
}

// Estimate the chord error on both rolled margins before allocating the
// mesh. Subdivide only where the blade needs it. Keep this topology for
// the entire night so a surface lock and its previous-frame exposure agree.
export function refine(p, lines) {
  const fine = [lines[0]]
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1],
      b = lines[i]
    const mid = section(p, (a.v + b.v) / 2)
    let error = 0
    for (const x of [-1, 1]) {
      const l = fold(p, a, x),
        r = fold(p, b, x),
        m = fold(p, mid, x)
      error = Math.max(
        error,
        Math.hypot(m.across - (l.across + r.across) / 2, m.height - (l.height + r.height) / 2)
      )
    }
    // Close to the apex the widening of a *packed* tip can be much faster
    // than on the free margin. Sample there even on a very narrow lance.
    const cuts = Math.max(
      p.j && b.v > 0.91 ? (b.v === 1 ? 5 : 2) : 1,
      Math.min(b.v === 1 ? 7 : 4, Math.ceil(Math.sqrt(error / (p.j ? 0.011 : 0.025))))
    )
    if (cuts > 1) {
      b.inserts = []
      for (let j = 1; j < cuts; j++) {
        const u = b.v === 1 ? 1 - (1 - j / cuts) ** 2 : j / cuts
        const extra = section(p, mix(a.v, b.v, u))
        b.inserts.push(extra)
        fine.push(extra)
      }
    }
    fine.push(b)
  }
  return fine
}

export function fold(p, line, x) {
  const { phase, twist } = p
  const { v, half } = line
  const edge = Math.abs(x)
  const lip = x < 0 ? line.leftLip : line.rightLip
  const foldBack = lip ? lip.curl * edge ** 6 : 0
  const wave = 0.043 * sin(19 * v + 4 * x + phase) + 0.021 * sin(33 * v + x * 6 + phase)
  const ripple = 0.017 * sin(x * 18 + 4 * v + phase) + 0.026 * sin(x * 10 + phase + v)
  const rolled = (line.curl + 0.35 * line.arch * p.flare) * Math.max(0, x * p.flank) ** 3
  const nick = line.nick * Math.max(0, -x * p.flank) ** 6 + (lip ? lip.nick * edge ** 6 : 0)
  const bias = (p.bias * (0.85 + 0.53 * sin(7 * v + phase)) + p.lean * line.tip * 0.44) * x
  const across = half * x * (1 + bias + wave * edge * v - rolled * 0.43 - nick)
  // The reserve length is in shallow accordion folds. The midrib stays stiff.
  const ribs = x * (15 + 3.2 * sin(phase)) + v * (3.4 + p.hook * 9) + phase + 0.65 * sin(6 * v + 4 * x)
  const seam = (x - p.flank * (0.56 + 0.26 * sin(5 * v + phase) + 0.18 * (v - p.foldAt))) / 0.22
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
      ripple * (p.j ? 1 - 0.78 * smooth(0.1, 0.34, edge) : 1) +
      foldBack * (0.081 * p.flank * x + 0.039 * sin(71 * v + 4 * phase)) +
      (wave + 0.016 * sin(48 * v + 5 * x - phase)) * edge ** 3 +
      line.give * p.skew * (0.21 * x + 0.12 * x * x) +
      rolled * (p.bias > 0 ? 1 : -1) +
      line.arch * (0.105 * sin(7 * x + phase + 11 * v) * edge + 0.19 * p.skew * Math.exp(-seam * seam) * edge) +
      0.031 * sin(6 * x + phase - v * 3))
  // Raised midrib on the outward face, two shallower runners beside it.
  // It narrows as the tissue thins and remains registered to the pigment.
  if (p.j) return { across, height, pleat }
  const vein = x - 0.19 * p.lean * sin(5 * v)
  const keel = Math.exp(-29 * vein * vein) + 0.34 * Math.exp(-86 * (Math.abs(vein) - 0.53) ** 2)
  const relief = half * p.ridge * (0.22 - 0.12 * v) * keel
  return { across, height: height - relief, pleat, keel }
}

// Integrate the tangent, so a change in curvature moves every point beyond it.
// Flex is zero at the base. The distal third has the greatest freedom to bend.
export function trace(p, age, flex, lines, visit, last = lines.length - 1) {
  const swelling = smooth(-3, 27, age)
  const open = smooth(p.start, p.end, age)
  const strain = smooth(p.start - p.lead, p.end - p.lead, age) - smooth(p.start + p.lead, p.end + p.lead, age)
  const margin = p.margin
  // The packed, tall anthers fill the middle of the young bud. This
  // support recedes as the walls grow long enough to clear them.
  const cradle = (0.22 + 0.31 * (1 - swelling)) * (1 - smooth(23, 43, age))
  const segment = p.len / (lines.length - 1)
  const size = 0.72 + 0.128 * swelling + 0.152 * open
  const free = p.j ? 1 - smooth(0, 1, p.ballast || 0) : 0
  const sweep = p.sweep * free * open
  const radial = p.radial ?? -sin(p.a)
  const hang = free * radial * (0.22 + 0.22 * p.droop)
  // The lower outer lances yield to the mass of the expanding corolla.
  const drape = p.j ? 0 : 0.26 * Math.max(0, radial) * smooth(p.end - 14, p.end + 1, age)
  const vigour = free * p.vigour * (p.j === 3 ? 0.3 : 1)
  let r = 1.17 - 0.177 * p.j,
    z = -0.88 + p.j * 0.27
  const row = { open, flank: p.flank, crimp: 0, leftBend: 0, rightBend: 0, leftDrag: 0, rightDrag: 0 }
  const sag = (p.sag || 0) * open
  // The margins hang first. The supporting rib relaxes only once
  // longitudinal growth slows and the tip is no longer under tension.
  const relaxed = p.tipFlex || 0
  const localAge = (l) => {
    if (!free) return age
    const t = age - l.pause
    return age - free * l.delay * (smooth(-4.7, 0, t) - smooth(0, 7.2, t))
  }
  const loosenAt = (v, t) => smooth(p.start - 4 + 7 * v, p.end - 3.5 + 5 * v, t)
  const caught = !p.j && margin ? margin[2].held : 0
  const bendAt = (l, u) =>
    mix(l.budAngle * (0.75 + 0.25 * swelling), l.openAngle, u) +
    u * u * (hang * l.v * l.v + vigour * l.shoulder * 0.133 + drape * l.shoulder) +
    flex * l.v * (0.62 + 0.38 * l.v) -
    (p.held || 0) * l.shoulder -
    caught * l.outer * 0.81 +
    relaxed * l.tip * l.tip
  function place(i, l, r, z, t, loosen, sd, cd) {
    const v = l.v
    const held = margin
      ? margin[0].held * l.basal + margin[1].held * (1 - l.basal - l.outer) + margin[2].held * l.outer
      : 0
    const crease = margin
      ? margin[0].crease * l.basal + margin[1].crease * (1 - l.basal - l.outer) + margin[2].crease * l.outer
      : 0
    // Folded edges expand in patches as the denser midrib straightens.
    // A short, elastic bulge fades out. Only a compressed seam leaves a ridge.
    const begin = p.start + 9 * v,
      end = p.end - 10 + 8 * v
    const release = smooth(begin - p.lead, end - p.lead, t)
    // Unequal growth of the two margins leaves excess length on one side
    // of the rib. The travelling front reaches the tip last.
    const spread = smooth(begin, end, t)
    row.leftGrowth = (smooth(begin + p.lead, end + p.lead, t) - spread) * l.shoulder
    row.rightGrowth = (release - spread) * l.shoulder
    row.ruffle = l.ruffle
    row.billow = l.arch * release * (1 - release) * (p.j ? 1.12 : 0.34)
    row.crease = crease * l.shoulder
    if (margin) {
      const mid = 1 - l.basal - l.outer
      row.crimp = margin[0].crimp * l.basal + margin[1].crimp * mid + margin[2].crimp * l.outer
      row.leftBend = margin[0].left * l.basal + margin[1].left * mid + margin[2].left * l.outer
      row.rightBend = margin[0].right * l.basal + margin[1].right * mid + margin[2].right * l.outer
      row.leftDrag = margin[0].leftDrag * l.basal + margin[1].leftDrag * mid + margin[2].leftDrag * l.outer
      row.rightDrag = margin[0].rightDrag * l.basal + margin[1].rightDrag * mid + margin[2].rightDrag * l.outer
    }
    row.sag = sag * l.give
    row.tipTuck = l.tip * (0.11 + 0.3 * p.flare) * (1 - 0.56 * open)
    row.lean = p.lean * l.tip
    row.inverseWidth = 1 / (l.half + 0.003)
    row.sd = sd
    row.cd = cd
    const twist = strain * v * 0.29 - caught * p.flank * l.outer * 0.46
    const angle = p.a + l.sweep + loosen * l.hook + (1 - open) * v * 0.21 + twist + sweep * v * loosen
    row.ca = cos(angle)
    row.sa = sin(angle)
    // A soft limit lets the contracting shoulders run into the tip
    // without a corner where the packed width meets the free width.
    const width = (0.15 + 0.22 * (r + Math.sqrt(r * r + 0.033))) / (l.half + 0.04)
    const packed = width / Math.sqrt(Math.sqrt(1 + (width / 1.19) ** 4))
    row.width = mix(packed + l.tip * (Math.sqrt(packed * 1.19) - packed) * 0.56, 1, open)
    row.strain = strain * l.shoulder + row.billow * p.lean * 0.57
    row.hinge = p.flank * held * l.shoulder
    // Extension propagates from the base. Packing temporarily keeps slack
    // in the blade, and the advancing side comes under tension first.
    row.tension =
      0.54 * loosen +
      0.31 * open +
      0.15 * smooth(0.52, 1.1, row.width) -
      l.shoulder * (1.2 * Math.max(held, 0) + 0.12 * (p.pressure || 0))
    const packing = (0.11 + 0.29 * (3 - p.j)) * smooth(0.54, 1, v)
    // Distal tissue protruding beyond the white bud curls free first.
    const flick = p.j ? 0 : Math.max(0, p.len - 12.9) * (0.18 + 0.33 * p.flare) * v ** 12
    row.r = r + cradle * l.s * l.s + (1 - loosen) * (v ** 5 * 0.27 + packing + flick)
    row.z = z - open * 0.3 * v * v
    const drift = (angle - p.a - (1 - open) * v * 0.21) * 0.72
    row.left = 1 / Math.max(0.25, r * (p.left + drift))
    row.right = 1 / Math.max(0.25, r * (p.right - drift))
    visit(i, l, row)
  }
  for (let i = 0; i <= last; i++) {
    const l = lines[i],
      t = localAge(l),
      loosen = loosenAt(l.v, t),
      bend = bendAt(l, loosen)
    const length = segment * (size + free * 0.082 * (loosen - open) + 0.071 * vigour * loosen)
    const sd = sin(bend),
      cd = cos(bend)
    if (i) {
      r += length * sd
      z += length * cd
    }
    // Inserted rows follow the same midrib segments as the moving dew,
    // but evaluate their own tangents, curl and transverse folds.
    if (l.inserts)
      for (const sub of l.inserts) {
        const back = (l.v - sub.v) * length * (lines.length - 1)
        const time = localAge(sub),
          u = loosenAt(sub.v, time),
          a = bendAt(sub, u)
        place(i, sub, r - back * sd, z - back * cd, time, u, sin(a), cos(a))
      }
    place(i, l, r, z, t, loosen, sd, cd)
  }
}

export function tension(row, across) {
  const surplus = across < 0 ? row.leftGrowth : row.rightGrowth
  return clamp(row.tension + across * (0.41 * row.strain - row.hinge) - Math.abs(across) * 0.55 * surplus)
}

export function vertex(row, across, height, out, pleat = 0, taut = tension(row, across)) {
  const side = across * row.inverseWidth * row.flank
  const ridge = smooth(0.37, 0, Math.abs(side - 0.69))
  let w = across * row.width * (1 + 0.38 * row.strain * across + row.billow * side * 0.27)
  const overlap = smooth(0.44, 1.31, Math.abs(w) * (w < 0 ? row.left : row.right))
  w *= 1 - 0.168 * overlap
  const slack = pleat * (1 - 0.84 * taut + row.crimp * ridge * 4.6)
  const buckle = w * side * (0.56 * row.billow + row.crease * (1.82 * ridge * ridge - 0.4))
  const natural =
    (height + slack) * row.width +
    buckle +
    (1 - row.open) * w * w * 0.14 +
    w * (1.34 * row.strain + 1.9 * row.hinge)
  // A crowded whorl closes like overlapping scales. On contact one lip
  // lifts while its neighbour yields on the underside.
  const rim = smooth(0.21, 1.1, Math.abs(side)) * Math.abs(w)
  const pressure = w < 0 ? row.leftBend : row.rightBend
  const drag = w < 0 ? row.leftDrag : row.rightDrag
  const surplus = w < 0 ? row.leftGrowth : row.rightGrowth
  // A compressed lip takes up its excess length in fine undulations. The
  // old seam still catches light after the larger elastic fold has gone.
  const compression = Math.max(0, surplus) + Math.abs(pressure) + row.crease * ridge
  const wrinkle = row.ruffle * (0.018 + 0.027 * (1 - taut) + 0.24 * compression) * side * side
  const cup = mix(natural, 0.34 * w, overlap * 0.65) + rim * (pressure + wrinkle - 0.37 * row.sag)
  const radius = row.r - row.cd * cup - 0.025
  const r = 0.025 + 0.5 * (radius + Math.sqrt(radius * radius + 0.002))
  const slide = w * (row.strain * 0.82 + row.lean * 0.59) + (drag + 0.61 * surplus - row.tipTuck) * rim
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
    p.tipFlex = p.tipSpeed = p.waterLoad = 0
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
      const span = p.j ? (0.9 * width) / (0.19 + 1.35 * v) : (1.16 * width) / (1 - 0.46 * smooth(0.55, 0.88, v))
      return {
        span: span * span,
        pinned: null,
        slipped: false,
        velocity: 0,
        held: 0,
        crease: 0,
        crimp: 0,
        compression: 0,
        speed: 0,
        shear: 0,
        left: 0,
        right: 0,
        leftDrag: 0,
        rightDrag: 0,
      }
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
  const offset = petal.arm - peer.arm
  const chord = offset ** 2 + petal.chord * petal.arm * peer.arm
  for (let i = 0; i < petal.margin.length; i++) {
    const m = petal.margin[i]
    if (m.slipped && !m.velocity && !m.held && !m.compression && !m.speed && !m.shear && !m.crimp) continue
    let load = 0,
      squeeze = 0
    if (!m.slipped) {
      const gap = chord / m.span
      squeeze = 0.105 * smooth(1.04, 0.51, gap) * smooth(petal.start - 3, petal.start + 5, age)
      // Static friction follows the relative extension of this pair. The
      // tangential displacement is limited by the remaining contact area.
      const limit = 0.113 * smooth(1.02, 0.69, gap)
      m.shear = clamp(m.shear + 0.64 * (offset - (m.last ?? offset)), -limit, limit)
      m.last = offset
      // A broad overlapping bract grips early and peels from its shoulder
      // toward the tip. Friction persists until either shear or lift wins.
      const sheath = !petal.j
      const grip = sheath ? smooth(1.04, 0.29, gap) : 0
      if ((sheath || gap > 0.76) && m.pinned === null) m.pinned = petal.angle - 0.16 * peer.angle
      if (m.pinned !== null) {
        const strain = Math.max(0, petal.angle - 0.16 * peer.angle - m.pinned)
        const threshold = 0.076 + petal.curl * 0.14 + grip * (0.044 + i * 0.036)
        if (gap >= 1 || strain + (sheath ? 0.21 * Math.abs(m.shear) : 0) >= threshold) m.slipped = true
        else load = sheath ? grip * strain : strain
      }
      if (age >= petal.end - 2.2) m.slipped = true
    }
    // The free edge recovers faster than the permanent crease left by
    // tangential drag. Keep both in the fixed-step state for rewinding.
    m.velocity += (1.55 * petal.stiffness * (load - m.held) - 8.4 * m.velocity) / FPS
    m.held += m.velocity / FPS
    if (!m.slipped) m.crease += (Math.max(0, m.held - 0.018) - m.crease) * (3.2 / FPS)
    if (m.slipped && Math.abs(m.held) + Math.abs(m.velocity) < 1e-6) m.velocity = m.held = 0
    m.speed += (108 * (squeeze + 0.64 * load - m.compression) - 7.4 * m.speed) / FPS
    m.compression += m.speed / FPS
    // The buckled tissue recovers more slowly than the edge springs
    // apart. Only the smaller plastic crease survives that relaxation.
    const strain = Math.max(0, m.compression) + 0.47 * Math.abs(m.shear)
    m.crimp += (strain - m.crimp) * ((strain > m.crimp ? 3.8 : 0.48 + 0.24 * petal.flare) / FPS)
    if (m.slipped && m.crimp < 0.00001) m.crimp = 0
    if (m.slipped) {
      m.shear *= 0.83
      if (Math.abs(m.shear) < 1e-6) m.shear = 0
      if (Math.abs(m.compression) + Math.abs(m.speed) < 1e-6) m.speed = m.compression = 0
    }
    // One edge bends up while the edge above yields. The midrib and
    // untouched side remain free. Rebuild both reactions each tick.
    const left = petal.flank > 0 ? m : peer.margin[i]
    const right = petal.flank > 0 ? peer.margin[i] : m
    left.right += m.compression
    right.left -= m.compression
    left.rightDrag -= petal.flank * m.shear
    right.leftDrag += petal.flank * m.shear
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

// Lateral torque is greatest while weight is shifting between sides.
// Sample at the same instant as neck lift, including between physics steps.
export function neckLean({ petals, mass }, age) {
  if (age <= 0 || age >= 69) return 0
  let moment = 0
  for (const p of petals) {
    const u = extension(p, age)
    moment += p.weight * p.ca * 4 * u * (1 - u)
  }
  return 0.33 * moment / mass
}

export function bendPetals(f, p, drops) {
  const { age, canopy } = f
  const { petals, pairs } = canopy
  const near = smooth(10, 4.5, p.moth.pos.distanceTo(f.pos) / f.scale) * f.open
  if (age < -3 || (canopy.settled && !p.env.wind && !near)) return
  const inverse = f.q.clone().invert()
  const local = p.moth.pos.clone().sub(f.pos).applyQuaternion(inverse)
  const wash = near * (0.044 - 0.027 * p.moth.support) * (0.6 + 0.4 * cos(wingPhase(p.t)))
  const swelling = 0.75 + 0.25 * smooth(-3, 27, age)
  // Wind projected on each blade. Its base remains fixed to the floral tube.
  const gust = V(2.7, 0, -5.7).normalize().applyQuaternion(inverse)
  const gravity = V(0, -1, 0).applyQuaternion(inverse)
  for (const petal of petals) {
    const opening = extension(petal, age)
    petal.arm = 1.17 - 0.177 * petal.j + petal.len * (0.126 + 0.36 * opening)
    petal.angle = mix(petal.bud * swelling, petal.open, opening) + petal.flex * 0.31
    const adjacency = smooth(0, 5, local.x * petal.ca + local.y * petal.sa)
    const wind = p.env.wind * (gust.x * petal.ca + gust.y * petal.sa - gust.z * 0.71)
    petal.force = (0.17 * wind * opening + wash * adjacency - petal.flex) * petal.stiffness
    petal.pressure = 0
    const shoulder = petal.inclination + petal.spread * 0.93 + petal.flex
    const radial = gravity.x * petal.ca + gravity.y * petal.sa
    petal.radial = radial
    petal.down = cos(shoulder) * radial - sin(shoulder) * gravity.z
    petal.sag = 0.56 * petal.droop * petal.down
    petal.waterLoad = 0
    if (petal.ballast) petal.ballast = Math.max(0, petal.ballast - 1 / (5 * FPS))
    for (const m of petal.margin) m.left = m.right = m.leftDrag = m.rightDrag = 0
  }
  if (drops)
    for (const drop of drops) {
      if (drop.place !== 'petal') continue
      const petal = petals[drop.petal]
      // A wet midrib stays under tension. Relax it gradually after
      // the last bead departs, independently of the immediate recoil.
      petal.ballast = 1
      petal.waterLoad += drop.r ** 3 * smooth(0.51, 0.97, drop.v)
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
  let still = age > 77 && !p.env.wind && !near
  for (const petal of petals) {
    const pinned = !petal.slipped
    peel(petal, petals[petal.neighbor], age)
    // Remember the last loaded margin that came free, including between frames.
    if (pinned && petal.slipped && petal.j && petal.held > 0.056) {
      const peer = petals[petal.neighbor]
      const x = (petal.ca * petal.arm + peer.ca * peer.arm) / 2
      const y = (petal.sa * petal.arm + peer.sa * peer.arm) / 2
      const z = 0.6 * petal.len * cos(petal.angle)
      canopy.slip = { step: p.step, pos: V(x, y, z), strain: petal.held }
    }
    petal.pressure = Math.max(petal.pressure, Math.max(0, petal.held) * 6)
    petal.speed += (petal.force - 4.8 * petal.speed) / FPS
    petal.flex += petal.speed / FPS
    // Once longitudinal extension slows, the cantilever at the apex can
    // droop under its own weight. A bead adds torque until it breaks free.
    const soft = 0.12 + 0.88 * smooth(petal.end - 2, petal.end + 8, age)
    const target =
      petal.sag * extension(petal, age) * soft +
      18 * petal.waterLoad * petal.down -
      1.9 * petal.flank * petal.margin[2].held
    petal.tipSpeed += (0.47 * petal.stiffness * (target - petal.tipFlex) - 4.2 * petal.tipSpeed) / FPS
    petal.tipFlex += petal.tipSpeed / FPS
    if (
      still &&
      (Math.abs(petal.speed) > 0.00002 ||
        Math.abs(petal.tipSpeed) > 0.006 ||
        petal.margin.some((m) => m.velocity || m.speed || m.shear || m.crimp))
    )
      still = false
  }
  canopy.settled = still
  canopy.revision++
}
