import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  COAT,
  DEFAULT_SEED,
  END,
  FPS,
  GRAINS,
  LOBE,
  Night,
  STIGMA,
  STIGMA_OFFSET,
  V,
  onMoth,
  sample,
  tick,
  createWorld,
  applyInput,
  random,
  pollenPoint,
} from '../src/simulation.js'
import { framing } from '../src/camera.js'
import { adhesion, carry, pollenOrientation } from '../src/pollen.js'

const close = (a, b, epsilon = 1e-9) => assert.ok(Math.abs(a - b) < epsilon, a + ' ≠ ' + b)
const inventory = (w) =>
  ['anther', 'coat', 'stigma'].map((place) => w.pollen.filter((g) => g.place === place).length)
const allSteps = END * FPS

test('as the coat lifts, a close pair gathers without overlapping or attracting a distant grain', () => {
  const w = createWorld()
  const p = sample(w)
  p.env.wind = 0
  p.env.air.set(0, 0, 0)
  p.moth.support = 0
  const pair = w.pollen.slice(0, 2).map((g, i) => ({
    ...g,
    radius: 0.014,
    picked: 1,
    place: 'coat',
    tack: 0.81,
    patch: 0.5,
    burial: 0.5,
    recovery: 0,
    local: V(0, -0.81, 0.036 * i),
  }))
  function separate(grains) {
    w.pollen = grains.map((g) => ({ ...g, local: g.local.clone(), orientation: g.orientation.clone() }))
    for (w.step = 2; w.step <= FPS; w.step++) carry(w, p)
    return w.pollen.map((g) => g.local)
  }
  const together = separate(pair)
  const d = together[0].distanceTo(together[1])
  assert.ok(d >= 0.03 && d < 0.033)
  assert.ok(together[0].z > 0 && together[1].z < 0.036)
  assert.deepEqual(separate(pair.slice().reverse()).reverse(), together)
  pair[1].local.z = 0.08
  assert.deepEqual(separate(pair), pair.map((g) => separate([g])[0]))
})

test('tufts recover at different rates, leaving deep and exposed grains in reproducible clusters', () => {
  const night = new Night()
  const carried = (t) => night.seek(t * FPS).pollen.filter((g) => g.place === 'coat')
  const links = (grains) =>
    grains.filter((g) => grains.some((h) => g !== h && adhesion(g, h, g.local.distanceTo(h.local)))).length
  const supported = carried(81)
  assert.ok(supported.every((g) => g.recovery === 0))
  const before = links(supported)
  const lifting = carried(82.5)
  assert.ok(lifting.some((g) => g.recovery < 0.7) && lifting.some((g) => g.recovery === 1))
  const grains = carried(84)
  assert.ok(grains.every((g) => g.recovery === 1))
  const heights = grains.map((g) => {
    const normal = g.socket.clone().multiply(V(0.57, 1, 1.043)).normalize()
    return g.local.clone().sub(g.socket).dot(normal) / g.radius
  })
  assert.ok(heights.some((h) => h < -0.25) && heights.some((h) => h > 0.75))
  assert.ok(links(grains) > before && links(grains) < grains.length)
  night.seek(75 * FPS)
  assert.deepEqual(carried(84), grains)
})

test('a short pollenkitt bridge couples drift without moving a distant neighbour', () => {
  const w = createWorld()
  w.step = FPS
  const p = sample(w)
  p.moth.q.identity()
  p.moth.support = 0
  p.env.wind = 0.82
  p.env.air.set(1, 0, 0)
  const pair = w.pollen.slice(0, 2).map((g, i) => ({
    ...g,
    radius: 0.014,
    picked: 1,
    place: 'coat',
    tack: i ? 0.98 : 0.2,
    local: V(0, -0.81, 0.032 * i),
  }))
  function drift(grains) {
    w.pollen = grains.map((g) => ({ ...g, local: g.local.clone(), orientation: g.orientation.clone() }))
    carry(w, p)
    return w.pollen.map((g) => g.local.x)
  }
  const free = pair.map((g) => drift([g])[0])
  const together = drift(pair)
  assert.ok(adhesion(...pair, 0.032) > 0)
  assert.ok(Math.abs(together[0] - together[1]) < Math.abs(free[0] - free[1]))
  assert.deepEqual(drift(pair.slice().reverse()).reverse(), together)
  pair[1].local.z = 0.08
  assert.equal(adhesion(...pair, 0.08), 0)
  assert.equal(drift(pair)[0], free[0])
})

