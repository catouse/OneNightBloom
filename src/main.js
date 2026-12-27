import * as T from 'three'
import { courtyard, overhang } from './courtyard.js'
import { createOptics, lighting } from './optics.js'
import { shutter } from './shutter.js'
import { createMoth, createPollen } from './moth.js'
import { createGarden } from './garden.js'
import { createFlower } from './flower.js'
import { Night, sample, DEFAULT_SEED, FPS, END, GRAINS, clamp } from './simulation.js'
import { Viewer } from './camera.js'
import { setupUI } from './interface.js'
import { IdleMotion, atRest } from './idle.js'
import { createAmbience } from './ambience.js'

const canvas = document.querySelector('#world')
const loading = document.querySelector('#loading')
const params = new URLSearchParams(location.search)
const seed = Number(params.get('seed')) || DEFAULT_SEED
let night = new Night(seed)

async function prepare() {
  const loader = new T.TextureLoader()
  const maps = {}
  await Promise.all(
    ['garden', 'leaf', 'silk', 'wings', 'moss', 'fur', 'pollen'].map(async (name) => {
      const tex = await loader.loadAsync('/textures/' + name + '.webp')
      tex.colorSpace = T.SRGBColorSpace
      tex.anisotropy = 4
      if (name === 'wings' || name === 'leaf') {
        // Preserve holes in the wing outline and leaf margins for picking.
        const mask = document.createElement('canvas')
        mask.width = mask.height = 192
        const ctx = mask.getContext('2d')
        ctx.drawImage(tex.image, 0, 0, 192, 192)
        tex.userData.mask = ctx.getImageData(0, 0, 192, 192)
      }
      maps[name] = tex
    })
  )
  return maps
}

