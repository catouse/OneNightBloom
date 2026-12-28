import { test } from 'node:test'
import assert from 'node:assert/strict'
import { random } from '../src/anatomy.js'
import { sites } from '../src/acoustics.js'
import { createBed, detail, passage } from '../src/beds.js'

test('each habitat overlaps different excerpts for five minutes without reaching a file boundary', () => {
  const rand = random(528)
  for (const [duration, pitch] of [[10.39, 1], [24.1, 1.04], [29.2, 0.89]]) {
    let last
    const offsets = new Set()
    for (let now = 0; now < 300; now += 0.14) {
      if (last && last.next > now + 0.65) continue
      const part = passage(duration, pitch, now, last, rand)
      assert.ok(part.offset > 0 && part.offset + part.span * part.rate < duration)
      assert.ok(part.attack + part.fade < part.span)
      assert.ok(part.start >= now && part.next > part.start)
      if (last) {
        assert.equal(part.start, last.next)
        assert.equal(part.attack, last.fade)
        assert.ok(Math.abs(last.fraction - part.fraction) > 0.22)
      }
      offsets.add(part.offset.toFixed(3))
      last = part
    }
    assert.ok(offsets.size > 35)
    const late = passage(duration, pitch, 360, last, rand)
    assert.equal(late.start, 360)
    assert.ok(late.attack > 0 && late.attack < last.fade)
  }
})

test('a habitat schedules one equal-power handoff and retires the outgoing envelope', () => {
  const clips = []
  const output = {}
  const context = {
    createBufferSource() {
      const clip = {
        playbackRate: {},
        connect(envelope) { return (this.envelope = envelope) },
        start(time) { this.startTime = time },
        stop(time) { this.stopTime = time },
      }
      clips.push(clip)
      return clip
    },
    createGain() {
      const curves = []
      return {
        curves,
        gain: { setValueCurveAtTime: (...args) => curves.push(args) },
        connect(target) { this.target = target },
        disconnect() { this.target = null },
      }
    },
  }
  const tick = createBed(context, { duration: 24 }, output, 1)
  tick(0)
  const first = clips[0]
  const [fall, join, fade] = first.envelope.curves[1]
  tick(join - 0.7)
  assert.equal(clips.length, 1)
  tick(join - 0.5)
  tick(join)
  assert.equal(clips.length, 2)
  const [rise, at, attack] = clips[1].envelope.curves[0]
  assert.equal(clips[1].startTime, join)
  assert.equal(at, join)
  assert.equal(attack, fade)
  assert.ok(Math.abs(first.stopTime - join - fade) < 1e-9)
  assert.ok(rise.every((value, i) => Math.abs(value ** 2 + fall[i] ** 2 - 1) < 1e-6))
  first.onended()
  assert.equal(first.envelope.target, null)
  assert.equal(clips[1].envelope.target, output)
})

test('offscreen twigs, leaves and drips have space between them and never substitute for the tracked drop', () => {
  const rand = random(435)
  const heard = new Set()
  let previous
  for (let i = 0; i < 200; i++) {
    const sound = detail(previous, i / 200, rand)
    assert.ok(sites[sound.site])
    assert.ok(sound.interval >= 7 && sound.interval <= 24)
    assert.notEqual(sound.offset, previous)
    heard.add(sound.offset)
    previous = sound.offset
  }
  assert.deepEqual([...heard].sort(), [14, 15, 16, 17, 18, 19, 20])
})
