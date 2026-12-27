import { Euler, Quaternion } from 'three'
import {
  V,
  FPS,
  END,
  DEFAULT_SEED,
  TAU,
  NECTAR,
  COAT,
  ANTHER,
  STIGMA,
  flowers,
  landing,
  random,
  clamp,
  smooth,
  inFlower,
  onMoth,
  poseRotation,
  plantAt,
} from './anatomy.js'
import { breeze, disperse, smell } from './scent.js'
import { dewPair, advanceWater, restingWater } from './dew.js'
import { canopy, bendPetals, neckLift, neckLean } from './petals.js'
import { brush, carry, pollenPatch } from './pollen.js'
import { probe, extension } from './proboscis.js'
export { pollenPoint } from './pollen.js'
export * from './anatomy.js'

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
    pollen: pollenPatch(seed),
    blooms: [canopy(seed), canopy(seed + 500)],
    perch: 0,
    events: [],
    signals: [0, 0],
    bias: [0, 0],
    velocity: V(),
    casting: false,
    lastTrace: 0,
    visited: -1,
    learned: -1,
    plumes: [[], []],
  }
  world.water = dewPair(world.blooms[0])
  advanceWater(world, sample(world))
  return world
}

export function environment(w, t) {
  const dt = t - w.gustStep / FPS
  const gust = smooth(0, 0.42, dt) * (1 - smooth(0.55, 5.5, dt))
  const sunset = 1 - smooth(0, 68, t)
  const brightness = clamp(0.075 + 0.42 * sunset + w.lamp * 0.83)
  const wind = gust * (0.74 + 0.26 * Math.sin(dt * 6.6))
  return { gust, wind, sunset, brightness, lamp: w.lamp, air: breeze(t, w.phaseOffset, wind) }
}

function plant(spec, t, env, nectar, canopy, idle) {
  const age = t - spec.lag
  let sway = 0.018 * Math.sin(t * 0.82 - spec.lag) + env.wind * 0.15
  let flutter = 0.006 * Math.sin(1.58 * t + spec.lag) + env.gust * 0.04 * Math.sin(4.8 * t)
  if (idle) {
    sway += 0.021 * (spec.lag ? idle.ripple : idle.sway)
    flutter += 0.006 * (spec.lag ? idle.sway : idle.ripple)
  }
  // As tissue extends, its longer lever bends the neck towards the ground.
  const lift = neckLift(canopy, age) * spec.scale
  const yaw = spec.yaw + sway * 0.7 + neckLean(canopy, age) * spec.scale
  const f = {
    id: spec.id,
    canopy,
    age,
    scale: spec.scale,
    open: smooth(15, 65, age),
    core: 0.53 + 0.47 * smooth(26, 59, age),
    pos: spec.base.clone().add(V(sway * 4.45, flutter * 1.22, sway * 0.94)),
    q: new Quaternion().setFromEuler(new Euler(-spec.tilt - lift + flutter, yaw, -sway, 'YXZ')),
  }
  f.anther = inFlower(f, ANTHER)
  f.stigma = inFlower(f, STIGMA)
  f.bead = 0.22 * Math.cbrt(nectar)
  f.nectar = inFlower(f, V(NECTAR.x, NECTAR.y, NECTAR.z + f.bead))
  return f
}

function patrol(w, t, env) {
  const a = w.phaseOffset + t * 0.52 + 0.42 * (env.idle?.ripple ?? 0)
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
  if (env.idle) {
    const { seconds, weight, sway, hover, ripple } = env.idle
    // At dusk the far arc passes behind the bud, visible even in portrait.
    const arc = 0.73 * seconds + 0.28 * Math.sin(1.13 * seconds)
    const pass = (1 - k) * weight * smooth(0, 0.86, 0.5 - 0.5 * Math.cos(arc))
    pos.lerp(V(2.05, 4.34 + 0.86 * Math.sin(arc), -6.4), pass)
    pos.add(V(0.55 * sway, 0.38 * hover, 0.29 * ripple))
  }
  return {
    pos,
    q: poseRotation(0.33 + 0.174 * Math.sin(a * 0.68), -0.08 + 0.135 * Math.cos(a), 0.16 * Math.sin(a)),
    reach: 0,
    support: 0,
  }
}

export function contact(f, i, yaw = 0) {
  const q = poseRotation(landing[i] + yaw, 0.12, -0.08)
  const pos = (i ? f.stigma : f.anther).clone().sub(COAT.clone().applyQuaternion(q))
  return { pos, q }
}

