import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, Raycaster, Scene, Texture } from 'three'
import { FPS, Night, V, inFlower, onMoth, sample, tick } from '../src/simulation.js'
import { ROWS, COLS, sections, refine, trace, fold, vertex, neckLift, neckLean } from '../src/petals.js'
import { createFlower } from '../src/flower.js'
import { bladePose, leafPhase, receiver } from '../src/blade.js'
import { dewPass } from '../src/droplets.js'
import { courtyard } from '../src/courtyard.js'
import { framing } from '../src/camera.js'
import { cuticle, ribs, veinFolds, wetTrack } from '../src/tissue.js'

test('a growth front pauses in the shoulder and catches up while the tip is still unfolding', () => {
  const petals = new Night().world.blooms[0].petals
  const blade = petals.filter((p) => p.j === 2).sort((a, b) => b.flare - a.flare)[0]
  const lines = sections(blade)
  const shoulder = lines[Math.round(ROWS * blade.foldAt)]
  const tip = lines.at(-1)
  const angle = (line, t) => {
    let result
    trace(blade, t, 0, lines, (_, l, row) => {
      if (l === line) result = Math.atan2(row.sd, row.cd)
    })
    return result
  }
  const speed = (l, t) => (angle(l, t + 0.1) - angle(l, t - 0.1)) / 0.2
  const t = shoulder.pause - 2
  assert.ok(speed(shoulder, t) > 0 && speed(shoulder, t) < speed(shoulder, t - 3) * 0.25)
  assert.ok(speed(tip, t) > speed(shoulder, t) * 3)
  assert.ok(speed(shoulder, t + 5) > speed(shoulder, t - 3))
  for (let i = -6; i < 8; i += 0.1) assert.ok(speed(shoulder, t + i) > 0)
})

test('neighbouring tips lean together and the hanging blades fold below the upper ones', () => {
  const n = new Night()
  const bloom = (t) => n.seek(t * FPS).blooms[0]
  const lean = neckLean(bloom(24), 24)
  assert.ok(Math.abs(lean) > 0.003)
  assert.equal(neckLean(bloom(70), 70), 0)
  const blades = bloom(70).petals.filter((p) => p.j === 1)
  const tip = (p) => {
    const point = V()
    trace(p, 70, p.flex, sections(p), (_, line, row) => {
      if (line.v === 1) vertex(row, 0, 0, point)
    })
    return point
  }
  const turns = blades.map((p) => {
    const v = tip(p)
    const straight = tip({ ...p, sweep: 0 })
    const deflection = v.z - tip({ ...p, radial: 0 }).z
    if (p.radial > 0.6) assert.ok(deflection < -0.5)
    if (p.radial < -0.6) assert.ok(deflection > 0.5)
    return straight.cross(v).z / (v.x ** 2 + v.y ** 2)
  })
  for (const sign of [-1, 1])
    assert.ok(turns.some((v, i) => sign * v > 0.08 && sign * turns[i + 1] > 0.08))
  assert.equal(neckLean(bloom(24), 24), lean)
  assert.deepEqual(bloom(70).petals.filter((p) => p.j === 1).map(tip), blades.map(tip))
})

test('a fork in the vascular map raises both ridges, preserving the water channel and the next blade', () => {
  const map = ribs(new Night().world.blooms[0].petals.slice(13, 15))
  const { data, width, height } = map.image
  data.fill(0)
  const fold = veinFolds(map)
  const at = (x, y) => fold(0, x / (width - 1), y / (height - 1))
  for (let y = 0; y < height; y++) {
    const branch = 28 + Math.round(0.25 * Math.max(0, y - 142))
    for (const x of [28, branch, 80]) data[y * width + x] = 255
  }
  assert.ok(at(28, 142) > 0.4 && at(28, 230) > 0.4)
  assert.ok(at(50, 230) > 0.4 && at(40, 230) < 0)
  assert.equal(at(50, 142), 0)
  for (const u of [0.45, 0.5, 0.55]) assert.ok(fold(0, u, 0.65) === 0)
  assert.equal(fold(1, 0.18, 0.65), 0)
})

