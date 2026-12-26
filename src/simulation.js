import { Euler, Quaternion, Vector3 } from 'three'

export const FPS = 60
export const END = 120
export const DEFAULT_SEED = 528
export const GRAINS = 28
export const TAU = Math.PI * 2
export const V = (x, y, z) => new Vector3(x, y, z)
export const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
export const mix = (a, b, k) => a + (b - a) * k
export function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

export function random(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

// Distances in centimetres. Local +Z follows the floral tube, +X points to the moth's tail.
export const flowers = [
  { id: 'first', base: V(-5.45, -1.2, 0), yaw: 0.57, tilt: 0.555, scale: 1, lag: 0 },
  { id: 'second', base: V(18.25, -6.15, -15.1), yaw: -0.84, tilt: 0.59, scale: 0.703, lag: 35 },
]
export const ANTHER = V(2.48, -0.77, 6.14)
export const STIGMA = V(0.21, 0.96, 7.24)
export const COAT = V(-0.275, -0.746, 0.18)
export const MOUTH = V(-1.35, -0.23, 0.055)
export const ANTHER_OFFSET = V(-0.024, 0.074, 0.109)
export const STIGMA_OFFSET = V(0.046, 0.071, 0.098)
export const NECTAR = V(0.15, -0.34, 0.36)
const landing = [-0.42, -2.14]
const poseRotation = (yaw, pitch = 0.1, bank = 0) =>
  new Quaternion().setFromEuler(new Euler(bank, yaw, pitch, 'YXZ'))
const worldPoint = (f, v) => v.clone().multiplyScalar(f.scale).applyQuaternion(f.q).add(f.pos)
export const inFlower = (f, v) => worldPoint(f, v.clone().multiplyScalar(f.core))
export const onMoth = (m, v) => v.clone().applyQuaternion(m.q).add(m.pos)
export const pollenPoint = (p, place) =>
  place === 'anther' ? p.flowers[0].anther : place === 'coat' ? onMoth(p.moth, COAT) : p.flowers[1].stigma

export function createWorld(seed = DEFAULT_SEED) {
  const rng = random(seed)
  const world = {
    seed,
    step: 0,
    lamp: 0.32,
    gustStep: -1e5,
    phaseOffset: rng() * TAU,
    delay: rng() * 1.5,
    state: 'patrol',
    since: 0,
    start: V(),
    rotation: poseRotation(0),
    target: 0,
    nectar: [1, 1],
    consumed: 0,
    walked: 0,
    pollen: Array.from({ length: GRAINS }, (_, i) => ({ id: i + 1, place: 'anther' })),
    events: [],
    signals: [0, 0],
  }
  return world
}

export function environment(w, t) {
  const dt = t - w.gustStep / FPS
  const gust = smooth(0, 0.42, dt) * (1 - smooth(0.55, 5.5, dt))
  const sunset = 1 - smooth(0, 68, t)
  const brightness = clamp(0.075 + 0.42 * sunset + w.lamp * 0.83)
  const wind = gust * (0.74 + 0.26 * Math.sin(dt * 6.6))
  return { gust, wind, sunset, brightness, lamp: w.lamp }
}

function plant(spec, t, env, nectar) {
  const age = t - spec.lag
  const sway = 0.018 * Math.sin(t * 0.82 - spec.lag) + env.wind * 0.15
  const flutter = 0.006 * Math.sin(1.58 * t + spec.lag) + env.gust * 0.04 * Math.sin(4.8 * t)
  const f = {
    id: spec.id,
    age,
    scale: spec.scale,
    open: smooth(15, 65, age),
    core: 0.53 + 0.47 * smooth(26, 59, age),
    pos: spec.base.clone().add(V(sway * 4.45, flutter * 1.22, sway * 0.94)),
    q: new Quaternion().setFromEuler(new Euler(-spec.tilt + flutter, spec.yaw + sway * 0.7, -sway, 'YXZ')),
  }
  f.anther = inFlower(f, ANTHER)
  f.stigma = inFlower(f, STIGMA)
  f.bead = 0.22 * Math.cbrt(nectar)
  f.nectar = inFlower(f, V(NECTAR.x, NECTAR.y, NECTAR.z + f.bead))
  return f
}

function patrol(w, t, env) {
  const a = w.phaseOffset + t * 0.52
  const k = smooth(13, 41, t)
  const pos = V(
    7.62 + 1.38 * Math.sin(a * 0.63) + env.wind * 2.8,
    4.03 + 1.03 * Math.sin(a + 0.34) + 0.27 * Math.sin(a * 3),
    5.5 + 0.68 * Math.cos(a * 0.8)
  )
  pos.lerp(
    V(
      9.65 + 1.26 * Math.cos(a * 0.64) + env.wind * 1.7,
      3.85 + 0.92 * Math.sin(a),
      -7.66 + 1.37 * Math.cos(a * 0.8)
    ),
    1 - k
  )
  return {
    pos,
    q: poseRotation(0.33 + 0.174 * Math.sin(a * 0.68), -0.08 + 0.135 * Math.cos(a), 0.16 * Math.sin(a)),
    reach: 0,
    support: 0,
  }
}

export function contact(f, i) {
  const q = poseRotation(landing[i], 0.12, -0.08)
  const pos = (i ? f.stigma : f.anther).clone().sub(COAT.clone().applyQuaternion(q))
  return { pos, q }
}

function motion(w, t, env, plants) {
  const i = w.target
  const f = plants[i]
  const dt = t - w.since / FPS
  const { pos, q } = contact(f, i)
  const air = patrol(w, t, env)
  let reach = 0,
    support = 0
  if (['leave', 'withdraw', 'cross'].includes(w.state)) support = w.startSupport * (1 - smooth(0, 0.71, dt))
  const hover = (x, y, z) => pos.add(V(x, y + 0.12 * Math.sin(t * 3.5), z))
  const fromStart = (u) => {
    pos.lerp(w.start, 1 - u)
    q.slerp(w.rotation, 1 - u)
  }
  switch (w.state) {
    case 'patrol':
      return air
    case 'withdraw':
    case 'leave': {
      const u = smooth(0, 3.8, dt)
      pos.copy(air.pos)
      q.copy(air.q)
      fromStart(u)
      pos.y += Math.sin(u * Math.PI) * 1.4
      pos.z += Math.sin(u * Math.PI) * 2.8
      reach = w.startReach * (1 - smooth(0, 1.5, dt))
      break
    }
    case 'cross': {
      const u = smooth(0, 11, dt)
      // A rising arc clears the tips of the near bloom, then turns towards the far one.
      hover(3.68, 2.86, 5.24)
      q.copy(poseRotation(-2.39, -0.12))
      fromStart(u)
      const arc = Math.sin(u * Math.PI)
      pos.add(V(1.78 * arc, 5 * arc, 7.2 * arc))
      q.multiply(poseRotation(-arc * 1.51, -0.21 * arc, 0.24 * arc))
      reach = w.startReach * (1 - smooth(0.25, 2.5, dt))
      break
    }
    case 'search': {
      const u = smooth(0, 6.5, dt)
      hover(1.52, 0.99, 2.4)
      q.copy(poseRotation(landing[i] + 0.23, 0.03, -0.05))
      fromStart(u)
      const circle = Math.sin(Math.PI * u)
      pos.add(V(0.62 * circle, (1.45 + 0.55 * Math.sin(dt * 2.2)) * circle, 1.29 * circle))
      break
    }
    case 'probe': {
      const u = smooth(0, 3.9, dt)
      fromStart(u)
      reach = smooth(0.1, 3.74, dt)
      support = smooth(1.35, 3.9, dt)
      break
    }
    case 'sip':
      reach = support = 1
      break
    case 'rest':
      return air
  }
  return { pos, q, reach, support }
}

export function sample(w, t = w.step / FPS) {
  const env = environment(w, t)
  const plants = flowers.map((f, i) => plant(f, t, env, w.nectar[i]))
  const moth = motion(w, t, env, plants)
  // A disturbed take-off can change the next destination while feet still touch the old bloom.
  moth.supportTarget = w.state === 'probe' || w.state === 'sip' ? w.target : w.supportTarget
  const mouth = onMoth(moth, MOUTH)
  const retracting = ['leave', 'cross', 'withdraw'].includes(w.state)
  const tip = retracting ? w.startTip : plants[w.target].nectar
  moth.tip = mouth
    .clone()
    .add(V(-0.25, -0.44, 0).applyQuaternion(moth.q))
    .lerp(tip, retracting ? moth.reach / (w.startReach || 1) : moth.reach)
  moth.mouth = mouth
  const crawl = 0.095 * (1 - env.gust) * smooth(-0.41, 0.24, Math.sin(0.74 * t + w.phaseOffset))
  const fireflies = [-1, 1].map((side) => {
    const a = t * 0.49 + side * 1.8 + w.phaseOffset
    const pulse = (0.5 + 0.5 * Math.sin(a * 3.92)) ** 4
    return {
      pos: V(
        (side < 0 ? -19.9 : 11.6) + 2.76 * Math.sin(a) + env.wind * 1.72,
        (side < 0 ? 1.5 : -5) + 1.75 * Math.sin(1.45 * a) + 0.18 * Math.cos(t * 2.42),
        2 + 1.63 * Math.cos(a * 0.62)
      ),
      yaw: side * 1.13 + 0.57 * Math.cos(a),
      glow: (0.28 + 0.72 * pulse) * (1 - smooth(0.39, 0.86, env.brightness)),
    }
  })
  return { t, env, flowers: plants, moth, fireflies, crawl, walked: w.walked + crawl * (t - w.step / FPS) }
}

function transition(w, state, p, target = w.target) {
  w.supportTarget = p.moth.supportTarget
  w.state = state
  w.target = target
  w.since = w.step
  w.start.copy(p.moth.pos)
  w.rotation.copy(p.moth.q)
  w.startReach = p.moth.reach
  w.startSupport = p.moth.support
  w.startTip = p.moth.tip
  w.events.push({ step: w.step, state, target })
}

export function applyInput(w, input) {
  if (input.type === 'wind') w.gustStep = w.step
  if (input.type === 'light') w.lamp = clamp(input.value)
}

export function tick(w) {
  if (w.step >= END * FPS) return
  w.step++
  const p = sample(w)
  const { moth, env } = p
  w.walked += p.crawl / FPS
  const i = w.target,
    f = p.flowers[i]
  const dt = (w.step - w.since) / FPS
  const toNectar = moth.tip.distanceTo(f.nectar)
  const toLanding = onMoth(moth, COAT).distanceTo(i ? f.stigma : f.anther)
  const conflict = env.gust > 0.56 || env.brightness > 0.735
  // Smell strengthens with the developing corolla. Airflow and light affect approach.
  p.flowers.forEach((flower, j) => {
    const scent = smooth(43, 72, flower.age - w.delay) * (0.8 + 0.2 * w.nectar[j])
    w.signals[j] = scent * (1 - 0.16 * smooth(0.48, 0.735, env.brightness)) * (1 - env.gust * 0.9)
  })
  if (conflict && ['search', 'probe', 'sip', 'cross'].includes(w.state)) {
    if (w.state === 'sip' && i === 1) transition(w, 'leave', p)
    else transition(w, 'withdraw', p, w.pollen[0].place === 'coat' ? 1 : i)
    return
  }
  switch (w.state) {
    case 'withdraw':
      if (dt >= 3.8) transition(w, 'patrol', p)
      break
    case 'patrol':
      if (w.signals[i] > 0.83 && !conflict) transition(w, 'search', p)
      break
    case 'search':
      if (dt >= 6.5 && toLanding < 3.4 && f.open > 0.93) transition(w, 'probe', p)
      break
    case 'probe':
      if (moth.reach > 0.99 && toNectar < 0.03 && toLanding < 0.001) {
        const from = i ? 'coat' : 'anther'
        const to = i ? 'stigma' : 'coat'
        for (const g of w.pollen) {
          if (g.place === from && g.id <= (i ? 12 : 19)) g.place = to
        }
        transition(w, 'sip', p)
      }
      break
    case 'sip':
      if (toNectar < 0.03 && toLanding < 0.001) {
        const amount = Math.min(w.nectar[i], 0.11 / FPS)
        w.nectar[i] -= amount
        w.consumed += amount
      }
      if (dt > 6.2 || w.nectar[i] <= 0) {
        if (!i) transition(w, 'cross', p, 1)
        else transition(w, 'leave', p)
      }
      break
    case 'cross':
      if (dt >= 11 && w.signals[1] > 0.65) transition(w, 'search', p)
      break
    case 'leave':
      if (dt >= 3.8) transition(w, 'rest', p)
      break
  }
}

// Interactive seeking replays just the fixed-step model, including interventions at their steps.
export class Night {
  constructor(seed = DEFAULT_SEED) {
    this.seed = seed
    this.world = createWorld(seed)
    this.inputs = []
    this.cursor = 0
  }
  act(type, value) {
    const step = this.world.step
    const last = this.inputs[this.cursor - 1]
    if (last?.step === step && last.type === type) this.cursor--
    this.inputs.length = this.cursor
    this.inputs.push({ step, type, value })
    applyInput(this.world, this.inputs[this.cursor++])
  }
  seek(step) {
    const end = clamp(Math.round(step), 0, END * FPS)
    if (end < this.world.step) {
      this.world = createWorld(this.seed)
      this.cursor = 0
    }
    while (this.world.step <= end) {
      while (this.inputs[this.cursor]?.step === this.world.step)
        applyInput(this.world, this.inputs[this.cursor++])
      if (this.world.step === end) break
      tick(this.world)
    }
    return this.world
  }
}
