import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Object3D, PerspectiveCamera } from 'three'
import { END, FPS, Night, sample, V } from '../src/simulation.js'
import { flightSound, joinLoop, petalBrush, soundscape } from '../src/ambience.js'
import { framing } from '../src/camera.js'
import { Chorus } from '../src/chorus.js'
import { leafScreen, locate, petalScreen, reflection, sites } from '../src/acoustics.js'

function lens(z) {
  const camera = new PerspectiveCamera()
  camera.position.z = z
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  return camera
}

const isFrog = ({ offset }) => (offset >= 4 && offset < 14) || offset >= 18

test('a held clock has independent quiet gaps and a larger night chorus', () => {
  function count(dark, lamp) {
    const group = new Chorus(528)
    let gaps = 0, frogs = 0, fern = 0
    const songs = new Set()
    for (let i = 0; i < 3000; i++) {
      const { calls, levels } = group.update(i / 5, { dark, lamp })
      if (levels.palm < 0.25 && levels.wall > 0.7) gaps++
      for (const note of calls) {
        assert.ok(note.offset >= 0 && note.offset < 21)
        assert.ok(sites[note.site])
        songs.add(note.offset)
        if (isFrog(note)) frogs++
        if (note.site === 'fern') fern++
      }
    }
    return { frogs, songs, gaps, fern }
  }
  const late = count(1, 0)
  assert.equal(late.songs.size, 21)
  assert.ok(late.gaps > 10)
  assert.ok(late.frogs > 4 * count(0, 0).frogs)
  const bright = count(1, 1)
  assert.ok(bright.fern < late.fern / 3 && bright.frogs > late.frogs / 2)
})

test('a frog may get one quieter reply across the garden but missed calls never pile up', () => {
  const group = new Chorus(124)
  let heard = 0
  for (let i = 0; i < 1800; i++) {
    const now = i / 10
    const { calls } = group.update(now, { dark: 1 })
    const first = calls.find(isFrog)
    if (!group.reply || !first) continue
    const { at, animal } = group.reply
    assert.ok(at > now + 0.8 && at < now + 2.4)
    const response = group.update(at, { dark: 1 })
    const second = response.calls.find(isFrog)
    if (second) {
      assert.notEqual(first.site, second.site)
      assert.ok(second.gain < first.gain)
      heard++
    } else assert.ok(response.levels[animal.site] <= 0.5)
    assert.equal(group.reply, null)
    assert.equal(group.update(at, { dark: 1 }).calls.length, 0)
    i = Math.ceil(at * 10)
  }
  assert.ok(heard > 3)
  assert.deepEqual(group.update(3600, { dark: 1 }).calls, [])
})

test('a gust silences nearby insects in sequence while distant calls keep their own clocks', () => {
  const still = new Chorus(528)
  const windy = new Chorus(528)
  windy.startle('shrub', 0.2, 3.3)
  windy.startle('stem', 0.7, 5.8)
  const returnCalls = []
  const far = (note) => isFrog(note) || note.site === 'fern'
  let heardFar = 0
  for (let i = 0; i <= 180; i++) {
    const now = i / 10
    const a = still.update(now, { dark: 1 })
    const b = windy.update(now, { dark: 1, gust: now > 0 && now < 3 ? 1 : 0 })
    assert.deepEqual(a.calls.filter(far), b.calls.filter(far))
    heardFar += b.calls.filter(far).length
    assert.equal(a.levels.wall, b.levels.wall)
    if (i === 4) assert.ok(b.levels.shrub < 0.1 && b.levels.stem > 0.65)
    if (i >= 7 && i <= 30) assert.ok(b.levels.shrub < 0.1 && b.levels.stem < 0.1)
    for (const call of b.calls) {
      if (call.site !== 'shrub' && call.site !== 'stem') continue
      if (!returnCalls.some((c) => c.site === call.site)) returnCalls.push({ ...call, now })
    }
  }
  assert.ok(heardFar > 0)
  assert.deepEqual(returnCalls.map((c) => c.site), ['shrub', 'stem'])
  assert.ok(returnCalls[0].now > 3 && returnCalls[1].now > returnCalls[0].now)
  assert.ok(returnCalls.every((c) => c.offset === 1 && c.gain < 0.17))
})

