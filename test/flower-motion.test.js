import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Texture } from 'three'
import { FPS, Night, V, sample, tick } from '../src/simulation.js'
import { ROWS, COLS, sections, trace, fold, vertex, neckLift } from '../src/petals.js'
import { createFlower } from '../src/flower.js'
import { bladePose, leafPhase, receiver } from '../src/blade.js'
import { dewPass } from '../src/droplets.js'
import { courtyard } from '../src/courtyard.js'
import { framing } from '../src/camera.js'
import { ribs } from '../src/tissue.js'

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
    return { tip, offset: grain.sub(tip), donor: flower.tips[0].clone() }
  }
  const bud = read(21),
    mid = read(40),
    open = read(69)
  assert.ok(bud.tip.distanceTo(mid.tip) > 0.12 && mid.tip.distanceTo(open.tip) > 0.12)
  assert.ok(bud.offset.distanceTo(open.offset) < 1e-6)
  assert.deepEqual(bud.donor, open.donor)
  assert.deepEqual(read(40), mid)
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
  const impact = draw(44.7).drops[0]
  assert.equal(impact.place, 'leaf')
  assert.ok(creep.value.w > 0.7 && creepLevel.value < 0.43)
  draw(49)
  assert.ok(Math.abs(creep.value.w) < 0.00001)
  assert.ok(Math.abs(creepLevel.value - 0.43) < 0.0001)
  draw(40.15)
  assert.ok(bridge.value > 0 && bridge.value < 1)
})