test('a gathered edge relaxes behind the release front but retains the imprint of the seam', () => {
  const night = new Night()
  const at = (t) => night.seek(t * FPS).blooms[0].petals[16]
  const blade = at(39)
  const freed = { ...blade.margin[1] }
  assert.ok(freed.slipped && freed.crimp > 0.03 && Math.abs(freed.compression) < 0.002)
  const rows = sections(blade)
  const sampleRim = (p, x) => {
    const point = V()
    trace(p, 39, p.flex, rows, (i, l, row) => {
      if (i !== 26) return
      const { across, height, pleat } = fold(p, l, x)
      vertex(row, across, height, point, pleat)
    })
    return point
  }
  const flat = { ...blade, margin: blade.margin.map((m) => ({ ...m, crimp: 0 })) }
  const side = blade.flank * 0.74
  assert.ok(sampleRim(blade, side).distanceTo(sampleRim(flat, side)) > 0.0005)
  assert.deepEqual(sampleRim(blade, -side), sampleRim(flat, -side))
  const later = at(44).margin[1]
  assert.ok(later.crimp < freed.crimp * 0.12 && later.crimp > 0)
  assert.equal(at(70).margin[1].crimp, 0)
  assert.equal(at(70).margin[1].crease, freed.crease)
  assert.deepEqual(at(39).margin[1], freed)
})

test('each blade carries its own vessels and moisture as slack is taken up and restored on rewind', () => {
  const n = new Night()
  const petals = n.world.blooms[0].petals.slice(13, 17)
  const map = ribs(petals)
  const { data, width, height } = map.image
  const area = width * height
  assert.equal(data.length, petals.length * area)
  for (let i = 0; i < petals.length; i++) {
    const layer = data.subarray(i * area, (i + 1) * area)
    assert.deepEqual(layer, ribs([petals[i]]).image.data)
    assert.ok(layer.some((v) => v > 180))
    if (i) assert.notDeepEqual(layer, data.subarray(0, area))
  }
  const texture = new Texture()
  const flower = createFlower(new Scene(), { silk: texture, pollen: texture }, false, n.seed, {
    reserve() {},
    put() {},
  })
  const { tissue, epidermis } = flower.petals.model.geometry.attributes
  const k = (14 * (ROWS + 1) + 26) * (COLS + 1)
  const skin = epidermis.array.slice(k * 4, (k + COLS + 1) * 4)
  assert.equal(epidermis.getX(k), 14)
  assert.notEqual(epidermis.getY(k), epidermis.getY(k + 4))
  function stretch(t) {
    const p = sample(n.seek(t * FPS))
    flower.update(p.flowers[0])
    assert.deepEqual(epidermis.array.subarray(k * 4, (k + COLS + 1) * 4), skin)
    return tissue.getW(k + 2)
  }
  const bud = stretch(6),
    opening = stretch(32)
  assert.ok(opening > bud && stretch(64) > opening)
  assert.equal(stretch(32), opening)
})

test('each cuticle keeps distinct wet patches and dry margins in blade coordinates', () => {
  const blades = new Night().world.blooms[0].petals.slice(15, 19)
  const { data, width, height } = cuticle(blades).image
  const area = width * height
  for (const [index, blade] of blades.entries()) {
    const layer = data.subarray(index * area, (index + 1) * area)
    assert.deepEqual(layer, cuticle([blade]).image.data)
    if (index) assert.notDeepEqual(layer, data.subarray(0, area))
    assert.ok(layer.some((v) => v >= 220))
    assert.ok(layer.some((v, k) => v < 90 && Math.abs((k % width) / width - 0.5) > 0.36))
    assert.ok(layer.subarray(0, width).every((v) => v === 128))
  }
})

test('the stationary opening shot meters the front folds before settling on the anthers', () => {
  const night = new Night()
  const silk = new Texture()
  const flower = createFlower(new Scene(), { silk, pollen: silk }, false, night.seed, { reserve() {}, put() {} })
  function frame(t) {
    const w = night.seek(Math.round(t * FPS))
    const p = sample(w)
    flower.update(p.flowers[0])
    flower.group.updateMatrixWorld()
    const shot = framing('first', p, w, 16 / 9, null, null, 0, [flower])
    const eye = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
    if (t <= 38) {
      const ray = new Raycaster(shot.center.clone().addScaledVector(eye, shot.distance), eye.negate())
      const [front] = ray.intersectObject(flower.petals.model)
      assert.ok(Math.abs(front.distance - shot.distance - shot.focusOffset) < 1.25)
    } else if (t >= 45) {
      const offset = shot.center.clone().sub(p.flowers[0].anther).dot(eye)
      assert.ok(Math.abs(shot.focusOffset - offset) < 0.35)
    }
    return shot
  }
  const start = frame(28)
  const fold = frame(33)
  let previous = frame(38)
  for (let t = 38.5; t <= 45; t += 0.5) {
    const next = frame(t)
    assert.deepEqual(next.center, start.center)
    assert.ok(Math.abs(next.focusOffset - previous.focusOffset) < 0.55)
    previous = next
  }
  assert.ok(frame(58).distance - start.distance <= 6.61)
  assert.deepEqual(frame(33), fold)
})