test('a long slow-motion gust preserves the gap between the first cricket and its neighbour', () => {
  const group = new Chorus(528)
  const first = new Map()
  for (let i = 0; i <= 190; i++) {
    const now = i / 10
    if (i === 9) group.startle('shrub', now, 3.3)
    if (i === 28) group.startle('stem', now, 5.8)
    const { calls } = group.update(now, { dark: 1, gust: i < 130 ? 0.8 : 0 })
    for (const { site } of calls) {
      if (i >= 28 && (site === 'shrub' || site === 'stem') && !first.has(site)) first.set(site, now)
    }
  }
  assert.ok(first.get('shrub') >= 13)
  assert.ok(first.get('stem') - first.get('shrub') >= 0.7)
})

test('slow wind delays a tentative call and a seek discards that response', () => {
  const group = new Chorus(214)
  group.startle('shrub', 0.2, 3.3)
  for (let i = 1; i < 100; i++) {
    const { levels, calls } = group.update(i / 10, { dark: 1, gust: 0.8 })
    assert.ok(!calls.some((c) => c.site === 'shrub'))
    if (i >= 3) assert.ok(levels.shrub < 0.1)
  }
  assert.ok(group.patches.shrub.probe)
  group.clear()
  const after = group.update(10.4, { dark: 1 })
  assert.ok(!group.patches.shrub.probe)
  assert.ok(!after.calls.some((c) => c.site === 'shrub'))
})

test('the exposed fern falls silent at the lamp threshold and recovers despite wind elsewhere', () => {
  const group = new Chorus(528)
  group.update(0, { dark: 1, lamp: 0.79 })
  assert.equal(group.quiet('fern', 0), false)
  for (let i = 1; i <= 60; i++) {
    const now = i / 10
    const { calls, levels } = group.update(now, { dark: 1, lamp: 0.8 })
    assert.ok(group.quiet('fern', now) && levels.fern < 0.1)
    assert.ok(!group.quiet('shrub', now) && !group.quiet('wall', now))
    assert.ok(!calls.some((note) => note.site === 'fern'))
  }
  const heard = []
  for (let i = 61; i < 76; i++) {
    const { calls } = group.update(i / 10, { dark: 1, lamp: 0.32, gust: 1 })
    heard.push(...calls.filter((note) => note.site === 'fern'))
  }
  assert.equal(heard.length, 1)
  assert.ok(heard[0].offset >= 14 && heard[0].offset <= 17)
})

test('the flying moth quiets the fern only when it actually approaches the second flower', () => {
  const night = new Night()
  const group = new Chorus(78)
  const camera = lens(30)
  for (const t of [76, 84, 92, 93]) {
    const p = sample(night.seek(t * FPS))
    const scene = soundscape(p, camera, 30, true, p.step - 1)
    const { levels } = group.update(t, scene)
    if (t < 92) assert.ok(!group.patches.fern.probe)
    else {
      assert.ok(group.patches.fern.probe && levels.fern < 0.1)
      assert.equal(group.patches.fern.onset, 92)
      assert.ok(!group.patches.shrub.probe)
    }
  }
})

test('the garden changes at night and a paused gust leaves only a quiet background', () => {
  const night = new Night()
  const camera = lens(30)
  const dusk = soundscape(sample(night.world), camera, 30, true, 0)
  const late = soundscape(sample(night.world, 120), camera, 30, true, 0)
  assert.ok(dusk.garden > late.garden && dusk.night < late.night)
  night.act('wind')
  const windy = sample(night.world, 0.5)
  const playing = soundscape(windy, camera, 30, true, 0)
  const paused = soundscape(windy, camera, 30, false, 0)
  assert.ok(playing.leaves > dusk.leaves && paused.leaves < dusk.leaves)
  assert.ok(paused.garden > 0 && paused.garden < playing.garden)
  assert.equal(paused.wing, 0)
})

test('a late gust fades out even if the clock stops at its peak', () => {
  const { world } = new Night()
  const camera = lens(30)
  const calm = soundscape(sample(world, END), camera, 30, true, 0)
  world.gustStep = (END - 0.5) * FPS
  const last = sample(world, END)
  assert.ok(last.env.gust > 0.9)
  const waiting = soundscape(last, camera, 30, true, 0)
  assert.equal(waiting.leaves, calm.leaves)
  assert.equal(waiting.gust, calm.gust)
})

