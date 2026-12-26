import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Scene, Texture } from 'three'
import { FPS, Night, V, sample, tick } from '../src/simulation.js'
import { ROWS, COLS } from '../src/petals.js'
import { createFlower } from '../src/flower.js'
import { bladePose, leafPhase, receiver } from '../src/blade.js'
import { framing } from '../src/camera.js'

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
