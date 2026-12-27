import { test } from 'node:test'
import assert from 'node:assert/strict'
import { END, FPS, Night, pollenPoint, sample } from '../src/simulation.js'
import { bladePose, leafPhase, receiver } from '../src/blade.js'
import { framing } from '../src/camera.js'
import { atRest, IdleMotion } from '../src/idle.js'

test('only the two stopped endpoints move, never a scrub or a paused close-up', () => {
  const stopped = { playing: false, scrubbing: false }
  for (const t of [0, END]) {
    assert.ok(atRest(t, stopped))
    assert.ok(!atRest(t, { ...stopped, playing: true }))
    assert.ok(!atRest(t, { ...stopped, scrubbing: true }))
  }
  for (const t of [0.001, 75.12, 105.43, END - 0.001]) assert.ok(!atRest(t, stopped))
})

test('even a long wait blends out from the current wing stroke without catching up', () => {
  const idle = new IdleMotion()
  assert.equal(idle.update(0, true), undefined)
  const pose = idle.update(3600.21, true)
  assert.ok(Math.abs(pose.stroke) <= Math.PI)
  assert.deepEqual(idle.update(0, false), pose)
  const halfway = idle.update(0.625, false)
  assert.equal(halfway.sway, pose.sway * 0.5)
  assert.equal(halfway.stroke, pose.stroke * 0.5)
  assert.deepEqual(idle.update(0, false), halfway)
  assert.equal(idle.update(0.625, false), undefined)
  assert.equal(idle.update(1, false), undefined)
})

test('the waiting moth crosses the portrait view while staying behind the unopened bud', () => {
  const w = new Night().world
  const idle = new IdleMotion()
  const aspect = 390 / 844
  let visible = 0
  for (let i = 0; i < 9 * 30; i++) {
    const p = sample(w, 0, idle.update(1 / 30, true))
    const shot = framing('home', p, w, aspect)
    const pos = p.moth.pos
    const halfWidth = (shot.distance + shot.center.z - pos.z) * Math.tan(Math.PI / 10) * aspect
    if (Math.abs(pos.x - shot.center.x) + 1.8 < halfWidth) visible++
    assert.ok(pos.z < p.flowers[0].pos.z - 4)
    assert.equal(p.moth.reach, 0)
  }
  assert.ok(visible >= 60, 'keep the body in frame for at least two seconds per pass')
})

test('dusk and night stay alive without aging the flowers, moving pollen between hosts or consuming inputs', () => {
  const night = new Night()
  const local = (point, host) => point.clone().sub(host.pos).applyQuaternion(host.q.clone().invert())
  for (const t of [0, END]) {
    const w = night.seek(t * FPS)
    const snapshot = structuredClone(w)
    const base = sample(w)
    const idle = new IdleMotion()
    for (const dt of [1.07, 2.43, 30.4]) {
      const p = sample(night.seek(t * FPS), t, idle.update(dt, true))
      assert.equal(p.step, t * FPS)
      assert.equal(p.t, t)
      assert.equal(p.env.sunset, base.env.sunset)
      assert.equal(p.flowers[0].open, base.flowers[0].open)
      assert.ok(p.flowers[0].pos.distanceTo(base.flowers[0].pos) > 0.001)
      assert.ok(p.moth.pos.distanceTo(base.moth.pos) > 0.01)
      assert.ok(p.fireflies[0].pos.distanceTo(base.fireflies[0].pos) > 0.01)
      assert.notEqual(p.fireflies[0].glow, base.fireflies[0].glow)
      for (const g of w.pollen) {
        const host = (s) => (g.place === 'coat' ? s.moth : s.flowers[Number(g.place === 'stigma')])
        const origin = local(pollenPoint(base, g), host(base))
        assert.ok(local(pollenPoint(p, g), host(p)).distanceTo(origin) < 1e-9)
      }
      const bead = p.water.drops[0]
      if (t === 0) {
        for (const [i, d] of p.water.drops.entries()) {
          const origin = local(base.water.drops[i].pos, base.flowers[0])
          assert.ok(local(d.pos, p.flowers[0]).distanceTo(origin) < 1e-9)
        }
      } else {
        const q = bladePose(t, p.env, leafPhase, p.water.bend)
        const contact = bead.anchor.local.clone().applyQuaternion(q).add(receiver[0])
        assert.ok(bead.pos.distanceTo(contact) < 1e-9)
      }
    }
    assert.deepEqual(structuredClone(w), snapshot)
    assert.equal(night.inputs.length, 0)
  }
  assert.equal(night.world.pollen.filter((g) => g.picked != null).length, 21)
  assert.equal(night.world.pollen.filter((g) => g.place === 'stigma').length, 11)
})
