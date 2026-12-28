import { V, clamp, smooth } from './anatomy.js'

// Centimetres, in the same coordinates as the flowers. The palm is
// behind the opening camera, the answering animals across the garden.
export const sites = {
  crown: V(-52, 84, -22),
  shrub: V(-42, -7, -8),
  fern: V(23, 3.5, -4),
  stem: V(-10, 2, -1),
  wall: V(-72, 13, -96),
  palm: V(58, 18, 78),
  pool: V(75, -24, -32),
  pond: V(-133, -19, -74),
  ridge: V(-206, 61, -156),
  wood: V(158, 62, 158),
}

// Approximate the opaque part of each blade with a moving ellipse.
// Sample its surface once, then follow the same transforms as the dew.
export function leafScreen({ at, group }) {
  const center = at(0.5, 0.5)
  const along = at(0.5, 0.98).sub(at(0.5, 0.02)).multiplyScalar(0.5)
  const across = at(0.94, 0.5).sub(center)
  const normal = V().crossVectors(along, across).normalize()
  const width = across.length()
  across.crossVectors(normal, along).setLength(1 / width)
  along.divideScalar(along.lengthSq())
  return {
    center: V(), normal: V(), along: V(), across: V(),
    update() {
      this.center.copy(center).applyQuaternion(group.quaternion).add(group.position)
      this.normal.copy(normal).applyQuaternion(group.quaternion)
      this.along.copy(along).applyQuaternion(group.quaternion)
      this.across.copy(across).applyQuaternion(group.quaternion)
      return this
    },
  }.update()
}

// A single whorl of broad petals is enough to soften the sound that
// reaches the inside of each flower without tracing the render mesh.
export function petalScreen(f, petal, screen = { center: V(), normal: V(), along: V(), across: V() }) {
  const { ca, sa, angle, len, width } = petal
  const r = petal.arm ?? 1.2 + len * 0.12
  const s = Math.sin(angle)
  const c = Math.cos(angle)
  screen.center.set(r * ca, r * sa, len * 0.52 * c).multiplyScalar(f.scale).applyQuaternion(f.q).add(f.pos)
  screen.along.set(s * ca, s * sa, c).applyQuaternion(f.q).divideScalar(len * 0.48 * f.scale)
  screen.across.set(-sa, ca, 0).applyQuaternion(f.q).divideScalar(width * f.scale)
  screen.normal.crossVectors(screen.along, screen.across).normalize()
  screen.strength = 0.37
  return screen
}

export function locate(camera, pos, screens = []) {
  const ray = pos.clone().sub(camera.position)
  const d = V()
  let cover = 0
  for (const leaf of screens) {
    const dot = ray.dot(leaf.normal)
    if (Math.abs(dot) < 0.001) continue
    const t = d.subVectors(leaf.center, camera.position).dot(leaf.normal) / dot
    if (t <= 0 || t >= 1) continue
    d.multiplyScalar(-1).addScaledVector(ray, t)
    const r2 = d.dot(leaf.along) ** 2 + d.dot(leaf.across) ** 2
    cover += smooth(1.14, 0.48, r2) * (leaf.strength ?? 1)
  }
  const distance = ray.length()
  const direction = ray.transformDirection(camera.matrixWorldInverse)
  const behind = smooth(0, 0.9, direction.z)
  return {
    direction,
    distance,
    gain: (1 - behind * 0.16) / (1 + distance / 216 + 0.26 * cover),
    cutoff: clamp((14500 - behind * 6600) / (1 + distance / 150 + cover * 1.45), 1550, 14500),
  }
}

// Two patches of masonry on opposite sides of the garden. Each reflection
// travels from its source to the wall and then back to the moving listener.
export function reflection(pos, panel, earDistance, direct) {
  const path = pos.distanceTo(panel) + earDistance
  return {
    delay: Math.max(0, path - direct) / 34300,
    gain: 0.2 / (1 + path / 184),
  }
}

function follow(param, value, now, placed, threshold = 0.002, tau = 0.045) {
  if (!placed) param.value = value
  else if (Math.abs(param.value - value) > threshold) param.setTargetAtTime(value, now, tau)
}

export function createAcoustics(context, master, blades) {
  const screens = blades.map(leafScreen)
  const sources = new Set()
  let camera

  function wall(pos, cutoff) {
    const input = context.createBiquadFilter()
    const pan = context.createStereoPanner()
    input.frequency.value = cutoff
    input.Q.value = -3
    input.channelCount = 1
    input.channelCountMode = 'explicit'
    input.connect(pan).connect(master)
    return { pos, input, pan, distance: 0 }
  }
  const walls = [wall(V(-245, 26, -169), 3400), wall(V(208, 18, 235), 2350)]

  function position(voice) {
    const { pos, filter, panner, distance, placed, sends } = voice
    const { direction, cutoff, gain, distance: direct } = locate(camera, pos, screens)
    const now = context.currentTime
    if (panner.pan) {
      // Extended habitats retain some width even when entirely to one side.
      follow(panner.pan, direction.x * 0.85, now, placed)
    } else {
      follow(panner.positionX, direction.x, now, placed)
      follow(panner.positionY, direction.y, now, placed)
      follow(panner.positionZ, direction.z, now, placed)
    }
    follow(filter.frequency, cutoff, now, placed, 8)
    follow(distance.gain, gain, now, placed)
    for (const { wall, delay, level } of sends) {
      const bounce = reflection(pos, wall.pos, wall.distance, direct)
      follow(delay.delayTime, bounce.delay, now, placed, 0.00008, 0.14)
      follow(level.gain, bounce.gain, now, placed)
    }
    voice.placed = true
  }

  function attach(input, pos, source) {
    const filter = context.createBiquadFilter()
    const distance = context.createGain()
    const panner = source ? context.createPanner() : context.createStereoPanner()
    if (source) {
      // The default listener faces -Z. Direct point sounds use head-related
      // filtering. Distance is already accounted for in centimetres above.
      panner.panningModel = 'HRTF'
      panner.rolloffFactor = 0
    }
    filter.Q.value = -3
    input.connect(filter).connect(distance).connect(panner).connect(master)
    const sends = walls.map((wall) => {
      const delay = context.createDelay(0.04)
      const level = context.createGain()
      input.connect(delay).connect(level).connect(wall.input)
      return { wall, delay, level }
    })
    const voice = { pos, filter, panner, distance, sends }
    sources.add(voice)
    if (camera) position(voice)
    if (source) source.onended = () => sources.delete(voice)
  }

  return {
    foreground: screens.at(-1)?.center ?? V(-7, -14, 9),
    bed: (input, pos) => attach(input, pos),
    connect: (source, input, pos) => attach(input, pos, source),
    update(listener, flowers = []) {
      camera = listener
      let index = 0
      for (; index < blades.length; index++) screens[index].update()
      for (const f of flowers) {
        for (const petal of f.canopy.petals) {
          if (petal.j !== 2) continue
          screens[index] = petalScreen(f, petal, screens[index])
          index++
        }
      }
      screens.length = index
      for (const wall of walls) {
        const { direction, distance } = locate(camera, wall.pos)
        follow(wall.pan.pan, direction.x * 0.87, context.currentTime, wall.distance > 0)
        wall.distance = distance
      }
      for (const voice of sources) position(voice)
    },
  }
}