function run(maps) {
  maps.field = courtyard(maps.garden)
  const optics = createOptics(canvas, maps.field)
  const scene = new T.Scene()
  const lights = lighting(scene, maps.field, overhang(maps.leaf))
  const flowers = [false, true].map((second) => createFlower(scene, maps, second, seed, optics.dew))
  const exposure = shutter(flowers, optics.capture)
  const garden = createGarden(scene, maps.leaf, seed, optics.dew, maps.moss)
  const moth = createMoth(scene, maps, seed, flowers)
  const pollen = createPollen(scene, seed, optics.dew)
  const modes = [
    'home',
    'first',
    'second',
    'moth',
    'scent',
    'core',
    'secondCore',
    'pollen',
    'beetle',
    'eye',
    'farEye',
    'dew',
    'drop',
    'firefly0',
    'firefly1',
  ]
  const mode = modes.includes(params.get('view')) ? params.get('view') : 'home'
  const initial = { home: 0, pollen: 69, scent: 59, drop: 34, second: 85, secondCore: 103 }
  let t = params.has('t') ? clamp(Number(params.get('t')) || 0, 0, END) : (initial[mode] ?? 50)
  const grain = clamp(Math.trunc(Number(params.get('grain')) || 1), 1, GRAINS) - 1
  const direct = modes.includes(params.get('view')) || params.has('t')
  const playing = direct && !params.has('pause') && t < END
  const state = { grain, playing, scrubbing: false, rate: 1, mode }
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let idle = new IdleMotion()
  let last = 0,
    nextIdle = 0,
    pending = false,
    resized = true
  const viewer = new Viewer(canvas, scene, garden, invalidate, select, flowers)
  const ambience = createAmbience(invalidate, garden.blades)

  function invalidate() {
    nextIdle = 0
    queue()
  }
  function queue() {
    if (!pending && !document.hidden) {
      pending = true
      requestAnimationFrame(frame)
    }
  }
  function seek(time, manual = false) {
    t = clamp(time, 0, END)
    idle = new IdleMotion()
    const hiddenSubject =
      (state.mode === 'pollen' && t < 49) ||
      (state.mode === 'drop' && t < 25) ||
      (state.mode === 'core' && t < 30) ||
      (state.mode === 'secondCore' && t < 65)
    if (manual && hiddenSubject) select('home')
    last = 0
    invalidate()
  }
  function select(mode, fromVisit = false, grain = 0) {
    if (fromVisit && mode in initial && mode !== 'home') {
      seek(initial[mode])
      state.playing = true
    }
    if (mode !== 'manual' && (mode !== state.mode || mode === 'dew' || state.grain !== grain)) {
      viewer.go(mode, false, state.rate, grain)
    }
    state.grain = grain
    state.mode = mode
    invalidate()
  }
  function start() {
    state.playing = true
    night = new Night(seed)
    select('home')
    seek(0)
  }
  const ui = setupUI({
    ambience,
    toggle() {
      if (t >= END) return start()
      state.playing = !state.playing
      last = 0
      invalidate()
    },
    select,
    start,
    seek,
    speed(rate) {
      state.rate = rate
      invalidate()
    },
    scrub(hold) {
      state.scrubbing = hold
      last = 0
      invalidate()
    },
    input(type, value) {
      night.act(type, value)
      invalidate()
      return state.playing
    },
  })
  let measure
  if (params.has('stats')) {
    const hud = document.createElement('output')
    hud.style =
      'position:absolute;top:104px;right:14px;padding:5px;background:#000c;font:12px monospace;white-space:pre;pointer-events:none;'
    document.body.appendChild(hud)
    const samples = new Map()
    let previous
    measure = (ms, mode, step) => {
      // Attribute an interval to the preceding render. Hold the first two
      // seconds per shot so that repeated runs are directly comparable.
      if (ms && previous) {
        const { key, start } = previous
        if (!samples.has(key)) samples.set(key, { start, total: 0, frames: [] })
        const row = samples.get(key)
        if (row.total < 2000) {
          row.total += ms
          row.frames.push(ms)
          row.end = step
          const lines = [
            innerWidth + '×' + innerHeight + ' / ' + canvas.width + '×' + canvas.height + ' · seed ' + seed,
          ]
          for (const [tag, s] of samples) {
            const sorted = s.frames.slice().sort((a, b) => a - b)
            const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]
            lines.push(
              tag + ' ' + s.start + '–' + s.end + ' · ' + s.frames.length + ' f · P95 ' + p95.toFixed(1) + ' ms'
            )
          }
          hud.textContent = lines.join('\n')
        }
      }
      previous = { key: mode, start: step }
    }
  }
  function frame(now) {
    pending = false
    if (document.hidden) return
    if (now + 0.5 < nextIdle) return queue()
    const elapsed = last ? now - last : 0
    const dt = Math.min(elapsed * 0.001, 0.15)
    last = now
    if (resized) {
      viewer.resize()
      optics.resize(canvas.clientWidth, canvas.clientHeight)
      resized = false
    }
    const running = state.playing && !state.scrubbing
    const waiting = atRest(t, state) && !reducedMotion.matches
    const motion = idle.update(running || waiting ? dt : 0, waiting)
    const fromStep = Math.floor(t * FPS)
    if (running) t = Math.min(END, t + dt * state.rate)
    if (t >= END) state.playing = false
    const w = night.seek(Math.floor(t * FPS))
    const p = sample(w, t, motion)
    const rate = state.playing && !state.scrubbing && dt ? state.rate : 0
    const trails = exposure(p, w, rate)
    flowers.forEach((f, i) => f.update(p.flowers[i], p.env))
    garden.update(p, canvas.height, state.mode === 'scent')
    moth.update(p, w, waiting ? 1 : rate)
    const shot = viewer.update(p, w, dt)
    ambience.update(p, viewer.camera, shot.focus, running || waiting, fromStep, w)
    moth.detail(viewer.camera)
    pollen(p, w, state.grain, viewer.camera)
    flowers.forEach((f) => f.detail(viewer.camera))
    lights(viewer.camera, p.env, p.t)
    if (!loading.hidden) optics.prepare(scene, viewer.camera, exposure.layer)
    optics.draw(scene, viewer.camera, shot.focus, shot.spread, p.t, shot.moving ? null : trails)
    ui.update(p, w, state, shot)
    if (!loading.hidden) {
      loading.hidden = true
      // Texture uploads and shader compilation precede the first visible frame.
      last = 0
    }
    if (measure) {
      let tag = state.mode
      if (shot.moving) tag = 'transition'
      else if (waiting) tag = t === 0 ? 'opening' : 'ending'
      else if (w.step - w.gustStep < 5.5 * FPS) tag = 'wind'
      measure(elapsed, tag, w.step)
    }
    if (running || shot.moving) invalidate()
    else if (waiting) {
      // Pace background motion at 30 Hz. Interaction always bypasses the cap.
      nextIdle = Math.max(now, (nextIdle || now) + 1000 / 30)
      queue()
    } else last = 0
  }
  reducedMotion.addEventListener('change', invalidate)
  window.addEventListener('resize', () => {
    resized = true
    invalidate()
  })
  document.addEventListener('visibilitychange', () => {
    last = 0
    invalidate()
  })
  viewer.go(mode, true, 1, grain)
}

try {
  run(await prepare())
} catch (err) {
  console.error(err)
  loading.querySelector('span').textContent = canvas.getContext('webgl2')
    ? '庭院载入失败，请刷新重试'
    : '请使用支持 WebGL 2 的浏览器'
}