test('neighbouring whorls exchange coloured light as they open and restore it on rewind', () => {
  const n = new Night(),
    silk = new Texture()
  const flower = createFlower(new Scene(), { silk, pollen: silk }, false, n.seed, { reserve() {}, put() {} })
  const { data, width, height } = flower.petals.exchange.image
  const lines = height / (2 * n.world.blooms[0].petals.length)
  const read = (t) => {
    flower.update(sample(n.seek(t * FPS)).flowers[0])
    const totals = [0, 0, 0, 0]
    for (let k = 0; k < (width * height) / 2; k++) {
      if (Math.floor(k / width) % lines < lines * 0.35) continue
      const layer = [13, 24, 33, 41].findIndex((last) => k < last * lines * width)
      totals[layer] += data[4 * k + 3]
    }
    return totals
  }
  const bud = read(14)
  const a = data.slice()
  assert.ok(a.subarray(0, a.length / 2).some((v, i) => i % 4 === 0 && v > a[i + 2] + 6))
  assert.ok(a.subarray(a.length / 2).some((v) => v > 140))
  read(50).forEach((opticalDepth, i) => assert.ok(opticalDepth > 0 && opticalDepth < bud[i]))
  assert.deepEqual(read(14), bud)
  assert.deepEqual(data, a)
})

test('optical depth accumulates through successive sheets from each open face', () => {
  const night = new Night(),
    silk = new Texture()
  const f = createFlower(new Scene(), { silk, pollen: silk }, false, night.seed, { reserve() {}, put() {} })
  const { data } = f.petals.exchange.image
  const samples = data.length / 8
  function exposure(t) {
    f.update(sample(night.seek(t * FPS)).flowers[0])
    let multiple = 0,
      light = 0
    for (let i = 0; i < samples; i++) {
      const j = (samples + i) * 4
      const outside = data[j + 1],
        inside = data[j + 2]
      const blade = Math.floor((i * 41) / samples)
      if (blade < 13) assert.equal(outside, 0)
      if (blade >= 33) assert.equal(inside, 0)
      if (outside + inside > data[4 * i + 3] + 15) multiple++
      light += data[j + 3]
    }
    return { multiple, light }
  }
  const bud = exposure(14),
    bloom = exposure(50)
  assert.ok(bud.multiple > bloom.multiple && bud.light < bloom.light)
  assert.deepEqual(exposure(14), bud)
})

test('the bud releases adjacent petals and the blades recover after a gust', () => {
  const calm = new Night(),
    windy = new Night()
  const b = windy.seek(7 * FPS).blooms[0]
  const closed = b.pairs.filter((pair) => pair.contact)
  assert.ok(closed.length > 20 && b.petals.some((p) => p.pressure > 0.1))
  windy.seek(32 * FPS)
  assert.ok(closed.some((pair) => !pair.contact))
  assert.ok(b.pairs.filter((pair) => pair.contact).length < closed.length / 2)
  windy.seek(52 * FPS)
  const before = b.petals.map((p) => p.flex)
  windy.act('wind')
  assert.deepEqual(
    b.petals.map((p) => p.flex),
    before
  )
  const distance = (t) => {
    const other = calm.seek(FPS * t).blooms[0]
    windy.seek(FPS * t)
    return Math.max(...b.petals.map((p, i) => Math.abs(p.flex - other.petals[i].flex)))
  }
  assert.ok(distance(52.5) > 0.09)
  assert.ok(distance(57.6) > 0.0001)
  assert.ok(distance(61) < 0.00002)
})