function motion(w, t, env, plants) {
  const i = w.target
  const f = plants[i]
  const dt = t - w.since / FPS
  const brushAngle = w.state === 'sip' ? 0.064 * Math.sin(2.26 * dt) : 0
  const { pos, q } = contact(f, i, w.perch + brushAngle)
  const air = patrol(w, t, env)
  let reach = 0,
    support = 0
  if (['leave', 'withdraw', 'cross'].includes(w.state)) {
    // Pull the shaft clear of the stamens as the feet unload. The last
    // tight turn takes longer to settle between the palps in flight.
    const grip = 1 - smooth(0, 0.71, dt)
    support = w.startSupport * grip
    reach = w.startReach * (0.85 * grip + 0.15 * (1 - smooth(0.3, 1.5, dt)))
  }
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
      if (w.state === 'withdraw' && w.target === 1 && w.start.x > 12) {
        pos.add(V(4.1 + env.wind, 3.45, 5.6))
        q.copy(poseRotation(-2.39, -0.12))
      } else {
        pos.copy(air.pos)
        q.copy(air.q)
      }
      fromStart(u)
      pos.y += Math.sin(u * Math.PI) * 1.4
      pos.z += Math.sin(u * Math.PI) * 2.8
      break
    }
    case 'cross':
    case 'search':
      pos.copy(w.flight).addScaledVector(w.velocity, t - w.step / FPS)
      q.copy(w.heading)
      break
    case 'probe': {
      const u = smooth(0, 3.9, dt)
      fromStart(u)
      reach = extension(dt, w.phaseOffset + i)
      support = smooth(1.35, 3.9, dt)
      break
    }
    case 'sip': {
      // Rock along the supporting organ as the legs shift their weight.
      const stroke = smooth(0.7, 1.8, dt) * Math.sin(2.05 * dt + w.phaseOffset)
      pos.addScaledVector(V(1, -0.04, i ? 0 : -0.22).applyQuaternion(f.q), stroke * 0.073)
      reach = support = 1
      break
    }
    case 'rest':
      return air
  }
  return { pos, q, reach, support }
}

export function sample(w, t = w.step / FPS, idle) {
  const env = environment(w, t)
  if (idle) env.idle = idle
  // Keep the supporting flower fixed if the night ends during a late visit.
  const sway = w.state === 'patrol' || w.state === 'rest' ? idle : undefined
  const plants = flowers.map((f, i) => plant(f, t, env, w.nectar[i], w.blooms[i], sway))
  const moth = motion(w, t, env, plants)
  // A disturbed take-off can change the next destination while feet still touch the old bloom.
  moth.bank = V(0, 1, 0).applyQuaternion(moth.q).z
  moth.supportTarget = w.state === 'probe' || w.state === 'sip' ? w.target : w.supportTarget
  const water = idle ? restingWater(w.water, plants[0], t, env) : w.water
  plants[0].water = water
  plants[0].pollen = plants[1].pollen = w.pollen
  if (moth.supportTarget != null && moth.support > 0.35) plants[moth.supportTarget].visitor = moth
  probe(moth, w, plants[w.target].nectar, t)
  if (idle) moth.feel += 0.6 * idle.ripple
  const crawl = 0.095 * (1 - env.gust) * smooth(-0.41, 0.24, Math.sin(0.74 * t + w.phaseOffset))
  function lantern(side, time) {
    const a = time * 0.49 + side * 1.8 + w.phaseOffset
    const pulse = (0.5 + 0.5 * Math.sin(a * 3.92)) ** 4
    return {
      pos: V(
        (side < 0 ? -19.9 : 11.6) + 2.76 * Math.sin(a) + env.wind * 1.72,
        (side < 0 ? 1.5 : -5) + 1.75 * Math.sin(1.45 * a) + 0.18 * Math.cos(time * 2.42),
        2 + 1.63 * Math.cos(a * 0.62)
      ),
      yaw: side * 1.13 + 0.57 * Math.cos(a),
      glow: (0.28 + 0.72 * pulse) * (1 - smooth(0.39, 0.86, env.brightness)),
    }
  }
  const fireflies = [-1, 1].map((side) => {
    const fly = lantern(side, t)
    if (idle) {
      const free = lantern(side, t + idle.seconds)
      fly.pos.lerp(free.pos, idle.weight)
      fly.yaw += (free.yaw - fly.yaw) * idle.weight
      fly.glow += (free.glow - fly.glow) * idle.weight
    }
    return fly
  })
  return {
    t,
    step: w.step,
    env,
    water,
    flowers: plants,
    moth,
    plumes: w.plumes,
    fireflies,
    crawl,
    walked: w.walked + crawl * (t - w.step / FPS),
  }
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
  w.startLead = p.moth.tube.lead.clone()
  if (state === 'cross' || state === 'search') {
    w.flight = w.start.clone()
    w.heading = w.rotation.clone()
    w.lastTrace = w.step
    w.velocity.set(0, 0, 0)
  }
  if (state === 'probe') {
    w.probeAt = w.step
    w.learned = target
    w.perch = w.bias[target] * 0.13 + 0.083 * Math.sin(p.t * 1.71 + w.phaseOffset)
  }
  if (state === 'sip') w.visited = target
  w.casting = false
  w.events.push({ step: w.step, state, target })
}

