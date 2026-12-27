import { clamp, smooth } from './anatomy.js'

// In camera space +X is right and -Z points down the lens.
function locate(camera, pos) {
  const local = pos.clone().applyMatrix4(camera.matrixWorldInverse)
  const distance = Math.max(2, local.length())
  return { distance, pan: clamp((1.6 * local.x) / distance, -0.78, 0.78), forward: -local.z / distance }
}

export function soundscape(p, camera, focus, moving, fromStep) {
  const { sunset, gust } = p.env
  const moth = locate(camera, p.moth.pos)
  // At macro distances a nearby moth can be well behind the microphone.
  const pickup = 0.16 + 0.84 * smooth(0.35, 0.98, moth.forward)
  const close = smooth(40, 3, moth.distance)
  const air = (moving ? 1 : 0.53) * (0.72 + 0.28 * smooth(3, 23, focus / camera.zoom))
  const { impact, drops } = p.water
  // Only a step actually crossed during playback can sound the impact.
  const drop = moving && impact !== null && fromStep < impact && impact <= p.step && locate(camera, drops[0].pos)
  return {
    garden: air * (0.17 + 0.31 * sunset),
    night: air * (0.06 + 0.35 * (1 - sunset)),
    leaves: air * (0.093 + (moving ? 0.42 * gust : 0)),
    wing: moving ? (0.054 + 0.24 * close) * pickup * (1 - 0.78 * p.moth.support) : 0,
    direction: moth.pan,
    dew: drop ? 0.13 + 0.54 * smooth(41, 2, drop.distance) : 0,
    dropPan: drop ? drop.pan : 0,
  }
}

// Crossfade the decoded ends once, so the loop also absorbs encoder padding.
// The four different periods run in real seconds at every time-lapse speed.
export function joinLoop(buffer, seconds) {
  const count = Math.min(Math.round(seconds * buffer.sampleRate), Math.floor(buffer.length / 2))
  if (!count) return 0
  // Rotate the pair of gains by a fixed angle per sample, keeping their
  // squared sum at one without evaluating two trig functions per frame.
  const angle = Math.PI / (2 * count)
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const samples = buffer.getChannelData(c)
    let fadeOut = 1
    let fadeIn = 0
    for (let i = 0; i < count; i++) {
      const j = buffer.length - count + i
      samples[j] = samples[j] * fadeOut + samples[i] * fadeIn
      const nextOut = fadeOut * cos - fadeIn * sin
      fadeIn = fadeIn * cos + fadeOut * sin
      fadeOut = nextOut
    }
  }
  return count / buffer.sampleRate
}

export function createAmbience(invalidate) {
  let context, master, ready, suspend, drop
  const layers = new Map()

  async function load(name, overlap) {
    const response = await fetch('/audio/' + name + '.mp3')
    if (!response.ok) throw new Error('Missing audio: ' + name)
    const buffer = await context.decodeAudioData(await response.arrayBuffer())
    if (name === 'dew') {
      drop = buffer
      return
    }
    const source = context.createBufferSource()
    const gain = context.createGain()
    gain.gain.value = 0
    source.loop = true
    const start = joinLoop(buffer, overlap)
    source.buffer = buffer
    source.loopStart = start
    source.connect(gain)
    const panner = name === 'wing' ? context.createStereoPanner() : null
    if (panner) gain.connect(panner).connect(master)
    else gain.connect(master)
    source.start(0, start)
    layers.set(name, { gain: gain.gain, pan: panner?.pan })
    invalidate()
  }

  async function play() {
    clearTimeout(suspend)
    if (!context) {
      context = new AudioContext()
      master = context.createGain()
      master.gain.value = 0
      master.connect(context.destination)
    }
    if (!ready) {
      ready = Promise.allSettled([
        load('garden', 2.6),
        load('night', 1.9),
        load('leaves', 1.1),
        load('wing', 0.55),
        load('dew'),
      ])
    }
    master.gain.setTargetAtTime(1, context.currentTime, 0.13)
    // Resume inside the gesture, before fetching or decoding finishes.
    await context.resume()
    await ready
    if (!layers.size) {
      ready = null
      throw new Error('No ambience available')
    }
    invalidate()
  }

  function stop(hidden = false) {
    if (!context) return
    clearTimeout(suspend)
    master.gain.setTargetAtTime(0, context.currentTime, 0.014)
    if (hidden) {
      master.gain.value = 0
      context.suspend()
    } else suspend = setTimeout(() => context.suspend(), 100)
  }

  function update(p, camera, focus, moving, fromStep) {
    if (!context || context.state !== 'running') return
    const mix = soundscape(p, camera, focus, moving, fromStep)
    const now = context.currentTime
    for (const [name, layer] of layers) {
      if (layer.level !== mix[name]) {
        layer.gain.setTargetAtTime(mix[name], now, name === 'garden' || name === 'night' ? 0.26 : 0.08)
        layer.level = mix[name]
      }
      if (layer.pan) layer.pan.setTargetAtTime(mix.direction, now, 0.06)
    }
    if (mix.dew && drop) {
      const hit = context.createBufferSource()
      const level = context.createGain()
      const stereo = context.createStereoPanner()
      hit.buffer = drop
      level.gain.value = mix.dew
      stereo.pan.value = mix.dropPan
      hit.connect(level).connect(stereo).connect(master)
      hit.start()
    }
  }

  return { play, stop, update }
}