test('a tangential slide turns the wall, compression does not, and a liquid bridge transmits torque', () => {
  function roll(dx, dy, gap) {
    const w = createWorld()
    w.step = FPS
    const p = sample(w)
    p.moth.support = 1
    w.pollen = w.pollen.slice(0, 2)
    for (const [i, g] of w.pollen.entries()) {
      g.place = 'coat'
      g.picked = w.step - 12
      g.radius = 0.014
      g.orientation.identity()
      g.local.set(0, -0.81, i * gap)
    }
    w.pollen[0].roll = V(dx, dy, 0)
    carry(w, p)
    return w.pollen.map((g) => g.orientation)
  }
  const [forward, free] = roll(0.007, 0, 0.08)
  const [back] = roll(-0.007, 0, 0.08)
  const [seated] = roll(0, 0.007, 0.08)
  assert.ok(forward.z > 0 && forward.x === 0 && forward.y === 0)
  // The fibre density, and hence the grip, differs on the two sides.
  assert.ok(back.z < 0 && back.x === 0 && back.y === 0)
  assert.equal(seated.w, 1)
  assert.equal(free.w, 1)
  const [moving, neighbour] = roll(0.007, 0, 0.032)
  assert.ok(moving.y < 0 && neighbour.y < 0)
  assert.ok(neighbour.z === 0 && neighbour.x === 0)
})

test('the tracked grain keeps its world pose on both handoffs and rolls progressively after contact', () => {
  const night = new Night()
  const grain = night.seek(allSteps).pollen[0]
  for (const step of [grain.picked, grain.deposited]) {
    const w = night.seek(step - 1)
    const before = pollenOrientation(sample(w, step / FPS), w.pollen[0])
    tick(w)
    const seated = pollenOrientation(sample(w), w.pollen[0])
    assert.ok(before.angleTo(seated) < 1e-6)
    let last = seated
    for (let i = 0; i < 13; i++) {
      tick(w)
      const q = pollenOrientation(sample(w), w.pollen[0])
      close(q.length(), 1)
      assert.ok(last.angleTo(q) < 0.025)
      last = q
    }
    assert.ok(seated.angleTo(last) > 0.04 && seated.angleTo(last) < 0.22)
    night.seek(step - FPS)
    const replay = night.seek(step + 13)
    assert.deepEqual(pollenOrientation(sample(replay), replay.pollen[0]), last)
  }
})

test('wetting draws a deposited grain inward after its initial roll, then stops', () => {
  const night = new Night()
  const step = night.seek(allSteps).pollen[0].deposited
  function level(offset) {
    const g = night.seek(step + offset).pollen[0]
    const d = g.local.clone().sub(STIGMA).add(STIGMA_OFFSET)
    const normal = d.clone().divide(LOBE).divide(LOBE).normalize()
    return d.dot(normal) * (1 - 1 / d.divide(LOBE).length())
  }
  const contact = level(0)
  const rolled = level(24)
  const wet = level(54)
  const rest = level(116)
  assert.ok(contact > rolled && rolled > wet && wet > rest)
  assert.ok(rest > 0.65 * contact && rest < 0.9 * contact)
  assert.equal(level(180), rest)
  assert.equal(level(54), wet)
})

test('a grain touches both surfaces before changing hands and keeps its ID', () => {
  const w = createWorld()
  const marked = w.pollen[0]
  let last = marked.place,
    changes = 0,
    previous = pollenPoint(sample(w), marked)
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
      assert.ok(previous.distanceTo(pollenPoint(p, marked)) < 0.008)
      assert.equal(changes ? marked.deposited : marked.picked, w.step)
      last = marked.place
      changes++
    }
    previous = pollenPoint(p, marked)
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
  assert.ok(inventory(n.world)[2] > 0)
  assert.equal(n.world.pollen[0].place, 'stigma')
})

test('feeding stops on withdrawal and only transferred pollen travels on', () => {
  const n = new Night()
  n.seek(77 * FPS)
  n.act('wind')
  n.seek(78 * FPS)
  assert.equal(n.world.state, 'withdraw')
  const amount = n.world.consumed
  const attached = n.world.pollen.filter((g) => g.picked).map((g) => g.id)
  n.seek(86 * FPS)
  close(n.world.consumed, amount)
  assert.ok(amount > 0)
  assert.ok(attached.length > 0 && attached.length < GRAINS)
  assert.deepEqual(
    n.world.pollen.filter((g) => g.picked).map((g) => g.id),
    attached
  )
  assert.equal(n.world.pollen.filter((g) => g.place === 'stigma').length, 0)
  n.seek(allSteps)
  assert.ok(inventory(n.world)[2] > 0)
  assert.equal(n.world.pollen[0].place, 'stigma')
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
  assert.ok(inventory(n.world)[2] > 0)
  assert.equal(n.world.pollen[0].place, 'stigma')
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
    for (const mode of ['home', 'moth', 'first', 'core', 'secondCore', 'pollen', 'scent', 'drop']) {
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
          w.pollen.every(
            (g, j) =>
              g.id === j + 1 &&
              ['anther', 'coat', 'stigma', 'air', 'fallen'].includes(g.place) &&
              Number.isFinite(g.local.lengthSq())
          ),
        msg
      )
      if (w.state === 'sip') assert.ok(p.moth.tip.distanceTo(p.flowers[w.target].nectar) < 0.03, msg)
    }
    if (!interventions) assert.equal(w.pollen[0].place, 'stigma')
  }
})

