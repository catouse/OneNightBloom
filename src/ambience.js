import { END, FPS, mix, smooth, V, wingPhase } from './anatomy.js'
import { Chorus } from './chorus.js'
import { createAcoustics, locate, sites } from './acoustics.js'
import { createBed, detail } from './beds.js'

const crossed = (step, before, after) => step != null && before < step && step <= after

// Keep the fast wing sound in real time. The visible stroke, load, bank
// and initial burst of a take-off shape its amplitude and speed.
export function flightSound(p, world, seconds) {
  const { state, since } = world
  const dt = p.t - since / FPS
  const { support, bank } = p.moth
  const departing = state === 'leave' || state === 'cross' || state === 'withdraw'
  const lift = departing ? smooth(0, 0.38, dt) * smooth(1.9, 0.46, dt) : 0
  const pursuit = state === 'search' || state === 'cross' ? smooth(0, 7, world.velocity.length()) : 0
  const hover = state === 'probe' ? smooth(0, 1.4, dt) : 0
  const beat = wingPhase(p.t) + (p.env.idle?.stroke ?? 0)
  const drift = 0.026 * Math.sin(4.1 * seconds) + 0.017 * Math.sin(6.31 * seconds + 0.4)
  const wind = p.t < END ? p.env.wind : 0
  const effort = 0.58 * lift + 0.2 * pursuit + 0.17 * hover + 0.14 * wind + 0.16 * Math.abs(bank)
  return {
    gain: 1 + effort + 0.11 * Math.cos(beat - 0.32),
    rate: 0.97 + 0.31 * effort + drift - 0.18 * support,
  }
}

export function soundscape(p, camera, focus, moving, fromStep) {
  const { sunset, lamp } = p.env
  // A gust still in progress on the last frame must not last all night.
  const gust = moving && p.t < END ? p.env.gust : 0
  const dark = 0.66 * (1 - sunset) + 0.34 * smooth(34, 119, p.t)
  const moth = locate(camera, p.moth.pos)
  // At macro distances a nearby moth can be well behind the microphone.
  const pickup = 0.16 + 0.84 * smooth(0.35, 0.98, -moth.direction.z)
  const close = smooth(40, 3, moth.distance)
  const air = (moving ? 1 : 0.53) * (0.72 + 0.28 * smooth(3, 23, focus / camera.zoom))
  const { impact, rebound, drops } = p.water
  // Only a step actually crossed during playback can sound the impact.
  const landed = moving && crossed(impact, fromStep, p.step)
  const sprung = moving && crossed(rebound, fromStep, p.step)
  const nearLeaf = smooth(41, 2, camera.position.distanceTo(drops[0].pos))
  return {
    dark,
    lamp,
    gust,
    moth: moving ? p.moth : null,
    air,
    garden: air * mix(0.38, 0.14, dark),
    grove: air * mix(0.18, 0.077, dark),
    night: air * mix(0.075, 0.28, dark),
    leaves: air * (0.11 + 0.46 * gust),
    wing: moving ? (0.045 + 0.36 * close) * pickup * (1 - 0.91 * p.moth.support) : 0,
    dew: landed ? 0.21 + 0.87 * nearLeaf : 0,
    recoil: sprung ? 0.035 + 0.23 * nearLeaf : 0,
  }
}

// A brush is audible only in a close-up looking at the opening seam.
export function petalBrush(p, camera, focus, fromStep) {
  const close = smooth(19, 7, focus / camera.zoom)
  if (!close) return
  for (const f of p.flowers) {
    const slip = f.canopy.slip
    if (!slip || !crossed(slip.step, fromStep, p.step)) continue
    const pos = slip.pos.clone().multiplyScalar(f.scale).applyQuaternion(f.q).add(f.pos)
    const { direction, distance } = locate(camera, pos)
    const weight = close * smooth(18, 6, distance) * smooth(0.62, 0.95, -direction.z)
    if (weight > 0.12) return { pos, gain: weight * (0.16 + slip.strain), offset: 1 + slip.step % 3 }
  }
}

// Only the continuous wing strokes loop. Absorb the encoder padding at the join.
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