test('the rolling contact stays on the rendered petal, preserving volume through the merge and the fall', () => {
  const n = new Night()
  const texture = new Texture()
  const flower = createFlower(new Scene(), { silk: texture, pollen: texture }, false, n.seed, {
    reserve() {},
    put() {},
  })
  const w = n.seek(31 * FPS),
    water = w.water,
    [a, b] = water.drops
  const volume = () => a.r ** 3 + b.r ** 3
  const initial = volume()
  const last = a.pos.clone()
  let previousV = a.v,
    previousY = Infinity,
    sampled = 0,
    down = false,
    up = false
  for (; w.step < 50 * FPS; tick(w)) {
    const p = sample(w)
    assert.ok(Math.abs(volume() - initial) < 1e-12)
    assert.ok(a.v >= previousV && a.v <= 1 && a.stretch > 0)
    assert.ok(a.pos.distanceTo(last) < 0.28)
    last.copy(a.pos)
    previousV = a.v
    const shot = framing('drop', p, w, 0.46)
    assert.ok(shot.center.distanceTo(a.pos) < shot.distance * 0.25)
    if (a.place === 'petal' && w.step % 11 === 0) {
      const f = p.flowers[0]
      flower.update(f, p.env)
      const vertices = flower.petals.model.geometry.attributes.position
      const v = a.v * ROWS,
        j = Math.floor(v)
      const index = (a.petal * (ROWS + 1) + j) * (COLS + 1) + COLS / 2
      const onMesh = V()
        .fromBufferAttribute(vertices, index)
        .lerp(V().fromBufferAttribute(vertices, index + COLS + 1), v - j)
        .applyQuaternion(f.q)
        .add(f.pos)
      assert.ok(Math.abs(a.pos.distanceTo(onMesh) - a.r * 0.49) < 1e-5)
      sampled++
    }
    if (a.place === 'air') {
      assert.ok(a.pos.y < previousY)
      previousY = a.pos.y
    }
    if (a.place === 'leaf') {
      const q = bladePose(p.t, p.env, leafPhase, water.bend)
      const anchored = a.anchor.local.clone().applyQuaternion(q).add(receiver[0])
      assert.ok(anchored.distanceTo(a.pos) < 1e-8)
      down ||= water.bend < -0.004
      up ||= down && water.bend > 0.001
    }
  }
  assert.ok(sampled > 40)
  assert.equal(b.place, 'merged')
  assert.ok(water.merged > 0 && water.merged < water.released && water.released < water.impact)
  assert.ok(down && up && Math.abs(water.bend) < 0.00001)
  assert.equal(a.place, 'leaf')
})

test('moving the gust changes water contact times and landing point, and replay preserves them', () => {
  const calm = new Night().seek(51 * FPS).water
  const n = new Night()
  n.seek(34 * FPS)
  n.act('wind')
  const water = n.seek(51 * FPS).water
  assert.ok(water.merged < calm.merged && water.released < calm.released && water.impact < calm.impact)
  assert.ok(water.drops[0].pos.distanceTo(calm.drops[0].pos) > 0.2)
  n.seek(22 * FPS)
  assert.deepEqual(n.seek(51 * FPS).water, water)
  n.seek(29 * FPS)
  n.act('light', 0.6)
  assert.deepEqual(n.seek(51 * FPS).water, calm)
})

test('the wet film follows the travelled strip, dries in place and rewinds with the same gust', () => {
  const n = new Night()
  const id = n.world.water.drops[0].petal
  const film = wetTrack(id)
  function draw(t) {
    const flower = sample(n.seek(t * FPS)).flowers[0]
    film.update(flower.water.track, flower.age)
    return film.map.image.data.slice()
  }
  const at = (v) => Math.round(v * (film.map.image.width - 1))
  assert.ok(!draw(35).some(Boolean))
  assert.equal(film.active.value, -1)
  const moving = draw(40)
  assert.equal(film.active.value, id)
  assert.ok(moving[at(0.47)] > 0 && moving[at(0.47)] < moving[at(0.6)])
  assert.equal(moving[at(0.68)], 0)
  assert.ok(draw(41).subarray(at(0.48), at(0.68)).every(Boolean))
  const airborne = draw(44.4)
  assert.equal(airborne[at(0.47)], 0)
  assert.ok(airborne[at(0.95)] > 0)
  assert.ok(!draw(50).some(Boolean))
  assert.equal(film.active.value, -1)
  assert.deepEqual(draw(40), moving)
  n.seek(34 * FPS)
  n.act('wind')
  const early = draw(40)
  assert.ok(early[at(0.68)] > moving[at(0.68)])
  assert.ok(early[at(0.47)] < moving[at(0.47)])
  draw(29)
  assert.deepEqual(draw(40), early)
  draw(29)
  n.act('light', 0.32)
  assert.deepEqual(draw(40), moving)
})

