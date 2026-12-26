import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FPS, Night, sample, V } from '../src/simulation.js'
import { concentration, sensor } from '../src/scent.js'

test('puffs advect, dilute and reach both antennae before the moth turns upwind', () => {
  const n = new Night()
  let w = n.seek(36 * FPS)
  assert.ok(w.plumes.every((s) => s.length === 0))
  w = n.seek(59 * FPS)
  assert.equal(w.plumes[1].length, 0)
  const puff = w.plumes[0][0]
  const { pos, width, strength } = structuredClone(puff)
  assert.ok(concentration(w.plumes[0], puff.pos) > concentration(w.plumes[0], V(-15, -12, 14)))
  n.seek(62 * FPS)
  assert.ok(puff.pos.x > pos.x + 3 && puff.width > width && puff.strength < strength)
  const p = sample(w)
  const difference = concentration(w.plumes[0], sensor(p, 1)) - concentration(w.plumes[0], sensor(p, -1))
  assert.ok(w.bias[0] * difference > 0)
  n.seek(65 * FPS)
  assert.equal(w.state, 'search')
  assert.ok(w.velocity.dot(sample(w).env.air) < 0)
})

test('crosswind cuts the trail; lateral casting recovers it without moving the flower clock', () => {
  const natural = new Night(),
    windy = new Night()
  windy.seek(65 * FPS)
  windy.act('wind')
  const p = sample(windy.seek(68 * FPS))
  const reference = sample(natural.seek(68 * FPS))
  assert.equal(windy.world.casting, true)
  assert.ok(windy.world.signals[0] < 0.1 * natural.world.signals[0])
  assert.ok(Math.abs(p.moth.pos.z - reference.moth.pos.z) > 1)
  assert.equal(p.flowers[0].open, reference.flowers[0].open)
  windy.seek(72 * FPS)
  assert.ok(windy.world.signals[0] > 0.1 && !windy.world.casting)
  assert.equal(windy.seek(120 * FPS).pollen[0].place, 'stigma')
  assert.ok(
    windy.world.events.find((e) => e.state === 'probe').step >
      natural.seek(120 * FPS).events.find((e) => e.state === 'probe').step
  )
})