export function applyInput(w, input) {
  if (input.type === 'wind') w.gustStep = w.step
  if (input.type === 'light') w.lamp = clamp(input.value)
}

// Search upwind as long as the antennae agree on a plume. Close to the
// corolla visual alignment takes over, with the final approach made on foot.
function steer(w, p) {
  const { t, env } = p
  const i = w.target,
    f = p.flowers[i]
  const { pos } = contact(f, i)
  const signal = w.signals[i],
    bias = w.bias[i]
  const cross = w.state === 'cross'
  const phase = w.phaseOffset + 2.48 * t
  const air = env.air.clone().normalize()
  const lateral = V(air.z, 0, -air.x).normalize()
  const goal = pos.clone().add(V(1.52, 0.99, 2.4))
  const range = w.flight.distanceTo(goal)
  let yaw,
    bank,
    speed,
    turn = 1
  if (cross) {
    // Cast across the downwind side of a visible bloom. The high clearance
    // over the petals is tied to distance travelled, not a flight timer.
    const edge = pos.clone().add(V(3.68, 2.86, 5.24))
    const path = edge.clone().sub(w.start)
    const length = path.length()
    const u = clamp(
      w.flight.clone().sub(w.start).dot(path) / Math.max(1, length * length) +
        Math.min(1, 2.5 / Math.max(1, length))
    )
    const rise = Math.sin(u * Math.PI) * smooth(3, 16, length)
    const bow = V(1.3, 5, 5.85)
    // Keep clearance perpendicular to the chord, including after a reversal.
    bow.addScaledVector(path, -bow.dot(path) / Math.max(1, length * length))
    goal.copy(w.start).addScaledVector(path, u).addScaledVector(bow, rise)
    const near = smooth(5, 1.1, edge.distanceTo(w.flight))
    w.casting = near > 0.1 && signal < 0.12
    goal.addScaledVector(lateral, near * (1.14 * Math.sin(phase) - bias * 1.45))
    goal.y += near * 0.68 * Math.cos(phase * 0.6)
    yaw = landing[i] - 0.25 - 0.91 * rise + near * (bias * 0.39 + 0.11 * Math.sin(phase))
    bank = 0.27 * rise
    turn = smooth(0.1, Math.min(4.3, Math.max(1, length * 0.4)), w.flight.distanceTo(w.start))
    speed = (2.14 + 0.6 * smooth(53, 65, f.age)) * (1 - 0.94 * p.moth.support)
    if (signal > 0.162 && f.open > 0.83 && range < 5.3) return transition(w, 'search', p)
  } else {
    if (signal > 0.11) w.lastTrace = w.step
    w.casting = w.step - w.lastTrace > 0.33 * FPS
    const far = smooth(0.28, 2.8, range)
    const sway = Math.sin(phase) * (0.42 + 0.74 * (1 - smooth(0.1, 0.38, signal)))
    if (w.casting) {
      // A broken trail triggers a lateral sweep to recover the filament.
      goal
        .copy(pos)
        .add(V(2.78, 2.55, 4.23))
        .addScaledVector(lateral, 2.12 * Math.sin(phase * 0.58))
      goal.addScaledVector(air, 0.7 * env.wind)
      speed = 1.98
    } else {
      goal.y += 0.84 * far + 0.095 * Math.sin(t * 3.5)
      goal.addScaledVector(lateral, far * sway)
      goal.addScaledVector(air, -0.95 * far)
      goal.addScaledVector(V(0, 0, 1).applyQuaternion(w.heading), bias * 2.5 * far)
      const surge = 0.46 + 0.28 * smooth(0.1, 0.5, signal) + 0.49 * smooth(4.3, 7.25, range)
      speed = (surge + (i === w.learned ? 0.39 : 0)) * (1 - 0.37 * env.wind)
    }
    yaw = landing[i] + 0.23 + far * (0.42 * bias + 0.092 * Math.sin(phase))
    bank = far * (0.22 * bias + 0.075 * Math.cos(phase))
    if (!w.casting && range < 0.27 && f.open > 0.93 && signal > 0.102 && env.gust < 0.23)
      return transition(w, 'probe', p)
  }
  const desired = goal.sub(w.flight).multiplyScalar(1.36).clampLength(0, speed)
  w.velocity.lerp(desired, 0.079)
  w.flight.addScaledVector(w.velocity, 1 / FPS)
  w.heading.slerp(poseRotation(yaw, 0.03 + w.velocity.y * 0.068, bank), 0.056 * turn)
}