test('a jammed margin stores curvature, springs past rest and settles as the neck dips', () => {
  const night = new Night()
  const canopy = night.world.blooms[0]
  const blades = canopy.petals.map((p) => ({ p, lines: sections(p), load: 0, recoil: false }))
  let tilt = neckLift(canopy, 0)
  assert.ok(tilt > 0.06)
  for (let i = 1; i <= 69 * FPS; i++) {
    night.seek(i)
    const next = neckLift(canopy, i / FPS)
    assert.ok(next <= tilt)
    tilt = next
    for (const b of blades) {
      if (!b.p.slipped) b.load = Math.max(b.load, b.p.held)
      if (b.load > 0.025 && b.p.slipped && b.p.held < -0.002) b.recoil = true
    }
  }
  assert.equal(tilt, 0)
  assert.ok(blades.filter((b) => b.recoil).length >= 12)
  assert.ok(blades.every((b) => Math.abs(b.p.held) < 1e-4))
  const b = blades.find((b) => b.recoil && Math.abs(b.p.lead) > 2 && b.p.j === 2)
  const l = b.lines[Math.floor(ROWS * 0.64)]
  const edge = (x) => fold(b.p, l, x)
  const left = edge(-1),
    right = edge(1)
  assert.ok(Math.abs(left.across + right.across) > 0.02)
  trace(b.p, (b.p.start + b.p.end) / 2, 0, b.lines, (_, line, row) => {
    if (line !== l) return
    const delta = vertex(row, left.across, left.height, V()).sub(vertex(row, right.across, right.height, V()))
    const tangent = V(row.sd * row.ca, row.sd * row.sa, row.cd)
    assert.ok(Math.abs(delta.dot(tangent)) > 0.12)
  })
})

test('curved margins gain detail without moving the original surface anchors', () => {
  const petals = new Night().seek(33 * FPS).blooms[0].petals
  let coarse = 0,
    refined = 0
  function bends(path) {
    const spans = path.slice(1).map((p, i) => p.clone().sub(path[i]))
    return spans.reduce((n, s, i) => n + (i && s.angleTo(spans[i - 1]) > 0.4 ? 1 : 0), 0)
  }
  for (const p of petals.filter((blade) => blade.j)) {
    const rows = sections(p)
    function rim(x) {
      const path = new Map()
      trace(p, 33, p.flex, rows, (_, l, row) => {
        const { across, height, pleat } = fold(p, l, x)
        if (l.v > 0.25) path.set(l, vertex(row, across, height, V(), pleat))
      })
      return path
    }
    const original = [rim(-1), rim(1)]
    const fine = refine(p, rows)
    assert.ok(fine.length > rows.length && fine.every((l, i) => !i || l.v > fine[i - 1].v))
    for (const [i, x] of [-1, 1].entries()) {
      const path = rim(x)
      for (const [l, pt] of original[i]) assert.deepEqual(path.get(l), pt)
      coarse += bends([...original[i].values()])
      refined += bends([...path.values()])
    }
  }
  assert.ok(refined < coarse)
})

test('seam compression and friction act on opposing edges and decay after separation', () => {
  const night = new Night()
  function loads(t) {
    const petals = night.seek(t * FPS).blooms[0].petals
    let bend = 0,
      drag = 0
    for (const p of petals) {
      const peer = petals[p.neighbor]
      for (const [i, m] of p.margin.entries()) {
        const a = p.flank > 0 ? m : peer.margin[i]
        const b = p.flank > 0 ? peer.margin[i] : m
        assert.ok(Math.abs(a.right + b.left) < 1e-9)
        assert.ok(Math.abs(a.rightDrag + b.leftDrag) < 1e-9)
        bend += Math.abs(m.left)
        drag += Math.abs(m.leftDrag)
      }
    }
    return { bend, drag }
  }
  const active = loads(33)
  assert.ok(active.bend > 1 && active.drag > 1)
  assert.deepEqual(loads(78), { bend: 0, drag: 0 })
  assert.deepEqual(loads(33), active)
})

