import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COAT,
  DEFAULT_SEED,
  END,
  FPS,
  GRAINS,
  Night,
  onMoth,
  sample,
  tick,
  createWorld,
  applyInput,
  random,
  pollenPoint,
} from '../src/simulation.js'
import { framing } from '../src/camera.js'

const close = (a, b, epsilon = 1e-9) => assert.ok(Math.abs(a - b) < epsilon, a + ' ≠ ' + b)
const inventory = (w) =>
  ['anther', 'coat', 'stigma'].map((place) => w.pollen.filter((g) => g.place === place).length)
const allSteps = END * FPS

test('a grain touches both surfaces before changing hands and keeps its ID', () => {
  const w = createWorld()
  const marked = w.pollen[0]
  let last = marked.place,
    changes = 0,
    previous = sample(w)
  for (let i = 0; i < allSteps; i++) {
    tick(w)
    const p = sample(w)
    if (marked.place !== last) {
      const target = p.flowers[changes]
      assert.equal(w.state, 'sip')
      assert.equal(marked.place, changes === 0 ? 'coat' : 'stigma')
      assert.equal(marked.id, 1)
      const coat = onMoth(p.moth, COAT)
      assert.ok(coat.distanceTo(changes ? target.stigma : target.anther) < 0.001)
      assert.ok(target.nectar.distanceTo(p.moth.tip) < 0.03)
      assert.ok(pollenPoint(previous, last).distanceTo(pollenPoint(p, marked.place)) < 0.008)
      assert.deepEqual(inventory(w), changes ? [9, 7, 12] : [9, 19, 0])
      last = marked.place
      changes++
    }
    previous = p
  }
  assert.equal(changes, 2)
  assert.deepEqual(
    w.events.map((e) => e.state),
    ['search', 'probe', 'sip', 'cross', 'search', 'probe', 'sip', 'leave', 'rest']
  )
  assert.ok(w.nectar.every((n) => n > 0 && n < 0.5))
  close(w.nectar[0] + w.nectar[1] + w.consumed, 2)
})

test('a gust before contact leaves anthers intact, then the moth can retry', () => {
  const n = new Night()
  n.seek(FPS * 73)
  assert.equal(n.world.state, 'probe')
  n.act('wind')
  n.seek(77 * FPS)
  assert.equal(n.world.state, 'withdraw')
  assert.deepEqual(inventory(n.world), [GRAINS, 0, 0])
  assert.equal(n.world.consumed, 0)
  n.seek(allSteps)
  assert.deepEqual(inventory(n.world), [9, 7, 12])
})

test('feeding stops on withdrawal and only transferred pollen travels on', () => {
  const n = new Night()
  n.seek(77 * FPS)
  n.act('wind')
  n.seek(78 * FPS)
  assert.equal(n.world.state, 'withdraw')
  const amount = n.world.consumed
  n.seek(86 * FPS)
  close(n.world.consumed, amount)
  assert.ok(amount > 0)
  assert.deepEqual(inventory(n.world), [9, 19, 0])
  n.seek(allSteps)
  assert.deepEqual(inventory(n.world), [9, 7, 12])
  assert.equal(n.world.events.filter((e) => e.state === 'sip' && e.target === 0).length, 1)
})

test('a gust during lift-off keeps the last tarsi anchored on the first flower', () => {
  const n = new Night()
  while (n.world.state !== 'cross' && n.world.step < allSteps) tick(n.world)
  assert.equal(n.world.state, 'cross')
  n.act('wind')
  const start = n.world.step
  let sawWithdrawal = false
  while (n.world.step < start + FPS * 2) {
    tick(n.world)
    const p = sample(n.world)
    if (p.moth.support > 0) {
      assert.equal(p.moth.supportTarget, 0)
      if (n.world.state === 'withdraw') sawWithdrawal = true
    }
    assert.equal(n.world.target, 1)
    assert.equal(n.world.pollen[0].place, 'coat')
  }
  assert.ok(sawWithdrawal)
  assert.equal(sample(n.world).moth.support, 0)
  assert.equal(n.seek(allSteps).pollen[0].place, 'stigma')
})

test('portrait framing follows the actual crossing even when a gust turns the moth back', () => {
  const n = new Night(528)
  let last
  for (let i = 80 * FPS; i < 115 * FPS; i++) {
    const w = n.seek(i)
    if (i === 86 * FPS) n.act('wind')
    const p = sample(w)
    const shot = framing('home', p, w, 390 / 844)
    if (last) assert.ok(last.center.distanceTo(shot.center) < 0.36, 'abrupt cut at ' + i / FPS)
    last = shot
  }
})