// Tarsi press only after planting. A spring per foot lets the previous
// flower recover independently while the moth flies to the next.
function bearWeight(blooms, { t, moth }) {
  for (let j = 0; j < blooms.length; j++) {
    for (let i = 0; i < 6; i++) {
      const foot = blooms[j].feet[i]
      const support = j === moth.supportTarget ? smooth(plantAt(i), 1, moth.support) : 0
      if (!support && !foot.load && !foot.speed) continue
      const shift = 0.91 - 0.16 * Math.sin(t * 3.72 + i * 2.43) + 0.12 * moth.balance * (1 - (i % 3))
      foot.speed += ((support * shift - foot.load) * (56 + 4 * i) - 12 * foot.speed) / FPS
      foot.load += foot.speed / FPS
      if (!support && Math.abs(foot.load) + Math.abs(foot.speed) < 0.0001) foot.load = foot.speed = 0
    }
  }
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
  if (w.visited !== -1) carry(w, p)
  bearWeight(w.blooms, p)
  bendPetals(p.flowers[0], p, w.water.drops)
  bendPetals(p.flowers[1], p)
  advanceWater(w, p)
  disperse(w, p)
  smell(w, p)
  const conflict = env.lamp >= 0.8 || (env.gust > 0.56 && w.state !== 'search')
  if (conflict && ['search', 'probe', 'sip', 'cross'].includes(w.state)) {
    if (w.state === 'sip' && i === 1) transition(w, 'leave', p)
    else {
      const loaded = w.pollen.some((g) => g.place === 'coat')
      if (!loaded && i === 0) w.visited = -1
      transition(w, 'withdraw', p, loaded ? 1 : i)
    }
    return
  }
  switch (w.state) {
    case 'withdraw':
      if (dt >= 3.8 && (i === 0 || !conflict)) transition(w, i === 1 ? 'cross' : 'patrol', p)
      break
    case 'patrol': {
      if (conflict) break
      // Pick up a plume locally, with open, unvisited flowers preferred.
      const score = w.signals.map((s, j) => (j === w.visited ? 0 : s * p.flowers[j].open * w.nectar[j]))
      const best = score[1] > score[0] ? 1 : 0
      if (score[best] > (best === w.learned ? 0.12 : 0.417) + env.lamp * 0.08) transition(w, 'search', p, best)
      break
    }
    case 'search':
    case 'cross':
      steer(w, p)
      break
    case 'probe':
      if (moth.reach > 0.99 && toNectar < 0.03 && toLanding < 0.001) {
        transition(w, 'sip', p)
      }
      break
    case 'sip':
      if (toNectar < 0.03 && toLanding < 0.09) {
        brush(w, p)
        const amount = Math.min(w.nectar[i], 0.11 / FPS)
        w.nectar[i] -= amount
        w.consumed += amount
      }
      if (dt > 6.2 || w.nectar[i] <= 0) {
        if (!i) transition(w, 'cross', p, 1)
        else transition(w, 'leave', p)
      }
      break
    case 'leave':
      if (dt >= 3.8) transition(w, 'rest', p)
      break
  }
}

// Keep scrubbing responsive near the end of the night. A checkpoint is taken
// before the inputs of its step. It never includes a camera or render geometry.
const interval = 5 * FPS
function copyState(value) {
  if (value === null || typeof value !== 'object') return value
  if (value.isVector3 || value.isQuaternion) return value.clone()
  if (Array.isArray(value)) return value.map(copyState)
  const copy = {}
  for (const key in value) copy[key] = copyState(value[key])
  return copy
}

export class Night {
  constructor(seed = DEFAULT_SEED) {
    this.seed = seed
    this.world = createWorld(seed)
    this.inputs = []
    this.checkpoints = []
    this.cursor = 0
  }
  act(type, value) {
    const step = this.world.step
    const last = this.inputs[this.cursor - 1]
    if (last?.step === step && last.type === type) this.cursor--
    this.inputs.length = this.cursor
    this.checkpoints.length = Math.min(this.checkpoints.length, Math.floor(step / interval))
    this.inputs.push({ step, type, value })
    applyInput(this.world, this.inputs[this.cursor++])
  }
  seek(step) {
    const end = clamp(Math.round(step), 0, END * FPS)
    const at = Math.min(this.checkpoints.length, Math.floor(end / interval))
    const saved = this.checkpoints[at - 1]
    if (end < this.world.step || (saved && saved.world.step > this.world.step)) {
      this.world = saved ? copyState(saved.world) : createWorld(this.seed)
      this.cursor = saved?.cursor ?? 0
    }
    while (this.world.step <= end) {
      while (this.inputs[this.cursor]?.step === this.world.step) applyInput(this.world, this.inputs[this.cursor++])
      if (this.world.step === end) break
      tick(this.world)
      if (this.world.step === (this.checkpoints.length + 1) * interval)
        this.checkpoints.push({ world: copyState(this.world), cursor: this.cursor })
    }
    return this.world
  }
}