test('a tucked seam releases in sections and leaves a local crease after the pressure has gone', () => {
  const night = new Night()
  const index = night
    .seek(32 * FPS)
    .blooms[0].petals.findIndex(
      (p) => p.j && p.margin[2].slipped && p.margin[1].slipped && !p.margin[0].slipped && p.margin[1].crease > 0.02
    )
  assert.ok(index >= 0)
  const blade = () => night.world.blooms[0].petals[index]
  const seam = structuredClone(blade().margin)
  night.seek(70 * FPS)
  const b = blade()
  assert.ok(b.margin.every((m) => m.slipped && Math.abs(m.held) < 0.0001))
  assert.equal(b.margin[1].crease, seam[1].crease)
  const lines = sections(b)
  function skin(p, x) {
    const point = V()
    trace(p, 70, p.flex, lines, (i, line, row) => {
      if (i !== Math.round(ROWS * 0.6)) return
      const { across, height, pleat } = fold(p, line, x)
      vertex(row, across, height, point, pleat)
    })
    return point
  }
  const flat = { ...b, margin: b.margin.map((m) => ({ ...m, crease: 0 })) }
  assert.ok(skin(b, b.flank * 0.7).distanceTo(skin(flat, b.flank * 0.7)) > 0.005)
  assert.deepEqual(skin(b, 0), skin(flat, 0))
  night.seek(0)
  assert.ok(blade().margin.every((m) => !m.crease && !m.slipped))
  assert.deepEqual(night.seek(32 * FPS).blooms[0].petals[index].margin, seam)
})

test('opening carries each anther and its dust with the growing filament and replays exactly', () => {
  const night = new Night(),
    tex = new Texture()
  const flower = createFlower(new Scene(), { silk: tex, pollen: tex }, false, night.seed, {
    reserve() {},
    put() {},
  })
  const [anthers, dust] = flower.core.children
  function read(t) {
    const p = sample(night.seek(t * FPS))
    flower.update(p.flowers[0], p.env)
    const tip = flower.tips[61].clone()
    const body = V().fromArray(anthers.instanceMatrix.array, 61 * 16 + 12)
    const grain = V().fromArray(dust.instanceMatrix.array, 60 * 17 * 16 + 12)
    assert.ok(tip.distanceTo(body) < 1e-6)
    // The chamber can now twist under pressure. Check the same point on
    // its surface in the moving frame, including both ends of the stroke.
    const pose = new Matrix4()
    anthers.getMatrixAt(61, pose)
    return { tip, offset: grain.applyMatrix4(pose.invert()), donor: flower.tips[0].clone() }
  }
  const bud = read(21),
    mid = read(40),
    open = read(69)
  assert.ok(bud.tip.distanceTo(mid.tip) > 0.12 && mid.tip.distanceTo(open.tip) > 0.12)
  for (const frame of [bud, mid]) assert.ok(frame.offset.distanceTo(open.offset) < 1e-5)
  assert.deepEqual(bud.donor, open.donor)
  assert.deepEqual(read(40), mid)
})

test('each pollen sac has a rolling wall that splits in the middle and follows its own filament', () => {
  const n = new Night(),
    silk = new Texture()
  const flower = createFlower(new Scene(), { silk, pollen: silk }, false, n.seed, { reserve() {}, put() {} })
  const covers = flower.core.children.filter((m) => m.name === 'Anther valves')
  const sacs = flower.core.getObjectByName('Pollen sacs')
  assert.equal(
    covers.reduce((sum, c) => sum + c.count, 0),
    sacs.count
  )
  function read(t) {
    flower.update(sample(n.seek(t * FPS)).flowers[0])
    return covers.map((cover) => {
      for (let i = 0; i < cover.count; i++) {
        const here = V().fromArray(cover.instanceMatrix.array, i * 16 + 12)
        assert.ok(flower.tips.some((tip) => tip.distanceToSquared(here) < 1e-10))
      }
      // Measure the width of the exposed front face, independent of
      // the world-space tilt and size of each individual anther.
      const pos = cover.geometry.attributes.position
      const reach = (row) => Math.max(...Array.from({ length: 8 }, (_, j) => pos.getX(row * 8 + j)))
      const rows = pos.count / (4 * 8) - 1
      return { middle: reach(rows / 2), end: reach(rows / 6) }
    })
  }
  const bud = read(23),
    split = read(45),
    dry = read(67)
  assert.ok(bud.every((a) => a.middle > 0.99))
  assert.ok(split[0].middle < split[1].middle && split[1].middle < split[2].middle)
  assert.ok(split[1].middle < 2 * split[1].end)
  assert.ok(dry.every((a) => a.middle < 0.53))
  assert.deepEqual(read(45), split)
})

