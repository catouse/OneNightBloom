import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { FPS, Night, sample } from '../src/simulation.js'
import { joinLoop, soundscape } from '../src/ambience.js'

function lens(z) {
  const camera = new PerspectiveCamera()
  camera.position.z = z
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()
  return camera
}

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

test('wings follow the lens, get louder up close and soften when the moth lands', () => {
  const p = sample(new Night().world)
  p.moth.pos.set(1, 0, 0)
  const near = soundscape(p, lens(5), 5, true, 0)
  const far = soundscape(p, lens(45), 45, true, 0)
  const reverse = soundscape(p, lens(-5), 5, true, 0)
  assert.ok(near.direction > 0 && reverse.direction < 0)
  assert.ok(near.wing > far.wing && near.garden < far.garden)
  const away = lens(5)
  away.lookAt(0, 0, 10)
  away.updateMatrixWorld()
  assert.ok(soundscape(p, away, 5, true, 0).wing < near.wing / 3)
  p.moth.support = 1
  assert.ok(soundscape(p, lens(5), 5, true, 0).wing < near.wing)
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
