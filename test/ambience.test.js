import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Object3D, PerspectiveCamera } from 'three'
import { END, FPS, Night, sample, V } from '../src/simulation.js'
import { flightSound, joinLoop, petalBrush, soundscape } from '../src/ambience.js'
import { framing } from '../src/camera.js'
import { Chorus } from '../src/chorus.js'
import { leafScreen, locate, sites } from '../src/acoustics.js'

function lens(z) {
  const camera = new PerspectiveCamera()
  camera.position.z = z
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  return camera
}

test('a held clock still has swells, quiet gaps and more frog calls at night', () => {
  function count(dark, disturbance) {
    const group = new Chorus(528)
    let high = 0, low = 1, frogs = 0
    const songs = new Set()
    for (let i = 0; i < 3000; i++) {
      const { calls, insects } = group.update(i / 5, dark, disturbance)
      high = Math.max(insects, high)
      low = Math.min(insects, low)
      for (const note of calls) {
        assert.ok(note.offset >= 0 && note.offset < 14)
        songs.add(note.offset)
        if (note.offset >= 4) frogs++
      }
    }
    assert.ok(low < 0.25 && high > 0.5)
    return { frogs, songs }
  }
  const late = count(1, 0)
  assert.equal(late.songs.size, 14)
  assert.ok(late.frogs > 4 * count(0, 0).frogs)
  assert.ok(late.frogs > count(1, 1).frogs)
})

test('a frog may get one quieter reply across the garden but missed calls never pile up', () => {
  const group = new Chorus(124)
  let heard = 0
  for (let i = 0; i < 1800; i++) {
    const now = i / 10
    const { calls } = group.update(now, 1, 0)
    if (!group.reply || !calls.some((c) => c.offset >= 4)) continue
    const first = calls.find((c) => c.offset >= 4)
    const { at } = group.reply
    assert.ok(at > now + 0.8 && at < now + 2.4)
    const second = group.update(at, 1, 0).calls.find((c) => c.offset >= 4)
    if (second) {
      assert.notEqual(first.site, second.site)
      assert.ok(second.gain < first.gain)
      heard++
    } else assert.ok(at > group.hush && at < group.hush + group.duration)
    assert.equal(group.reply, null)
    assert.equal(group.update(at, 1, 0).calls.length, 0)
    i = Math.ceil(at * 10)
  }
  assert.ok(heard > 3)
  assert.ok(group.update(3600, 1, 0).calls.length <= 2)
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
  assert.equal(waiting.disturbance, calm.disturbance)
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
