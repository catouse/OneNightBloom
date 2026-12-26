import * as T from 'three'
import { NECTAR, V, smooth, mix, random, clamp } from './simulation.js'
import { mesh, ellipsoid } from './geometry.js'
import { stigma } from './stigma.js'
import { filamentBed } from './filaments.js'
import { petalMaterial } from './tissue.js'
import { layout, waterPetal, sections, fold, vertex, trace, tension, ROWS, COLS } from './petals.js'

const color = (v) => new T.Color(v)
const { sin, cos, PI } = Math

// Estimate the sky hidden by the next whorl. Two line segments per cross
// section follow the cupped blade, including the margin that overlaps a seam.
function shelter(petals, rows, cols, xyz, tissue) {
  const pairs = []
  for (const outer of petals) {
    for (const inner of petals) {
      if (inner.j !== outer.j + 1 || cos(outer.a - inner.a) < 0.67) continue
      for (let i = 0; i <= rows; i += 2) {
        const j = Math.round((i * outer.len) / inner.len)
        if (j > rows + 3) break
        const a = outer.lines[i].k,
          b = inner.lines[Math.min(rows, j)].k
        pairs.push([a, b], [a, b + cols / 2])
      }
    }
  }
  const start = V(),
    across = V(),
    delta = V()
  return () => {
    for (const [a, b] of pairs) {
      start.fromArray(xyz, 3 * b)
      across.fromArray(xyz, 3 * (b + cols / 2)).sub(start)
      const inverse = 1 / Math.max(0.00001, across.lengthSq())
      for (let k = a; k <= a + cols; k += 2) {
        delta.fromArray(xyz, 3 * k).sub(start)
        if (delta.lengthSq() > 18) continue
        delta.addScaledVector(across, -clamp(delta.dot(across) * inverse))
        const d = delta.lengthSq()
        if (d < 4.8) tissue[4 * k + 1] = Math.max(tissue[4 * k + 1], (1 - d / 4.8) ** 2)
      }
    }
    // The penumbra is broader than two samples. Interpolate inside the
    // fixed lattice and leave the original grid intact for veins and folds.
    const pitch = 4 * (cols + 1)
    for (const p of petals) {
      if (p.j === 3) continue
      for (let i = 0; i <= rows; i += 2) {
        const start = 4 * p.lines[i].k + 1
        for (let k = start + 4; k < start + pitch; k += 8) tissue[k] = 0.5 * (tissue[k - 4] + tissue[k + 4])
        if (!i) continue
        for (let k = start; k < start + pitch; k += 4)
          tissue[k - pitch] = 0.5 * (tissue[k] + tissue[k - 2 * pitch])
      }
    }
  }
}

// Longitudinal and transverse differences give a smooth normal without
// accumulating six triangle contributions at every dynamic vertex.
function bladeNormals(lines, cols, xyz, normals) {
  const along = V(),
    side = V(),
    point = V()
  for (const line of lines) {
    const left = line.k,
      right = left + cols
    const previous = line.v === 0 ? 0 : cols + 1
    const next = line.v === 1 ? 0 : cols + 1
    for (let k = left; k <= right; k++) {
      along.fromArray(xyz, 3 * (k + next)).sub(point.fromArray(xyz, 3 * (k - previous)))
      side.fromArray(xyz, 3 * Math.min(right, k + 1)).sub(point.fromArray(xyz, 3 * Math.max(left, k - 1)))
      along
        .cross(side)
        .normalize()
        .toArray(normals, 3 * k)
    }
  }
}

function corolla(parent, silk, rng, second, dew) {
  const petals = layout(rng)
  const rows = second ? 32 : ROWS,
    cols = second ? 14 : COLS
  const count = petals.length * (rows + 1) * (cols + 1)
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
  let k = 0
  for (const [id, petal] of petals.entries()) {
    const { j, phase, tint } = petal
    petal.lines = sections(petal, rows)
    const sepal = j === 0
    const density = (sepal ? 1.56 : 1.04) + 0.14 * cos(phase * 2 + petal.a)
    const warmth = sin(phase * 3 + petal.a)
    const base = color(sepal ? 0x746236 : 0xbca369)
    const middle = color(sepal ? 0xde744b : j === 1 ? 0xf2ede4 : 0xfff8e4)
    const tip = color(sepal ? 0xf5b191 : 0xfdfcff)
    if (sepal) middle.lerp(color(0x99302f), tint)
    for (const line of petal.lines) {
      const { v, s } = line
      line.k = k
      for (let c = 0; c <= cols; c++, k++) {
        const u = c / cols,
          x = u * 2 - 1,
          edge = Math.abs(x)
        const { across, height, pleat } = fold(petal, line, x)
        transverse[k] = across
        striae[k] = height
        pleats[k] = pleat
        const lip = edge ** 3 + (1 - edge ** 3) * smooth(0.81, 1, v)
        const patch =
          0.42 * sin(5 * x + 13 * v + phase) +
          0.34 * sin(11 * x - 25 * v + petal.a) +
          0.24 * cos(18 * x + 36 * v + phase * 3)
        const dry = smooth(0.58, 1, lip) * smooth(-0.41, 0.67, patch + 0.26 * warmth)
        // Coordinates and moisture stay on the same piece of skin as it unfolds.
        epidermis[4 * k] = id
        epidermis[4 * k + 1] = clamp(0.74 + 0.12 * warmth + 0.21 * patch - 0.83 * dry)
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
        if (sepal) col.lerp(color(0xffd9af), edge ** 3 * 0.46)
        else col.lerp(color(0xfff9f3), edge ** 4 * 0.55)
        col.multiplyScalar(mix(0.38, 1.16, smooth(0.01, 0.52, v)) * (1 - 0.055 * cos(5 * x + phase) * s))
        col.r *= 1 + 0.025 * warmth
        col.b *= 1 - 0.055 * warmth
        col.toArray(colors, k * 3)
        if (c < cols && v < 1) {
          const next = k + cols + 1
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
  const material = petalMaterial(silk, dew, petals)
  const model = mesh(parent, geometry, material)
  const shade = shelter(petals, rows, cols, positions, tissue)
  let lastCanopy, lastRevision
  const point = V()
  function grow(f) {
    const { canopy, age } = f
    if (canopy === lastCanopy && lastRevision === canopy.revision) return false
    lastCanopy = canopy
    lastRevision = canopy.revision
    for (let i = 0; i < petals.length; i++) {
      const p = petals[i],
        { flex, pressure } = canopy.petals[i]
      trace(canopy.petals[i], age, flex, p.lines, (_, l, row) => {
        const pressed = l.s * pressure
        for (let k = l.k; k <= l.k + cols; k++) {
          vertex(row, transverse[k], striae[k], point, pleats[k]).toArray(positions, k * 3)
          tissue[4 * k + 1] = pressed
          tissue[4 * k + 3] = tension(row, transverse[k])
        }
      })
      bladeNormals(p.lines, cols, positions, normals)
    }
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
  return { grow, at, model, groove: waterPetal(petals) }
}

const ivory = new T.MeshStandardMaterial({ color: 0xffdf8d, roughness: 0.55, emissive: 0x45230a })

function stamens(core, rng, second, pollen, silk, dew) {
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
  const { tips, holds, dust, hairs, press, bead, film, unfurl } = stamens(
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
    unfurl(f)
    press(f)
    const changed = petals.grow(f)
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
  }
  return { group, core, tips, holds, update, detail, petals }
}