test('wings follow the lens, get louder up close and soften when the moth lands', () => {
  const p = sample(new Night().world)
  p.moth.pos.set(1, 0, 0)
  const near = soundscape(p, lens(5), 5, true, 0)
  const far = soundscape(p, lens(45), 45, true, 0)
  assert.ok(locate(lens(5), p.moth.pos).direction.x > 0 && locate(lens(-5), p.moth.pos).direction.x < 0)
  assert.ok(near.wing > far.wing && near.garden < far.garden)
  const away = lens(5)
  away.lookAt(0, 0, 10)
  away.updateMatrixWorld()
  assert.ok(soundscape(p, away, 5, true, 0).wing < near.wing / 3)
  p.moth.support = 1
  assert.ok(soundscape(p, lens(5), 5, true, 0).wing < near.wing)
})

test('hovering relaxes on contact and both voluntary and wind-driven departures accelerate the wings', () => {
  const night = new Night()
  function listen(t, state) {
    const w = night.seek(t * FPS)
    assert.equal(w.state, state)
    return flightSound(sample(w), w, 10)
  }
  const hover = listen(72, 'probe')
  const sip = listen(76, 'sip')
  const cross = listen(82, 'cross')
  assert.ok(hover.rate > sip.rate)
  assert.ok(cross.rate > hover.rate && cross.gain > sip.gain)
  night.seek(76 * FPS)
  night.act('wind')
  const startled = listen(77, 'withdraw')
  assert.ok(startled.rate > hover.rate && startled.gain > sip.gain)
})

test('a released petal margin only brushes the microphone up close and in view', () => {
  const w = new Night().seek(39.1 * FPS)
  const p = sample(w)
  const { step } = w.blooms[0].slip
  const shot = framing('core', p, w, 16 / 9)
  const focus = shot.distance + shot.focusOffset
  const camera = lens(1)
  camera.position.setFromSphericalCoords(shot.distance, Math.PI / 2 - shot.pitch, shot.yaw).add(shot.center)
  camera.lookAt(shot.center)
  camera.updateMatrixWorld()
  const brush = petalBrush(p, camera, focus, step - 1)
  assert.ok(brush.gain > 0 && brush.offset >= 1 && brush.offset <= 3)
  assert.equal(petalBrush(p, camera, focus, step), undefined)
  assert.equal(petalBrush(p, camera, 35, step - 1), undefined)
  camera.rotateY(Math.PI)
  camera.updateMatrixWorld()
  assert.equal(petalBrush(p, camera, focus, step - 1), undefined)
})

test('calling sites stay fixed as the listener turns, with distance and rear high-frequency loss', () => {
  const camera = lens(30)
  const left = locate(camera, sites.shrub)
  const rightBehind = locate(camera, sites.palm)
  assert.ok(left.direction.x < 0 && left.direction.z < 0)
  assert.ok(rightBehind.direction.x > 0 && rightBehind.direction.z > 0)
  assert.ok(locate(camera, sites.ridge).gain < left.gain)
  camera.lookAt(0, 0, 80)
  camera.updateMatrixWorld()
  const turn = locate(camera, sites.palm)
  assert.ok(turn.direction.x < 0 && turn.direction.z < 0)
  assert.equal(turn.distance, rightBehind.distance)
  assert.ok(turn.cutoff > rightBehind.cutoff)
})

test('only intervening leaves muffle a sound, and the clear path follows blade motion', () => {
  const group = new Object3D()
  const blade = leafScreen({ group, at: (u, v) => V((u - 0.5) * 4, (v - 0.5) * 16, 0) })
  const camera = lens(15)
  const target = V(0, 0, -10)
  const clear = locate(camera, target)
  const shaded = locate(camera, target, [blade])
  assert.ok(shaded.cutoff < clear.cutoff * 0.6 && shaded.gain < clear.gain)
  group.position.x = 2.5
  assert.deepEqual(locate(camera, target, [blade.update()]), clear)
  group.rotation.z = Math.PI / 2
  assert.ok(locate(camera, target, [blade.update()]).cutoff < clear.cutoff)
  group.position.z = -12
  assert.deepEqual(locate(camera, target, [blade.update()]), clear)
})

