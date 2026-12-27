import * as T from 'three'
import { ANTHER, NECTAR, V, smooth, mix, random, clamp } from './simulation.js'
import { mesh, ellipsoid } from './geometry.js'
import { stigma } from './stigma.js'
import { filamentBed, throat } from './filaments.js'
import { seams } from './seams.js'
import { petalMaterial, ribs, veinFolds, wetTrack } from './tissue.js'
import {
  layout,
  waterPetal,
  sections,
  refine,
  fold,
  vertex,
  trace,
  tension,
  shapeBud,
  ROWS,
  COLS,
} from './petals.js'

const color = (v) => new T.Color(v)
const { sin, cos, PI } = Math

// Adjacent whorls exchange light in both directions. Evaluate the cupped
// cross sections on a coarse lattice, retaining colour and optical thickness
// from the same tissue as the full mesh. Geometry is in flower coordinates.
function shelter(petals, rows, cols, attributes) {
  const { position, normal, color, epidermis, tissue } = attributes
  const xyz = position.array,
    normals = normal.array,
    pigment = color.array
  const skin = epidermis.array,
    stress = tissue.array
  // One narrow light map per blade. Bilinear filtering on the GPU
  // reconstructs the smooth return between the sampled cross sections.
  const width = Math.ceil(cols / 4) + 1,
    height = Math.ceil(rows / 3) + 1
  const samples = petals.length * height * width
  const light = new Float32Array(4 * samples)
  const paths = new Float32Array(2 * samples)
  const data = new Uint8Array(8 * samples)
  const exchange = new T.DataTexture(data, width, 2 * height * petals.length)
  exchange.minFilter = exchange.magFilter = T.LinearFilter
  const half = cols / 2
  const pairs = []
  const offsets = Array.from({ length: width }, (_, i) => Math.round((i * cols) / (width - 1)))
  for (const [id, blade] of petals.entries()) {
    for (const [other, neighbour] of petals.entries()) {
      if (Math.abs(neighbour.j - blade.j) !== 1 || cos(blade.a - neighbour.a) < 0.67) continue
      for (let row = 0; row < height; row++) {
        const i = Math.round((row * rows) / (height - 1))
        const j = Math.round((i * blade.len) / neighbour.len)
        if (j > rows + 3) break
        const a = blade.lines[i].k,
          b = neighbour.lines[Math.min(rows, j)].k + half
        const upstream = width * (Math.min(height - 1, Math.round((j * (height - 1)) / rows)) + other * height)
        pairs.push({ a, b, inside: neighbour.j > blade.j, base: 4 * width * (row + id * height), upstream })
      }
    }
  }
  // Sweep inward from the sepals and outward from the flower centre.
  // Each incident path contains only sheets *before* this one, without
  // feeding the receiver's own previous-frame shadow back into the bud.
  const ordered = pairs.filter((p) => !p.inside).concat(pairs.filter((p) => p.inside).reverse())
  const center = V(),
    right = V(),
    left = V(),
    delta = V(),
    face = V()
  function shade() {
    light.fill(0)
    paths.fill(0)
    data.fill(0, light.length)
    for (const { a, b, inside, base, upstream } of ordered) {
      center.fromArray(xyz, 3 * b)
      right.fromArray(xyz, 3 * (b + half)).sub(center)
      left.fromArray(xyz, 3 * (b - half)).sub(center)
      const r2 = right.lengthSq() + 0.00001,
        l2 = left.lengthSq() + 0.00001
      const area = (r2 + l2) * 0.5
      for (let col = 0; col < width; col++) {
        const k = a + offsets[col],
          index = base + 4 * col
        delta.fromArray(xyz, 3 * k).sub(center)
        if (delta.lengthSq() > 21) continue
        const u = clamp(delta.dot(right) / r2),
          v = clamp(delta.dot(left) / l2)
        const offset = u > v ? u : -v
        delta.addScaledVector(u > v ? right : left, -Math.abs(offset))
        const d = delta.lengthSq()
        if (d >= 5.8) continue
        if (inside && d < 4.8) {
          const shadow = light.length + index
          data[shadow] = Math.max(data[shadow], 255 * (1 - d / 4.8) ** 2)
        }
        const site = b + Math.round(half * offset)
        const incidence = Math.abs(face.fromArray(normals, 3 * site).dot(delta))
        const facing = Math.abs(face.fromArray(normals, 3 * k).dot(delta))
        const weight =
          ((1 - d / 5.8) ** 2 * (0.32 + (0.68 * (incidence * facing + 0.025)) / (d + 0.025)) * area) /
          (area + 0.32 * d + 0.009)
        const thickness = (skin[4 * site + 2] * (1 - 0.39 * stress[4 * site])) / (1 + 0.38 * stress[4 * site + 3])
        light[index] += weight * pigment[3 * site]
        light[index + 1] += weight * pigment[3 * site + 1]
        light[index + 2] += weight * pigment[3 * site + 2]
        light[index + 3] += weight * thickness
        const side = inside ? samples : 0
        const sample = 0.5 * (1 + offset) * (width - 1)
        const cell = Math.min(width - 2, Math.floor(sample))
        const from = upstream + side + cell
        const behind = mix(paths[from], paths[from + 1], sample - cell)
        paths[side + index / 4] += weight * (thickness + 0.79 * Math.min(behind, 4))
      }
    }
    // The first half packs colour and thickness at 64 levels per unit.
    // The second holds contact, optical depth from either face and
    // available diffuse light, in that order.
    for (let i = 0; i < light.length; i++) data[i] = Math.min(255, light[i] * 64 + 0.5)
    for (let i = 0; i < samples; i++) {
      const k = light.length + i * 4
      const outer = paths[i],
        inner = paths[i + samples]
      data[k + 1] = Math.min(255, outer * 64 + 0.5)
      data[k + 2] = Math.min(255, inner * 64 + 0.5)
      data[k + 3] = 127.5 * (Math.exp(-0.93 * outer) + Math.exp(-0.93 * inner)) + 0.5
    }
    exchange.needsUpdate = true
  }
  return { shade, exchange }
}

