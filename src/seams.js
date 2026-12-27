import { V, mix, smooth } from './anatomy.js'

// Resample bent midribs at equal distances from the throat. Two adjacent
// petals rarely meet at the same fraction of their lengths. Compare their
// actual positions, including the lag of one growing edge behind the other.
const steps = 54
const density = 4

export function seams(blades, cols, xyz, tissue) {
  const half = cols / 2
  const sheets = blades.map((p) => ({
    blade: p,
    samples: Array.from({ length: steps }, () => V()),
  }))
  const pairs = sheets.map((left, i) => {
    const right =
      sheets[i + 1]?.blade.j === left.blade.j ? sheets[i + 1] : sheets.find((p) => p.blade.j === left.blade.j)
    return { left, right }
  })
  const a = V(),
    b = V(),
    axis = V(),
    n = V(),
    slide = V(),
    point = V()
  const normal = Array.from({ length: steps }, () => V())
  const tangent = Array.from({ length: steps }, () => V())

  function sample(sheet) {
    const { blade, samples } = sheet
    let s = 0,
      previous = 0
    a.set(0, 0, 0)
    for (const { k } of blade.skin) {
      b.fromArray(xyz, 3 * (k + half))
      const d = b.length() * density
      if (d <= previous) continue
      while (s < steps && s <= d) {
        samples[s].lerpVectors(a, b, (s - previous) / (d - previous))
        s++
      }
      a.copy(b)
      previous = d
    }
    sheet.length = previous
    while (s < steps) samples[s++].copy(a)
  }
  // A tilted tangent plane lets one lip slide over the other. Blend the
  // bend into the blade before contact to keep a rounded profile. Preserve
  // the radial length so each vertex stays on the same station.
  function press(blade, sign, end) {
    for (const { k, v } of blade.skin) {
      if (v < 0.08) continue
      const start = k + half
      for (let c = 2; c <= half; c++) {
        const index = start + c * sign
        point.fromArray(xyz, 3 * index)
        const d2 = point.lengthSq(),
          d = Math.sqrt(d2) * density
        if (d >= end + 2 || d < 1) continue
        const j = d | 0,
          u = d - j
        n.lerpVectors(normal[j], normal[j + 1], u)
        const depth = sign * point.dot(n) + 0.033
        if (depth <= -0.28) continue
        const contact = depth > 0.28 ? depth : (depth + 0.28) ** 2 / 1.12
        const bend = contact * smooth(end + 2, end - 0.6, d)
        slide.lerpVectors(tangent[j], tangent[j + 1], u)
        point.addScaledVector(n, -sign * bend).addScaledVector(slide, 0.31 * sign * bend)
        point.multiplyScalar(Math.sqrt(d2 / point.lengthSq())).toArray(xyz, 3 * index)
        tissue[4 * index + 3] *= 1 - 0.68 * smooth(0, 0.62, bend)
      }
    }
  }
  // On every radial section, retain the height of the preceding whorl.
  // Project onto z - r: it stays well conditioned on upright buds and on
  // horizontal petals alike. Keep the water-bearing whorl fixed. Tuck the
  // white petals inside it and drape the shorter outer lances over it.
  const wrap = 64
  const inside = new Float32Array(wrap * steps)
  const outside = new Float32Array(wrap * steps)
  const peak = new Float32Array(steps)
  const falloff = new Float64Array(4)
  const rings = [0, 1, 2, 3].map((layer) =>
    sheets.filter((s) => s.blade.j === layer).flatMap(({ blade }) => blade.skin.map((line) => line.k))
  )
  // Both faces of the first white whorl use exactly the same samples.
  // On the lower face, turn the measuring axis with the opening bloom.
  // z-r alone ceases to separate two tips bent back below the throat.
  function measure(outer, underside) {
    inside.fill(-20)
    if (underside !== undefined) outside.fill(-20)
    for (const k of outer) {
      for (let c = k; c <= k + cols; c += 2) {
        const x = xyz[3 * c],
          y = xyz[3 * c + 1],
          z = xyz[3 * c + 2]
        const r = Math.sqrt(x * x + y * y),
          d = Math.sqrt(r * r + z * z) * density
        if (d >= steps || d < 1) continue
        const a = (1 + Math.atan2(y, x) / (Math.PI * 2)) * wrap
        const height = z - r,
          lower = underside === undefined ? -Infinity : underside * r - z,
          slope = 0.034 + 0.007 * r * r
        const from = (d | 0) - 1,
          to = Math.min(steps - 1, from + 3)
        for (let l = from; l <= to; l++) {
          const distance = Math.abs(l - d)
          falloff[l - from] = 0.142 * distance ** 2 + 0.68 * Math.max(0, distance - 1) ** 2
        }
        for (let i = (a | 0) - 1; i <= (a | 0) + 2; i++) {
          const base = (i % wrap) * steps
          // Fade out each sample before it leaves its four-cell stencil.
          // Even a slow change of azimuth must never pop a folded lip.
          const penalty = slope * (a - i) ** 2 + 0.9 * Math.max(0, Math.abs(a - i) - 1) ** 2
          const high = height - penalty,
            low = lower - penalty
          for (let l = from; l <= to; l++) {
            const cost = falloff[l - from]
            if (high - cost > inside[base + l]) inside[base + l] = high - cost
            if (low - cost > outside[base + l]) outside[base + l] = low - cost
          }
        }
      }
    }
  }
  function nest(ceiling, inner, side = 1, slope = 1) {
    const scale = 1 + slope * slope
    // Clear sections need no angular lookup. This upper bound includes
    // the whole width of the compliant band, even in a gust.
    peak.fill(-20)
    for (let start = 0; start < ceiling.length; start += steps)
      for (let l = 0; l < steps; l++) peak[l] = Math.max(peak[l], ceiling[start + l])
    for (const k of inner) {
      for (let c = k; c <= k + cols; c++) {
        const x = xyz[3 * c],
          y = xyz[3 * c + 1],
          z = xyz[3 * c + 2]
        const r = Math.sqrt(x * x + y * y),
          sq = r * r + z * z,
          d = Math.sqrt(sq) * density
        if (d >= steps - 1 || r < 0.09 || d < 2) continue
        const cell = d | 0,
          v = d - cell
        const height = side * (z - slope * r)
        // Ring samples spread apart as the fan opens. Leave enough room
        // between them for the narrow tip of a blade crossing a cell.
        const clearance = 0.138 + (side < 0 ? 0.0038 : 0.0013) * r * r
        if (height > mix(peak[cell], peak[cell + 1], v) + clearance + 0.24) continue
        const a = (1 + Math.atan2(y, x) / (Math.PI * 2)) * wrap
        const i = ((a | 0) % wrap) * steps + cell,
          j = (i + steps) % ceiling.length
        const wall = mix(mix(ceiling[i], ceiling[i + 1], v), mix(ceiling[j], ceiling[j + 1], v), a - (a | 0))
        const gap = wall + clearance - height
        if (gap <= -0.24) continue
        const lift = gap > 0.24 ? gap : (gap + 0.24) ** 2 / 0.96
        const level = Math.min(height + lift, Math.sqrt(sq) - 0.072)
        if (level <= height) continue
        const h = side * level
        // Solve z - slope*r = h at the unchanged distance from the base.
        const raised = (Math.sqrt(scale * sq - h * h) - slope * h) / scale
        xyz[3 * c] *= raised / r
        xyz[3 * c + 1] *= raised / r
        xyz[3 * c + 2] = slope * raised + h
        tissue[4 * c + 3] *= 1 - 0.6 * smooth(0, 0.48, lift)
      }
    }
  }
  return (age) => {
    const loosen = 0.28 + 0.72 * smooth(8, 25, age)
    for (const sheet of sheets) sample(sheet)
    for (const { left, right } of pairs) {
      const end = Math.min(steps - 3, left.length, right.length)
      for (let i = 1; i <= Math.ceil(end) + 2; i++) {
        const p = left.samples[i],
          q = right.samples[i]
        axis.addVectors(p, q).normalize()
        const edge = normal[i].subVectors(q, p).projectOnPlane(axis).normalize()
        slide.crossVectors(axis, edge)
        // Where the bud closes there is little room to lift a neighbour.
        const room = smooth(0.38, 2.25, Math.sqrt(p.x * p.x + p.y * p.y))
        edge.addScaledVector(slide, -(0.24 + 0.5 * room) * loosen).normalize()
        tangent[i].crossVectors(axis, edge)
      }
      press(left.blade, 1, end)
      press(right.blade, -1, end)
    }
    const underside = smooth(37, 19, age)
    measure(rings[1], underside)
    nest(outside, rings[0], -1, underside)
    nest(inside, rings[2])
    measure(rings[2])
    nest(inside, rings[3])
  }
}