test('petals filter sound arriving through the flower, following the same blade as it opens', () => {
  const night = new Night()
  const flower = sample(night.seek(25 * FPS)).flowers[0]
  const index = flower.canopy.petals.findIndex((p) => p.j === 2)
  const screen = petalScreen(flower, flower.canopy.petals[index])
  const camera = lens(1)
  camera.position.copy(screen.center).addScaledVector(screen.normal, 2)
  camera.lookAt(screen.center)
  camera.updateMatrixWorld()
  const outside = screen.center.clone().addScaledVector(screen.normal, -2)
  const clear = locate(camera, outside)
  const closed = locate(camera, outside, [screen])
  assert.ok(closed.cutoff < clear.cutoff && closed.gain < clear.gain)
  const open = sample(night.seek(65 * FPS)).flowers[0]
  petalScreen(open, open.canopy.petals[index], screen)
  assert.deepEqual(locate(camera, outside, [screen]), clear)
})

test('a wall reflection takes the extra path to that wall from both source and listener', () => {
  const ear = V(0, 0, 30)
  const panel = V(-245, 26, -169)
  const bounce = (s, p) => reflection(s, panel, panel.distanceTo(p), s.distanceTo(p))
  const close = bounce(sites.wall, ear)
  const far = bounce(sites.wood, ear)
  assert.ok(close.gain > far.gain && close.gain < 0.1)
  assert.ok(close.delay > 0 && far.delay < 0.04 && close.delay < far.delay)
  assert.deepEqual(bounce(ear, sites.wall), close)
  assert.notEqual(bounce(sites.wall, V(0, 0, -30)).gain, close.gain)
})

test('a skipped frame still sounds the actual dew impact once, while seeking is silent', () => {
  const night = new Night()
  const { impact } = night.seek(52 * FPS).water
  assert.ok(impact > 0)
  const p = sample(night.seek(impact + 3))
  const camera = lens(24)
  assert.ok(soundscape(p, camera, 24, true, impact - 4).dew > 0)
  assert.equal(soundscape(p, camera, 24, true, impact).dew, 0)
  assert.equal(soundscape(p, camera, 24, true, p.step).dew, 0)
  assert.equal(soundscape(p, camera, 24, false, impact - 4).dew, 0)
  const before = sample(night.seek(impact - 1))
  assert.equal(soundscape(before, camera, 24, true, impact - 4).dew, 0)
  const replay = sample(night.seek(impact))
  assert.ok(soundscape(replay, camera, 24, true, impact - 1).dew > 0)
})

test('the first leaf reversal follows the actual drop even when wind shifts the landing', () => {
  const night = new Night()
  const camera = lens(24)
  const calm = night.seek(52 * FPS).water.impact
  night.seek(39 * FPS)
  night.act('wind')
  const { impact, rebound } = night.seek(52 * FPS).water
  assert.notEqual(impact, calm)
  assert.ok(rebound > impact)
  assert.ok(night.seek(rebound - 1).water.speed < 0)
  const landed = sample(night.seek(rebound))
  assert.ok(landed.water.speed >= 0)
  const both = soundscape(landed, camera, 24, true, impact - 1)
  assert.ok(both.dew > both.recoil && both.recoil > 0)
  assert.equal(soundscape(landed, camera, 24, true, rebound).recoil, 0)
  assert.equal(soundscape(landed, camera, 24, false, impact - 1).recoil, 0)
})

test('each stereo channel fades from its own tail into the first sample after the overlap', () => {
  const channels = [1, -1].map((sign) => Float32Array.from({ length: 1000 }, (_, i) => sign * (i / 500 - 1)))
  const buffer = { sampleRate: 1000, length: 1000, numberOfChannels: 2, getChannelData: (i) => channels[i] }
  const start = joinLoop(buffer, 0.2) * buffer.sampleRate
  assert.equal(start, 200)
  for (const [i, channel] of channels.entries()) {
    assert.equal(Math.sign(channel[start]), i ? 1 : -1)
    assert.ok(Math.abs(channel[800] - channel[799]) < 0.003)
    assert.ok(Math.abs(channel[900]) < 1e-6, 'opposite signals cancel halfway through the crossfade')
    assert.ok(Math.abs(channel.at(-1) - channel[start]) < 0.01)
  }
})