export function createAmbience(invalidate, blades = []) {
  let context, master, ready, suspend, timer, scene, field
  let active = false
  const layers = new Map()
  const samples = new Map()
  const wings = V()
  const passing = V()
  const effects = new Set()
  const calling = new Map()
  let lastStep, lastBrush = -10, lastDrop = -10, lastRustle = -10, passStart = -10
  let nextPass = 13 + Math.random() * 16
  let lastDetail, nextDetail = 4 + Math.random() * 9
  const chorus = new Chorus(Math.random() * 0x100000000)

  function bed(site, buffer, pitch) {
    const input = context.createGain()
    input.gain.value = 0
    field.bed(input, sites[site])
    layers.set(site, { gain: input.gain, schedule: createBed(context, buffer, input, pitch) })
  }

  async function load(name) {
    const response = await fetch('/audio/' + name + '.mp3?v=3')
    if (!response.ok) throw new Error('Missing audio: ' + name)
    const buffer = await context.decodeAudioData(await response.arrayBuffer())
    if (name === 'air') {
      bed('ridge', buffer, 0.91)
      bed('wood', buffer, 1.04)
    } else if (name === 'garden') bed('shrub', buffer, 0.93)
    else if (name === 'grove') bed('fern', buffer, 1.02)
    else if (name === 'night') {
      bed('wall', buffer, 0.89)
      bed('palm', buffer, 1.03)
    } else if (name === 'leaves') bed('crown', buffer, 1)
    else if (name === 'wing') {
      const source = context.createBufferSource()
      const gain = context.createGain()
      gain.gain.value = 0
      source.loop = true
      const start = joinLoop(buffer, 0.55)
      source.buffer = buffer
      source.loopStart = start
      source.connect(gain)
      field.connect(source, gain, wings)
      source.start(0, start + Math.random() * (buffer.duration - start))
      layers.set(name, { gain: gain.gain, rate: source.playbackRate })
    } else {
      samples.set(name, buffer)
    }
    invalidate()
  }

  function level(name, value, fade) {
    const layer = layers.get(name)
    if (!layer || layer.level === value) return
    layer.gain.setTargetAtTime(value, context.currentTime, fade)
    layer.level = value
  }

  function playClip(name, gain, pos, offset = 0, duration, rate = 1, delay = 0) {
    const buffer = samples.get(name)
    if (!buffer) return
    const source = context.createBufferSource()
    const volume = context.createGain()
    source.buffer = buffer
    source.playbackRate.value = rate
    volume.gain.value = gain
    source.connect(volume)
    field.connect(source, volume, pos)
    const voice = { source, volume }
    if (name === 'dew' || (name === 'touches' && offset < 14)) {
      effects.add(voice)
      source.addEventListener('ended', () => effects.delete(voice), { once: true })
    }
    source.start(context.currentTime + delay, offset, duration)
    return voice
  }

  function releaseEffects() {
    const now = context.currentTime
    for (const { source, volume } of effects) {
      volume.gain.setTargetAtTime(0, now, 0.012)
      source.stop(now + 0.08)
    }
    effects.clear()
    lastBrush = lastDrop = lastRustle = -10
  }

  // Keep wildlife audible in a stationary view without redrawing WebGL.
  function listen() {
    if (!scene || context.state !== 'running') return
    const now = context.currentTime
    for (const layer of layers.values()) layer.schedule?.(now)
    const { levels, calls } = chorus.update(now, scene)
    level('ridge', scene.air * 0.17, 0.6)
    level('wood', scene.air * 0.16, 0.65)
    level('shrub', scene.garden * levels.shrub, levels.shrub < 0.12 ? 0.05 : 0.32)
    level('fern', scene.grove * levels.fern, levels.fern < 0.12 ? 0.05 : 0.32)
    level('wall', scene.night * levels.wall, 0.43)
    level('palm', scene.night * levels.palm * 0.83, 0.58)
    for (const [site, voice] of calling) {
      if (chorus.quiet(site, now)) {
        voice.volume.gain.setTargetAtTime(0, now, 0.022)
        calling.delete(site)
      }
    }
    for (const { site, gain, offset, rate } of calls) {
      const voice = playClip('calls', scene.air * gain, sites[site], offset, 1, rate)
      if (voice) {
        calling.set(site, voice)
        voice.source.addEventListener('ended', () => {
          if (calling.get(site) === voice) calling.delete(site)
        }, { once: true })
      }
    }
    if (now >= nextDetail) {
      const sound = detail(lastDetail, scene.dark)
      if (!calls.length && scene.gust < 0.45) {
        playClip('touches', scene.air * sound.gain, sites[sound.site], sound.offset, 1, sound.rate)
        lastDetail = sound.offset
      }
      nextDetail = now + sound.interval
    }
  }

  async function play() {
    clearTimeout(suspend)
    active = true
    if (!context) {
      context = new AudioContext()
      master = context.createGain()
      master.gain.value = 0
      master.connect(context.destination)
      field = createAcoustics(context, master, blades)
    }
    if (!ready) {
      const tracks = ['air', 'garden', 'grove', 'night', 'leaves', 'wing', 'dew', 'calls', 'touches']
      ready = Promise.allSettled(tracks.map(load))
    }
    // Compensate for the distance loss of the new point and canopy sources.
    master.gain.setTargetAtTime(1.64, context.currentTime, 0.13)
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
    active = false
    if (!context) return
    releaseEffects()
    clearInterval(timer)
    timer = null
    scene = null
    clearTimeout(suspend)
    master.gain.setTargetAtTime(0, context.currentTime, 0.014)
    if (hidden) {
      master.gain.value = 0
      context.suspend()
    } else suspend = setTimeout(() => context.suspend(), 100)
  }

  function update(p, camera, focus, moving, fromStep, world) {
    if (!active || context.state !== 'running') return
    const now = context.currentTime
    if (!moving || fromStep !== lastStep) releaseEffects()
    if (lastStep != null && fromStep !== lastStep) chorus.clear()
    lastStep = p.step
    if (moving && now >= nextPass && (!p.env.gust || p.t === END)) {
      passStart = now
      nextPass = now + 24 + Math.random() * 32
      passing.set(-21, 5, 16)
      playClip('touches', 0.12, passing, 12, 2)
    }
    const u = (now - passStart) / 2
    if (u < 1) passing.set(-21 + 45 * u, 5 + 3 * Math.sin(4 * u), 16 - 8 * u)
    wings.copy(p.moth.pos)
    field.update(camera, p.flowers)
    scene = soundscape(p, camera, focus, moving, fromStep)
    if (!timer) {
      listen()
      timer = setInterval(listen, 140)
    }
    level('crown', scene.leaves, 0.1)
    const flight = flightSound(p, world, now)
    level('wing', scene.wing * flight.gain, 0.043)
    layers.get('wing')?.rate.setTargetAtTime(flight.rate, now, 0.073)
    if (!moving || p.step === fromStep) return

    // The wave reaches the crown, the shrub and then the foreground leaf.
    const gust = world.gustStep
    if (crossed(gust + Math.round(0.23 * FPS), fromStep, p.step)) {
      chorus.startle('shrub', now, 3.3)
      playClip('touches', scene.air * 0.35, sites.shrub, 4 + 2 * (gust % 2), 2, 0.9 + 0.17 * p.env.wind)
      lastRustle = now
    }
    // Keep a short gap if a fast time-lapse crosses both events in one frame.
    if (crossed(gust + Math.round(0.71 * FPS), fromStep, p.step)) {
      const delay = Math.max(0, lastRustle + 0.18 - now)
      chorus.startle('stem', now + delay, 5.8)
      playClip('touches', 0.29 + 0.13 * p.env.wind, field.foreground, 8 + 2 * (gust % 2), 2, 1, delay)
    }
    if (scene.dew) {
      playClip('dew', scene.dew, p.water.drops[0].pos.clone())
      lastDrop = now
    }
    if (scene.recoil)
      playClip('touches', scene.recoil, p.water.drops[0].pos.clone(), 0, 1, 1, Math.max(0, lastDrop + 0.09 - now))
    if (now - lastBrush > 1.8) {
      const brush = petalBrush(p, camera, focus, fromStep)
      if (brush) {
        playClip('touches', brush.gain, brush.pos, brush.offset, 1, 0.91 + Math.random() * 0.16)
        lastBrush = now
      }
    }
  }

  return { play, stop, update }
}