test('strong light delays approach without advancing the flower or forcing a transfer', () => {
  const n = new Night()
  n.seek(50 * FPS)
  const before = sample(n.world)
  n.act('light', 1)
  assert.equal(sample(n.world).flowers[0].open, before.flowers[0].open)
  n.seek(78 * FPS)
  assert.equal(n.world.state, 'patrol')
  assert.equal(n.world.consumed, 0)
  n.act('light', 0)
  n.seek(allSteps)
  assert.deepEqual(inventory(n.world), [9, 7, 12])
  const paused = new Night()
  paused.act('light', 1)
  paused.seek(allSteps)
  assert.deepEqual(inventory(paused.world), [GRAINS, 0, 0])
})

test('the light control allows visits below the visible strong-light warning', () => {
  for (const value of [0, 0.32, 0.55, 0.65, 0.79, 0.8, 1]) {
    const n = new Night()
    n.act('light', value)
    const w = n.seek(allSteps)
    assert.equal(w.pollen[0].place, value >= 0.8 ? 'anther' : 'stigma', 'lamp ' + value)
  }
})

test('seek replays inputs and an edit after rewind discards obsolete future inputs', () => {
  const n = new Night(37)
  n.seek(68 * FPS)
  n.act('wind')
  n.seek(69 * FPS)
  n.act('light', 0.8)
  n.act('light', 0.91)
  assert.equal(n.inputs.length, 2)
  n.seek(80 * FPS)
  n.act('light', 0.22)
  const end = structuredClone(n.seek(allSteps))
  n.seek(0)
  n.seek(69 * FPS)
  assert.equal(n.world.lamp, 0.91)
  assert.deepEqual(structuredClone(n.seek(allSteps)), end)
  n.seek(66 * FPS)
  n.act('light', 1)
  assert.equal(n.inputs.length, 1)
  assert.deepEqual(inventory(n.seek(allSteps)), [GRAINS, 0, 0])
})

test('different frame sampling and cameras leave the fixed-step model unchanged', () => {
  const a = new Night(),
    b = new Night()
  for (let i = 0; i < allSteps; i += 7) {
    a.seek(i)
    const p = sample(a.world, (i + 0.65) / FPS)
    for (const mode of ['home', 'moth', 'first', 'core', 'secondCore', 'pollen']) {
      const shot = framing(mode, p, a.world, 0.46)
      assert.ok(shot.distance > 0 && Number.isFinite(shot.center.lengthSq()))
    }
  }
  assert.deepEqual(a.seek(allSteps), b.seek(allSteps))
})

test('32 seeded nights with and without changes conserve nectar and grains at every step', () => {
  for (let i = 0; i < 32; i++) {
    const seed = i * 919 + DEFAULT_SEED
    const w = createWorld(seed),
      rng = random(seed ^ 971)
    const ids = new Set(w.pollen.map((g) => g.id))
    assert.equal(ids.size, GRAINS)
    const interventions = i % 2 === 1
    while (w.step < allSteps) {
      if (interventions && w.step % 299 === 0) {
        if (rng() < 0.2) applyInput(w, { type: 'light', value: rng() })
        else if (rng() < 0.35) applyInput(w, { type: 'wind' })
      }
      tick(w)
      const p = sample(w)
      const msg = 'seed ' + seed + ', step ' + w.step
      assert.ok(
        w.nectar[0] >= 0 && w.nectar[1] >= 0 && Math.abs(w.consumed + w.nectar[0] + w.nectar[1] - 2) < 1e-9,
        msg
      )
      assert.ok(
        Number.isFinite(
          p.moth.pos.lengthSq() +
            p.moth.tip.lengthSq() +
            p.flowers[0].anther.lengthSq() +
            p.flowers[1].stigma.lengthSq()
        ),
        msg
      )
      assert.ok(
        w.pollen.length === GRAINS &&
          w.pollen.every((g, j) => g.id === j + 1 && ['anther', 'coat', 'stigma'].includes(g.place)),
        msg
      )
      if (w.state === 'sip') assert.ok(p.moth.tip.distanceTo(p.flowers[w.target].nectar) < 0.03, msg)
    }
    if (!interventions) assert.equal(w.pollen[0].place, 'stigma')
  }
})