// Longitudinal and transverse differences give a smooth normal without
// accumulating six triangle contributions at every dynamic vertex.
function bladeNormals(lines, cols, xyz, normals) {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const left = line.k,
      right = left + cols
    const previous = (lines[i - 1] ?? line).k - left
    const next = (lines[i + 1] ?? line).k - left
    for (let k = left; k <= right; k++) {
      const a = 3 * (k + previous),
        b = 3 * (k + next)
      const c = 3 * Math.max(left, k - 1),
        d = 3 * Math.min(right, k + 1)
      const ax = xyz[b] - xyz[a],
        ay = xyz[b + 1] - xyz[a + 1],
        az = xyz[b + 2] - xyz[a + 2]
      const sx = xyz[d] - xyz[c],
        sy = xyz[d + 1] - xyz[c + 1],
        sz = xyz[d + 2] - xyz[c + 2]
      const x = ay * sz - az * sy,
        y = az * sx - ax * sz,
        z = ax * sy - ay * sx
      const inv = 1 / (Math.sqrt(x * x + y * y + z * z) || 1)
      normals[3 * k] = x * inv
      normals[3 * k + 1] = y * inv
      normals[3 * k + 2] = z * inv
    }
  }
}

function corolla(parent, silk, rng, second, dew) {
  const petals = layout(rng)
  const vascular = ribs(petals)
  const crease = veinFolds(vascular)
  const rows = second ? 32 : ROWS,
    cols = second ? 14 : COLS
  // The original rows remain addressable by drops, metering and light
  // exchange. Append just the extra rings required by curved silhouettes.
  let count = petals.length * (rows + 1) * (cols + 1)
  for (const [id, petal] of petals.entries()) {
    petal.lines = sections(petal, rows)
    for (const [i, line] of petal.lines.entries()) line.k = (id * (rows + 1) + i) * (cols + 1)
    petal.skin = refine(petal, petal.lines)
    for (const line of petal.skin)
      if (line.k === undefined) {
        line.k = count
        count += cols + 1
      }
  }
  const geometry = new T.BufferGeometry()
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const colors = new Float32Array(count * 3)
  const indices = []
  const tissue = new Float32Array(count * 4)
  const epidermis = new Float32Array(count * 4)
  const striae = new Float32Array(count),
    pleats = new Float32Array(count),
    transverse = new Float32Array(count)
  for (const [id, petal] of petals.entries()) {
    const { j, phase, tint } = petal
    const sepal = j === 0
    const density = (sepal ? 1.01 + 0.68 * petal.ridge : 1.04) + 0.14 * cos(phase * 2 + petal.a)
    const warmth = sin(phase * 3 + petal.a)
    const base = color(sepal ? 0x657739 : 0xbca369)
    const middle = color(sepal ? 0xe88369 : j === 1 ? 0xf2ede4 : 0xfff8e4)
    const tip = color(sepal ? 0xf5b58e : 0xfdfcff)
    if (sepal) {
      middle.lerp(color(0x882333), tint).lerp(color(0x8a9843), 0.8 * petal.blush ** 4)
      tip.lerp(color(0xb83f43), petal.blush * 0.71)
    }
    for (const [i, line] of petal.skin.entries()) {
      const { v, s } = line
      for (let c = 0; c <= cols; c++) {
        const k = line.k + c
        const u = c / cols,
          x = u * 2 - 1,
          edge = Math.abs(x)
        const { across, height, pleat, keel } = fold(petal, line, x)
        const ridge = sepal ? 0 : line.half * crease(id, u, v)
        transverse[k] = across
        striae[k] = height + 0.026 * ridge
        pleats[k] = pleat + 0.062 * ridge
        const lip = edge ** 3 + (1 - edge ** 3) * smooth(0.81, 1, v)
        const patch =
          0.42 * sin(5 * x + 13 * v + phase) +
          0.34 * sin(11 * x - 25 * v + petal.a) +
          0.24 * cos(18 * x + 36 * v + phase * 3)
        const dry = smooth(0.58, 1, lip) * smooth(-0.41, 0.67, patch + 0.26 * warmth)
        // Coordinates and moisture stay on the same piece of skin as it unfolds.
        epidermis[4 * k] = id
        epidermis[4 * k + 1] = clamp(0.74 + 0.12 * warmth + 0.21 * patch - 0.83 * dry + 0.062 * ridge)
        epidermis[4 * k + 2] = density * (1 + 0.16 * patch + 0.074 * sin(phase + x * 15 + v * 7))
        epidermis[4 * k + 3] = u
        tissue[4 * k] = lip
        tissue[4 * k + 2] = phase
        uv[k * 2] = 0.5 + 0.475 * x * (0.55 + 0.45 * s) + 0.017 * sin(phase)
        uv[k * 2 + 1] = v
        const col = base
          .clone()
          .lerp(middle, smooth(0, 0.41, v))
          .lerp(tip, smooth(0.37, 0.95, v))
        if (sepal) {
          const rib = keel * (1 - 0.81 * v)
          epidermis[4 * k + 2] *= 0.84 + 0.55 * rib + 0.21 * (1 - edge)
          col.lerp(base, smooth(0.52, 0.04, v + 0.07 * patch) * 0.57)
          col.lerp(color(0xb4b95d), 0.27 * rib + 0.095 * smooth(0.1, 0.85, patch))
          col.lerp(color(0xffd9af), edge ** 3 * 0.24)
        } else {
          const thin = x > 0 ? line.rightLip : line.leftLip
          epidermis[4 * k + 2] *= 1 - edge ** 5 * thin.curl * 0.4
          col.lerp(color(0xfff9f3), edge ** 4 * 0.55)
        }
        col.multiplyScalar(mix(0.38, 1.16, smooth(0.01, 0.52, v)) * (1 - 0.055 * cos(5 * x + phase) * s))
        col.r *= 1 + 0.025 * warmth
        col.b *= 1 - 0.055 * warmth
        col.toArray(colors, k * 3)
        if (c < cols && v < 1) {
          const next = petal.skin[i + 1].k + c
          indices.push(k, next, k + 1, next, next + 1, k + 1)
        }
      }
    }
  }
  geometry.setAttribute('tissue', new T.BufferAttribute(tissue, 4).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('epidermis', new T.BufferAttribute(epidermis, 4))
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('normal', new T.BufferAttribute(normals, 3).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.boundingSphere = new T.Sphere(V(0, 0, 1), 16.4)
  const { shade, exchange } = shelter(petals, rows, cols, geometry.attributes)
  const wall = throat(petals, cols, positions)
  const settle = seams(petals, cols, positions, tissue)
  const groove = waterPetal(petals)
  const trail = wetTrack(second ? -1 : groove)
  const material = petalMaterial(silk, dew, petals, exchange, trail, vascular)
  const model = mesh(parent, geometry, material)
  let lastCanopy, lastRevision
  const point = V()
  function grow(f) {
    const { canopy, age } = f
    if (f.water) trail.update(f.water.track, age)
    if (canopy === lastCanopy && lastRevision === canopy.revision) return false
    lastCanopy = canopy
    lastRevision = canopy.revision
    for (let i = 0; i < petals.length; i++) {
      const p = petals[i],
        { flex, pressure } = canopy.petals[i]
      trace(canopy.petals[i], age, flex, p.lines, (_, l, row) => {
        const pressed = l.s * pressure
        for (let k = l.k; k <= l.k + cols; k++) {
          const taut = tension(row, transverse[k])
          vertex(row, transverse[k], striae[k], point, pleats[k], taut).toArray(positions, k * 3)
          tissue[4 * k + 1] = pressed
          tissue[4 * k + 3] = taut
        }
      })
    }
    settle(age)
    if (age < 27)
      for (let k = 0; k < positions.length; k += 3)
        shapeBud(point.fromArray(positions, k), age).toArray(positions, k)
    for (const p of petals) bladeNormals(p.skin, cols, positions, normals)
    wall.measure(f.core)
    shade()
    geometry.attributes.tissue.needsUpdate = true
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.normal.needsUpdate = true
    return true
  }
  function at(petal, u, v, radius, normal) {
    const line = petals[petal].lines[Math.round(rows * v)]
    const k = line.k + Math.round(cols * u)
    normal.fromBufferAttribute(geometry.attributes.normal, k)
    if (!petals[petal].j) normal.negate()
    return V()
      .fromArray(positions, k * 3)
      .addScaledVector(normal, radius * 0.49)
  }
  // Meter actual folded margins. Soft weighting favours the parts facing
  // the observer near the bud axis, without jumping between adjacent tips.
  const sites = []
  const reflectors = []
  for (const blade of petals) {
    if (blade.j) {
      // Four strips of the moving blade, measured between the two rims.
      const row = (t) => blade.lines[Math.round(rows * (0.2 + 0.2 * t))].k + cols / 2
      for (let j = 0; j < 4; j++) {
        reflectors.push({ center: row(j + 0.5), base: row(j), tip: row(j + 1), half: cols / 2 })
      }
    }
    for (const v of [0.58, 0.76, 0.91, 0.978]) {
      const row = blade.lines[Math.round(rows * v)].k
      for (const u of [0.095, 0.5, 0.905])
        sites.push({ index: row + Math.round(cols * u), layer: blade.j, tip: v === 0.91 && u === 0.5 })
    }
  }
  function meter(direction, age) {
    let sum = 0,
      weight = 0,
      aperture = 0,
      count = 0
    const sepals = 1 - smooth(12, 24, age)
    for (const site of sites) {
      if (!site.layer && !sepals) continue
      point.fromArray(positions, site.index * 3)
      if (site.layer === 3 && site.tip) {
        aperture += Math.hypot(point.x, point.y)
        count++
      }
      const depth = point.dot(direction)
      point.z -= 5.6
      const offset = point.dot(direction)
      const lateral = point.lengthSq() - offset * offset
      const w = Math.exp(0.86 * offset - 0.21 * lateral) * (site.layer ? 1 : sepals)
      sum += depth * w
      weight += w
    }
    return { depth: sum / weight, reveal: smooth(1.97, 4.1, aperture / count) }
  }
  return { grow, at, model, exchange, meter, groove, wall, reflectors }
}

function stamens(core, rng, second, pollen, silk, dew) {
  const ivory = new T.MeshStandardMaterial({ color: 0xffdf8d, roughness: 0.55, emissive: 0x45230a })
  const bed = filamentBed(core, rng, second, pollen, ivory)
  const { hairs, press, film } = stigma(core, rng, second, silk, dew)
  ellipsoid(core, ivory, V(0, 0, -0.04), V(1, 1, 0.35))
  const throat = new T.MeshStandardMaterial({ color: 0xe4ab4c, roughness: 0.33, emissive: 0x492506 })
  const nectary = mesh(core, new T.TorusGeometry(0.62, 0.23, 13, 32), throat)
  nectary.position.set(0, -0.045, 0.21)
  const honey = new T.MeshStandardMaterial({
    color: 0xffc142,
    roughness: 0.13,
    metalness: 0.15,
    emissive: 0x522e07,
  })
  honey.onBeforeCompile = dew.wet
  const bead = ellipsoid(core, honey, NECTAR, V(0.22, 0.22, 0.22))
  return { ...bed, hairs, press, bead, film }
}

export function createFlower(scene, maps, second, seed, dew) {
  const rng = random(seed + (second ? 500 : 0))
  const group = new T.Group()
  const core = new T.Group()
  group.add(core)
  scene.add(group)
  group.userData.subject = second ? 'second' : 'first'
  core.userData.subject = second ? 'secondCore' : 'core'
  const petals = corolla(group, maps.silk, rng, second, dew)
  const { tips, holds, dust, hairs, press, bead, film, unfurl, powder } = stamens(
    core,
    rng,
    second,
    maps.pollen,
    maps.silk,
    dew
  )
  const drops = []
  for (let i = 0; i < 13; i++) {
    const v = 0.28 + 0.51 * rng()
    drops.push({ id: dew.reserve(), petal: i, u: 0.39 + 0.21 * rng(), v, r: 0.09 + 0.062 * rng() })
    drops.push({ id: dew.reserve(), petal: i, u: 0.62, v: v + 0.057, r: 0.042 + 0.027 * rng() })
  }
  for (let i = 0; i < (second ? 34 : 102); i++) {
    const r = 0.028 + 0.145 * rng() ** 3
    const petal = 13 + Math.floor(27 * rng()),
      u = 0.04 + 0.92 * rng(),
      v = 0.42 + 0.51 * rng()
    // Keep the rolling pair's strip clear of decorative, pinned droplets.
    if (!second && petal === petals.groove && Math.abs(u - 0.5) * 2.7 * sin(PI * v) ** 0.74 < r + 0.33) continue
    if (drops.some((d) => d.petal === petal && Math.hypot(2.5 * (d.u - u), 9 * (d.v - v)) < r + d.r + 0.12))
      continue
    drops.push({ id: dew.reserve(), r, petal, u, v })
  }
  const normal = V()
  function update(f) {
    group.position.copy(f.pos)
    group.quaternion.copy(f.q)
    group.scale.setScalar(f.scale)
    core.scale.setScalar(f.core)
    bead.scale.set(f.bead * 1.26, f.bead * 1.21, f.bead)
    const changed = petals.grow(f)
    unfurl(f, petals.wall, changed)
    press(f)
    for (const drop of drops) {
      if (changed) {
        drop.local = petals.at(drop.petal, drop.u, drop.v, drop.r, normal)
        drop.axis = normal.clone()
      }
      dew.put(
        drop.id,
        drop.local.clone().multiplyScalar(f.scale).applyQuaternion(f.q).add(f.pos),
        drop.r * f.scale,
        normal.copy(drop.axis).applyQuaternion(f.q)
      )
    }
  }
  function detail(camera) {
    const distance = camera.position.distanceTo(group.position) / group.scale.x
    dust.visible = distance < 27
    hairs.visible = distance < 18
    if (film) film.visible = hairs.visible
    if (powder)
      powder.visible = camera.position.distanceTo(core.localToWorld(normal.copy(ANTHER))) < 6 * camera.zoom
  }
  return { group, core, tips, holds, update, detail, petals }
}