test('a picked grain leaves its own impression at the donor, including after a second transfer', () => {
  const n = new Night()
  for (let step = 74 * FPS; step <= 81 * FPS; step++) {
    const w = n.seek(step)
    for (const g of w.pollen)
      if (g.picked === step) {
        const p = sample(w)
        assert.ok(inFlower(p.flowers[0], g.imprint).distanceTo(onMoth(p.moth, g.local)) < 1e-7)
      }
  }
  const marks = () =>
    n
      .seek(116 * FPS)
      .pollen.filter((g) => g.imprint)
      .map((g) => [g.id, g.imprint.clone()])
  const sites = marks()
  assert.equal(sites.length, n.world.pollen.filter((g) => g.picked !== null).length)
  assert.ok(sites.some(([id]) => n.world.pollen[id - 1].deposited !== null))
  assert.ok(n.seek(74 * FPS).pollen.every((g) => !g.imprint))
  assert.deepEqual(marks(), sites)
})

test('the neck joins just the travelling drops and the meniscus follows the surface through impact', () => {
  const n = new Night()
  const water = dewPass(courtyard(new Texture()))
  const ids = [water.reserve(), water.reserve()]
  const { mobile, bridge, second, creep, creepLevel } = water.drops.material.uniforms
  const draw = (t) => {
    const w = n.seek(Math.round(t * FPS)).water
    w.drops.forEach((d, i) => water.put(ids[i], d.pos, d.r, d.normal, d.stretch, d.place === 'air', i, w))
    return w
  }
  draw(39)
  assert.deepEqual(mobile.value.toArray(), ids)
  assert.equal(bridge.value, 0)
  assert.ok(creep.value.w > 0)
  const w = draw(40.15)
  const [large, small] = w.drops
  assert.ok(bridge.value > 0 && bridge.value < 1)
  const dx = V()
    .fromArray(second.value.toArray())
    .multiplyScalar(large.r * Math.cbrt(0.83 / large.stretch))
  assert.ok(dx.add(large.pos).distanceTo(small.pos) < 1e-6)
  assert.ok(draw(40.24).bridge.neck === 1)
  draw(40.6)
  assert.equal(bridge.value, 0)
  const airborne = draw(44.4).drops[0]
  assert.equal(airborne.place, 'air')
  assert.equal(creep.value.lengthSq(), 0)
  const landed = draw(44.7)
  assert.equal(landed.drops[0].place, 'leaf')
  // The free tip changes the launch tangent. Measure the spreading
  // meniscus relative to impact while retaining the flight time window.
  const contact = landed.impact / FPS
  assert.ok(contact > 44.4 && contact <= 44.7)
  draw(contact)
  assert.equal(creep.value.w, 1)
  draw(contact + 3 / FPS)
  assert.ok(creep.value.w > 0.7 && creepLevel.value < 0.43)
  draw(49)
  assert.ok(Math.abs(creep.value.w) < 0.00001)
  assert.ok(Math.abs(creepLevel.value - 0.43) < 0.0001)
  draw(40.15)
  assert.ok(bridge.value > 0 && bridge.value < 1)
})

test('each rolling drop focuses light independently, leaving no footprint in flight or after merging', () => {
  const n = new Night(),
    field = courtyard(new Texture()),
    water = dewPass(field)
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' }
  water.shade(shader)
  const { contactDrops, waterFlux } = shader.uniforms
  const { bed } = water.drops.material.uniforms
  const draw = (t) => {
    const w = n.seek(Math.round(t * FPS)).water
    w.drops.forEach((d, i) => water.put(i, d.pos, d.r, d.normal, d.stretch, d.place === 'air', i, w))
    return waterFlux.value.image.data.slice()
  }
  const before = draw(39),
    { width } = waterFlux.value.image
  for (const i of [0, 1]) {
    assert.ok(contactDrops.value[i].w > 0)
    assert.ok(before.some((value, k) => value > 110 && k % width >= width / 2 === Boolean(i)))
  }
  assert.notDeepEqual(draw(40.15), before)
  assert.ok(Math.abs(bed.value[0].w) > 0.01)
  draw(40.6)
  assert.equal(contactDrops.value[1].w, 0)
  draw(44.4)
  assert.ok(contactDrops.value.every((d) => d.w === 0))
  assert.notDeepEqual(draw(45), before)
  assert.equal(bed.value[0].w, 0)
  assert.deepEqual(draw(39), before)
})
