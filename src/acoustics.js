import { V, clamp, smooth } from './anatomy.js'

// Centimetres, in the same coordinates as the flowers. The palm is
// behind the opening camera, the answering animals across the garden.
export const sites = {
  crown: V(-52, 84, -22),
  shrub: V(-42, -7, -8),
  fern: V(36, -5, 10),
  wall: V(-72, 13, -96),
  palm: V(58, 18, 78),
  pool: V(75, -24, -32),
  pond: V(-133, -19, -74),
  ridge: V(-152, 47, -114),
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
    cover += smooth(1.14, 0.48, r2)
  }
  const distance = ray.length()
  const direction = ray.transformDirection(camera.matrixWorldInverse)
  const behind = smooth(0, 0.9, direction.z)
  return {
    direction,
    distance,
    gain: 1 / (1 + distance / 216 + 0.26 * cover),
    cutoff: clamp((14500 - behind * 3800) / (1 + distance / 150 + cover * 1.45), 1800, 14500),
  }
}

function courtyard(context, master) {
  const direct = context.createGain()
  direct.connect(master)
  // Two soft early reflections shared by the localized sources.
  const wall = context.createBiquadFilter()
  wall.frequency.value = 3800
  wall.channelCount = 1
  wall.channelCountMode = 'explicit'
  direct.connect(wall)
  for (const [seconds, side, amount] of [[0.022, -0.67, 0.081], [0.047, 0.56, 0.052]]) {
    const delay = context.createDelay(0.06)
    const reflect = context.createGain()
    const pan = context.createStereoPanner()
    delay.delayTime.value = seconds
    reflect.gain.value = amount
    pan.pan.value = side
    wall.connect(delay).connect(reflect).connect(pan).connect(master)
  }
  return direct
}

export function createAcoustics(context, master, blades) {
  const screens = blades.map(leafScreen)
  const output = courtyard(context, master)
  const sources = new Set()
  let camera

  function position(voice) {
    const { pos, filter, panner, distance } = voice
    const { direction, cutoff, gain } = locate(camera, pos, screens)
    const now = context.currentTime
    const follow = (param, value) => {
      if (!voice.placed) param.value = value
      else if (Math.abs(param.value - value) > 0.002) param.setTargetAtTime(value, now, 0.045)
    }
    follow(panner.positionX, direction.x)
    follow(panner.positionY, direction.y)
    follow(panner.positionZ, direction.z)
    follow(filter.frequency, cutoff)
    follow(distance.gain, gain)
    voice.placed = true
  }

  return {
    foreground: screens.at(-1)?.center ?? V(-7, -14, 9),
    connect(source, input, pos) {
      const filter = context.createBiquadFilter()
      const distance = context.createGain()
      const panner = context.createPanner()
      // The default Web Audio listener faces -Z. Feed it camera-relative
      // directions and apply our own centimetre-scale falloff.
      panner.panningModel = 'HRTF'
      panner.rolloffFactor = 0
      filter.Q.value = -3
      input.connect(filter).connect(distance).connect(panner).connect(output)
      const voice = { pos, filter, panner, distance }
      sources.add(voice)
      if (camera) position(voice)
      source.onended = () => sources.delete(voice)
    },
    update(listener) {
      camera = listener
      for (const screen of screens) screen.update()
      for (const voice of sources) position(voice)
    },
  }
}