test('every transfer happens in contact, in place and in order, without a fixed transfer count', () => {
  const n = new Night()
  const w = n.seek(70 * FPS)
  const previous = w.pollen.map((g) => ({ place: g.place, local: g.local.clone() }))
  while (w.step < allSteps) {
    tick(w)
    const p = sample(w)
    for (const [i, g] of w.pollen.entries()) {
      const prev = previous[i]
      if (prev.place !== g.place) {
        assert.equal(w.state, 'sip')
        assert.equal(w.target, prev.place === 'anther' ? 0 : 1)
        assert.ok(pollenPoint(p, prev).distanceTo(pollenPoint(p, g)) < 0.009, 'moved grain ' + g.id)
        assert.equal(g.place, w.target ? 'stigma' : 'coat')
        assert.equal(w.target ? g.deposited : g.picked, w.step)
      }
      prev.place = g.place
      prev.local.copy(g.local)
    }
  }
  const picks = w.pollen.filter((g) => g.picked)
  const arrivals = w.pollen.filter((g) => g.deposited)
  assert.ok(picks.length < GRAINS && arrivals.length < picks.length)
  assert.ok(new Set(picks.map((g) => g.picked)).size > 4)
  assert.ok(new Set(arrivals.map((g) => g.deposited)).size > 1)
  assert.ok(arrivals.every((g) => g.picked && g.picked < g.deposited))
})

test('interruption changes the pickup and a crosswind can dislodge individual grains in transit', () => {
  const calm = new Night().seek(allSteps)
  const shortened = new Night()
  shortened.seek(76 * FPS)
  shortened.act('wind')
  const short = shortened.seek(allSteps)
  assert.ok(inventory(short)[0] > inventory(calm)[0])
  const windy = new Night()
  windy.seek(86 * FPS)
  windy.act('wind')
  const lost = windy.seek(91 * FPS).pollen.filter((g) => g.place === 'air')
  assert.ok(lost.length > 0)
  const drop = lost[0].local.y
  windy.seek(93 * FPS)
  assert.ok(lost[0].local.y < drop)
  const final = windy.seek(allSteps)
  assert.equal(inventory(final)[0], inventory(calm)[0])
  assert.ok(inventory(final)[2] < inventory(calm)[2])
  assert.ok(lost.every((g) => g.place === 'fallen' && g.leaf !== undefined))
  for (const grain of lost) {
    const p = sample(final)
    const point = pollenPoint(p, grain)
    assert.ok(point.y > -16 && point.y < -5)
    assert.ok(framing('pollen', p, final, 1.78, null, null, grain.id - 1).center.distanceTo(point) < 1e-8)
  }
  assert.ok(final.pollen.every((g) => !g.released || (g.picked < g.released && !g.deposited)))
})

test('a loose grain tumbles from its own release pose and comes to rest in the moving leaf frame', () => {
  const night = new Night()
  const w = night.seek(86 * FPS)
  night.act('wind')
  const grain = w.pollen[1]
  for (const stage of ['air', 'fallen']) {
    let before
    while (w.step < 100 * FPS && grain.place !== stage) {
      before = pollenOrientation(sample(w, (w.step + 1) / FPS), grain)
      tick(w)
    }
    assert.equal(grain.place, stage)
    const landed = pollenOrientation(sample(w), grain)
    assert.ok(before.angleTo(landed) < 1e-6)
    if (stage === 'air') {
      const between = pollenOrientation(sample(w, (w.step + 0.5) / FPS), grain)
      assert.ok(landed.angleTo(between) > 0.001)
      assert.deepEqual(pollenOrientation(sample(w), grain), landed)
    }
  }
  assert.ok(grain.leaf !== undefined)
  const fixed = grain.orientation.clone()
  const first = pollenOrientation(sample(w), grain)
  const later = night.seek(w.step + 2 * FPS)
  assert.deepEqual(later.pollen[1].orientation, fixed)
  assert.ok(first.angleTo(pollenOrientation(sample(later), later.pollen[1])) > 0.0001)
})

test('rewinding exactly to a checkpoint preserves same-step inputs and invalidates a changed future', () => {
  const night = new Night(),
    reference = new Night()
  for (const n of [night, reference]) {
    n.seek(35 * FPS)
    n.act('light', 0.49)
    n.act('wind')
    n.seek(65 * FPS)
    n.act('wind')
  }
  night.seek(85 * FPS)
  night.act('light', 0.99)
  night.seek(allSteps)
  assert.equal(night.seek(35 * FPS).lamp, 0.49)
  assert.equal(night.world.gustStep, 35 * FPS)
  for (const n of [night, reference]) {
    n.seek(65 * FPS)
    n.act('light', 0.35)
  }
  assert.deepEqual(night.seek(113 * FPS), reference.seek(113 * FPS))
})
