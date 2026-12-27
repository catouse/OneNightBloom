import * as T from 'three'
import {
  clamp,
  COAT,
  FPS,
  ANTHER,
  ANTHER_OFFSET,
  STIGMA,
  STIGMA_OFFSET,
  LOBE,
  eyeCenter,
  eyeAxis,
  headPoint,
  flowers,
  inFlower,
  mix,
  onMoth,
  pollenPoint,
  smooth,
  V,
} from './simulation.js'

// Raycaster sees the rectangular mesh even where the cut-out texture is clear.
export function visibleHit({ object, uv }) {
  if (object.isPoints || !object.visible || object.renderOrder < 0) return false
  const mask = object.material?.map?.userData.mask
  if (!mask || !object.material.alphaTest) return true
  const edge = object.userData.trailing
  if (edge && 1 - uv.y > edge[clamp(Math.floor(uv.x * edge.length), 0, edge.length - 1)]) return false
  const u = clamp(Math.floor(uv.x * mask.width), 0, mask.width - 1)
  const v = clamp(Math.floor((1 - uv.y) * mask.height), 0, mask.height - 1)
  return mask.data[(v * mask.width + u) * 4 + 3] >= object.material.alphaTest * 255
}

function view(center, distance, yaw = 0, pitch = 0, spread = distance * 0.113) {
  return { center, distance, yaw, pitch, spread, shift: 0, focusOffset: 0, zoom: 1 }
}

// Measure focus along the optical axis, independently of framing the composition.
function depthOffset(shot, target) {
  const towardLens = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
  return shot.center.clone().sub(target).dot(towardLens)
}

// Anchor the time lapse to the stem's rest position, including when a
// breeze moves the bud. Focus still follows the tissue crossing the lens.
const centers = flowers.map((f) =>
  V(0, -0.34, 3.82)
    .applyEuler(new T.Euler(-f.tilt, f.yaw, 0, 'YXZ'))
    .multiplyScalar(f.scale)
    .add(f.base)
)

function openingFocus(shot, f, petals) {
  if (!petals || f.age > 54) return shot
  const eye = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
  const axis = eye.applyQuaternion(f.q.clone().invert())
  const { depth, reveal } = petals.meter(axis, f.age)
  const front = depthOffset(shot, f.pos) - depth * f.scale
  shot.focusOffset = mix(front, shot.focusOffset, reveal)
  return shot
}

// Interpolate the same triangle on subsequent frames. A world-space point
// alone would stay behind when a petal opens or a loaded filament bends.
function surfaceLock(hit) {
  const { object, instanceId, face, barycoord, point } = hit
  if (!object || !face || !barycoord) return () => point
  const geometry = object.geometry
  const tri = new T.Triangle()
  const matrix = new T.Matrix4()
  const p = V()
  return () => {
    if (geometry !== object.geometry || !object.visible) return
    tri.setFromAttributeAndIndices(geometry.attributes.position, face.a, face.b, face.c)
    p.copy(tri.a)
      .multiplyScalar(barycoord.x)
      .addScaledVector(tri.b, barycoord.y)
      .addScaledVector(tri.c, barycoord.z)
    if (instanceId != null) {
      object.getMatrixAt(instanceId, matrix)
      p.applyMatrix4(matrix)
    }
    return object.localToWorld(p)
  }
}

// The default tracking shot follows the exposed lip. For grains deeper in
// the cluster, lean sideways around nearby grains as the lens closes in.
function clearNeighbors(shot, p, grains, target, lobe) {
  const close = smooth(6, 1.3, shot.distance)
  const m = p.moth
  const landing = m.supportTarget === 0 ? smooth(0.64, 0.94, m.support) : 0
  if (!close && !landing) return
  const axis = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
  const lean = V()
  for (const other of grains) {
    if (other === target) continue
    const offset = pollenPoint(p, other).sub(shot.center)
    const z = offset.dot(axis)
    if (z <= 0 || z > 0.44) continue
    offset.addScaledVector(axis, -z)
    const r = offset.length()
    const margin = other.radius + target.radius * 0.76
    if (r > margin + 0.008) continue
    const weight = smooth(0, 0.024, z) * smooth(0.44, 0.31, z) * smooth(margin + 0.008, margin - 0.008, r)
    lean.addScaledVector(
      offset,
      (-weight * Math.max(0, margin + 0.004 - r)) / (Math.max(0.006, r) * Math.max(0.044, z))
    )
  }
  // At the donor the underside of the moth is overhead. Favour a lateral
  // sidestep rather than tilting the lens up into the approaching scales.
  if (shot.pitch > -0.2) lean.y *= smooth(0.09, -0.2, shot.pitch)
  axis.addScaledVector(lean.clampLength(0, 0.39), close).normalize()
  if (landing) {
    // The sheltered side of a cluster is visible through the gap between
    // the folded legs. Stay inside the gap as the thorax rocks.
    const site = shot.center.clone().sub(m.pos).applyQuaternion(m.q.clone().invert())
    const between = onMoth(m, V(0.45, -0.936, 0.67))
      .sub(shot.center)
      .normalize()
    axis.lerp(between, landing * smooth(0.15, 0.04, site.z)).normalize()
  }
  // A grain on the far side of the tuft can pass behind the wet lobe.
  // Glide past its projected rim, including the height of the papillae.
  const offset = shot.center.clone().sub(lobe)
  const behind = -offset.dot(axis)
  if (behind > 0 && behind < 0.44 && close) {
    const f = p.flowers[1]
    const r = offset.addScaledVector(axis, behind).length()
    const width = offset.clone().normalize().applyQuaternion(f.q.clone().invert()).multiply(LOBE).length()
    const rim = (width + 0.034) * f.scale * f.core + target.radius * 0.62
    const shift = smooth(0, 0.065, behind) * smooth(0.44, 0.31, behind) * smooth(rim + 0.018, rim - 0.044, r)
    axis.addScaledVector(offset, (close * shift * 0.42) / Math.max(0.047, r)).normalize()
  }
  shot.pitch = Math.asin(axis.y)
  shot.yaw = Math.atan2(axis.x, axis.z)
}

// A bundle seen end-on disappears behind the grain. Move a little toward
// its exposed side, then return as the guards unload. Keep the target fixed.
function frameGrip(shot, p, grip, grain) {
  if (!grip || shot.distance >= 6) return 0
  const axis = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
  const stem = grip.stem.clone().normalize().applyQuaternion(p.moth.q)
  const free = grain.deposited ?? grain.released
  const returnWeight = free == null ? grip.load : 1 - smooth(0, 1.08, p.t - free / FPS)
  const close = smooth(6, 1.56, shot.distance)
  const endOn = smooth(0.66, 0.98, axis.dot(stem))
  // Look diagonally along the scale rows so a fibre springing back into
  // the down passes to the side of the grain, even after a disturbed visit.
  const side = V(1, 0, -0.275).applyQuaternion(p.moth.q).projectOnPlane(stem).normalize()
  axis.addScaledVector(side, 0.305 * returnWeight * close * endOn).normalize()
  shot.pitch = Math.asin(axis.y)
  shot.yaw = Math.atan2(axis.x, axis.z)
  return close * grip.load
}

// Meter the visible side of the same contact patch that sets the view.
function frameContact(shot, p, grains, selected, donor, receiver) {
  const grain = grains[selected]
  const grip = p.grips?.[selected]
  const contact = frameGrip(shot, p, grip, grain)
  const f = p.flowers[1]
  const lobe = inFlower(f, STIGMA.clone().sub(STIGMA_OFFSET))
  const normal = shot.center.clone().sub(lobe).applyQuaternion(f.q.clone().invert()).divide(LOBE)
  const near = smooth(2.9, 1.42, normal.length() / (f.scale * f.core))
  normal.divide(LOBE).normalize().applyQuaternion(f.q)
  const eye = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
  // Rise just above the tangent plane as the shell sinks. A steeper
  // angle looks into the tuft when the moth rocks back to feed again.
  if (grain.deposited && receiver) {
    const lift = receiver * smooth(0.16, 1.41, p.t - grain.deposited / FPS)
    eye.addScaledVector(normal, lift * clamp(0.08 - normal.dot(eye), 0, 0.54)).normalize()
    shot.pitch = Math.asin(eye.y)
    shot.yaw = Math.atan2(eye.x, eye.z)
  }
  if (selected) {
    clearNeighbors(shot, p, grains, grain, lobe)
    eye.setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
  }
  const r = grain.radius
  const face = -r * 0.72
  const limit = Math.min((shot.spread * 0.57) / shot.zoom ** 0.85, r * 0.76)
  const lip = inFlower(p.flowers[0], ANTHER.clone().sub(ANTHER_OFFSET))
  const lipDepth = clamp(depthOffset(shot, lip) - 0.097, face - limit, face + limit)
  const leave = grain.picked ? smooth(0, 0.78, p.t - grain.picked / FPS) : 0
  let depth = mix(face, lipDepth, donor * (1 - leave) * 0.64)
  if (receiver) {
    // The near edge of the waterline lies below the grain centre along
    // the local surface normal. Its depth changes as the lobe turns.
    const facing = clamp(normal.dot(eye), -1, 1)
    const rim = r * (0.64 * facing - 0.58 * Math.sqrt(1 - facing * facing))
    const seated = grain.deposited ? smooth(0, 0.61, p.t - grain.deposited / FPS) : 0
    depth = mix(depth, rim, near * receiver * (0.22 + 0.68 * seated))
  }
  if (contact) {
    // Reduce each tip's influence before it lets go. A slipping tine
    // passing the lens must not pull focus off the other three.
    let total = 0.76
    let sum = total * depth
    for (let i = 0; i < grip.sites.length; i++) {
      const z = shot.center.dot(eye) - grip.sites[i].dot(eye)
      const weight = grip.pressure[i] ** 2 * smooth(0.19 * r, -0.86 * r, z)
      sum += weight * clamp(z, -r, 0)
      total += weight
    }
    depth = mix(depth, sum / total, contact)
  }
  shot.focusOffset = clamp(depth, face - limit, face + limit)
}

function lerpView(a, b, t) {
  const yawDelta = b.yaw - a.yaw
  const shot = view(
    a.center.clone().lerp(b.center, t),
    mix(a.distance, b.distance, t),
    a.yaw + Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta)) * t,
    mix(a.pitch, b.pitch, t),
    mix(a.spread, b.spread, t)
  )
  shot.shift = mix(a.shift, b.shift, t)
  shot.focusOffset = mix(a.focusOffset, b.focusOffset, t)
  shot.zoom = mix(a.zoom, b.zoom, t)
  return shot
}

export function framing(mode, p, w, aspect, garden, dew, selected = 0, blooms) {
  const portrait = 1 - smooth(0.56, 1.3, aspect)
  // The moth may have to turn back at any point along the crossing.
  const secondView = w.target === 1 ? smooth(3, 19, p.moth.pos.x - 0.62 * p.moth.pos.z) : 0
  if (mode === 'pollen') {
    const grain = w.pollen[selected]
    const pos = pollenPoint(p, grain)
    const chest = onMoth(p.moth, COAT)
    const first = chest.distanceTo(p.flowers[0].anther)
    const second = chest.distanceTo(p.flowers[1].stigma)
    const pickup = grain.picked
    const deposit = grain.deposited
    // Keep the camera on the contact site. Use the actual separation so an interrupted
    // landing pulls back gradually and never cuts to the next flower.
    const lift = pickup ? smooth(1.6, 6, p.t - pickup / FPS) : 0
    const carried = Math.max(lift, smooth(0.035, 3.04, first))
    const approach = pickup ? 1 - smooth(0.05, 3.12, second) : 0
    const finished = deposit ? smooth(2.4, 7, p.t - deposit / FPS) : 0
    const flight = deposit ? 0.18 * finished : carried * (1 - approach)
    const left = !pickup && w.visited !== -1
    const distance = mix(selected ? 1.09 : 1.56, left ? 3.1 : 10.85, flight)
    const after = deposit ? smooth(1.25, 6.8, second) : 0
    const crossing = pickup ? smooth(0.08, 2.56, first) : 0
    const behind = pickup ? clamp(-COAT.clone().applyQuaternion(p.moth.q).z * 3.6) : 0
    const heading = V(1, 0, 0).applyQuaternion(p.moth.q)
    const returning = crossing * smooth(-0.32, 0.28, -heading.z) * smooth(0.25, 0.83, heading.x) * (1 - after)
    const nearAnther = 1 - smooth(0.18, 2.56, first)
    const nearLobe = 1 - smooth(0.18, 2.56, second)
    const turn = crossing * smooth(0.02, 0.32, heading.z) * (1 - smooth(0.6, 0.83, heading.z)) * (1 - after)
    // Ease around the supporting leg as the moth lifts off the receiving flower.
    const release = deposit ? nearLobe * smooth(0.48, 5.7, p.t - deposit / FPS) : 0
    // Look under the swept scales while the moth is turning away. On
    // departure keep the lens on the exposed flank of the wet cluster.
    const underside = deposit ? 0 : crossing * smooth(0.42, 0.83, heading.z) * (1 - approach)
    const pitch =
      0.132 * release -
      0.083 * turn +
      0.222 * nearAnther -
      0.041 * nearLobe -
      0.12 -
      0.286 * underside -
      0.45 * crossing * (0.76 + 0.24 * behind) * (1 - after) +
      0.1 * after +
      0.22 * returning
    const yaw =
      mix(-0.24, -0.1, crossing) +
      0.29 * returning -
      0.76 * nearLobe +
      0.51 * release +
      0.021 * nearAnther -
      (deposit ? 0.37 * (1 - nearLobe) : 0)
    const shot = view(pos, distance, yaw, pitch, distance * mix(0.034, 0.092, flight))
    // Magnify optically at the contact. The grains keep their actual sizes
    // and the lens stays on the clear side of the foreleg.
    shot.zoom = mix(clamp((0.029 * distance) / grain.radius, 1.62, 2.18), 1, smooth(1.56, 6.7, distance))
    frameContact(shot, p, w.pollen, selected, nearAnther, nearLobe)
    if (grain.released === null) return shot
    const age = p.t - grain.released / FPS
    const landing = smooth(-3.8, -8.4, pos.y)
    const falling = view(pos, mix(2.16, 1.11, landing), -0.21, mix(0.27, 1.24, landing))
    return lerpView(shot, falling, smooth(0, 1.64, age))
  }
  if (mode === 'scent') {
    const center = p.moth.pos.clone().add(V(0, 0.8, 0))
    const source = p.flowers[0].anther.clone().lerp(p.flowers[1].stigma, secondView)
    center.lerp(source, 0.36 - 0.036 * portrait)
    return view(center, 25.8 + 2.5 * portrait, -0.1 + 0.24 * secondView, 0.12, 6.9)
  }
  if (mode === 'moth') {
    const axis = onMoth(p.moth, V(0.14, 1.24, 0))
    const center = axis.lerp(p.moth.tip, 0.14 * p.moth.reach)
    const shot = view(center, 18.6, -0.13 + 0.31 * secondView, 0.022, 2.52)
    const eye = onMoth(p.moth, headPoint(p.moth, eyeCenter(1).addScaledVector(eyeAxis(1), 0.194)))
    shot.focusOffset = depthOffset(shot, eye.lerp(p.moth.mouth, 0.72 * p.moth.reach))
    return shot
  }
  if (mode === 'eye' || mode === 'farEye') {
    const s = mode === 'eye' ? 1 : -1
    const eye = onMoth(p.moth, headPoint(p.moth, eyeCenter(s)))
    const from = eyeAxis(s).applyQuaternion(p.moth.head).applyQuaternion(p.moth.q)
    const shot = view(eye, 2.49, Math.atan2(from.x, from.z), Math.asin(from.y), 0.163)
    shot.focusOffset = -0.192
    return shot
  }
  if (mode === 'drop') {
    const { drops, impact, released } = p.water
    const [a, b] = drops
    const gap = b.r ? a.pos.distanceTo(b.pos) : 0
    const meeting = smooth(0.25, 0.92, gap)
    const edge = smooth(0.7, 1, a.v)
    const fall = released === null ? 0 : smooth(0, 0.65, p.t - released / FPS)
    const rest = impact === null ? 0 : smooth(0, 1.8, p.t - impact / FPS)
    const center = a.pos.clone().lerp(b.pos, 0.42 * meeting)
    center.y -= 1.13 * edge * (1 - fall)
    const distance = mix(3.37 + 1.44 * gap * meeting, 9.05, edge) - 5.29 * rest
    const yaw = 0.26 - 0.42 * edge + 0.28 * rest
    const pitch = 0.69 - 0.56 * edge + 0.58 * rest
    const shot = view(center, distance, yaw, pitch, 0.085 * distance + 0.17 * gap * meeting)
    shot.focusOffset = depthOffset(shot, a.pos) - 0.39 * a.r
    return shot
  }
  if (mode === 'dew') {
    const { leaf, drop } = dew
    const center = leaf.localToWorld(drop.local.clone())
    const from = drop.n
      .clone()
      .applyQuaternion(leaf.quaternion)
      .add(V(0.05, 0.13, 1.5))
      .normalize()
    const shot = view(center, drop.r * 14, Math.atan2(from.x, from.z), Math.asin(from.y), drop.r * 1.18)
    shot.focusOffset = -drop.r * 0.43
    return shot
  }
  if (mode === 'beetle') {
    const q = garden.beetle.getWorldQuaternion(new T.Quaternion())
    const from = V(0.29, 0.16, 1).applyQuaternion(q).normalize()
    return view(garden.beetle.getWorldPosition(V()), 3.89, Math.atan2(from.x, from.z), Math.asin(from.y), 0.7)
  }
  if (mode.startsWith('firefly')) {
    return view(p.fireflies[Number(mode.at(-1))].pos.clone(), 3.62, 0.02, 0.23, 0.74)
  }
  if (mode !== 'home') {
    const i = mode.startsWith('second') ? 1 : 0
    const f = p.flowers[i]
    const core = mode === 'core' || mode === 'secondCore'
    const center = core ? inFlower(f, V(0, -0.44, 4.93)) : centers[i].clone()
    const size = mix(25.9, 32.5, smooth(0.15, 0.94, f.open))
    const yaw = i ? -0.49 : 0.27
    const shot = view(center, (core ? 13.1 : size) * f.scale, yaw, 0.26, (core ? 1.14 : 4.83) * f.scale)
    shot.focusOffset = depthOffset(shot, i ? f.stigma : f.anther) * (core ? 1 : 0.81)
    return core ? shot : openingFocus(shot, f, blooms?.[i].petals)
  }
  const unfold = smooth(8, 39, p.t)
  const center = V(-3.17, 0.37, 2.4).lerp(
    V(-0.31 + portrait * (-0.59 + 14.4 * secondView), -1.7 - portrait * 1.76, 2 - portrait * 10 * secondView),
    unfold
  )
  const distance = mix(Math.max(28.5, 21.3 / aspect), Math.max(47.3, 46.5 / aspect), unfold)
  const panorama = view(center, distance, 0, 0, 5.7)
  const rack = w.target === 1 ? smooth(2, -7, p.moth.pos.z) : 0
  panorama.focusOffset = mix(-2.4, center.z - p.flowers[1].stigma.z - 1.5, rack)
  return openingFocus(panorama, p.flowers[0], blooms?.[0].petals)
}

export class Viewer {
  constructor(canvas, scene, garden, invalidate, select, blooms) {
    this.scene = scene
    this.garden = garden
    this.blooms = blooms
    this.dew = garden.dew
    this.canvas = canvas
    this.camera = new T.PerspectiveCamera(36, 1, 0.08, 220)
    this.mode = 'home'
    this.invalidate = invalidate
    this.select = select
    this.frame = null
    this.transition = null
    this.ray = new T.Raycaster()
    this.ray.params.Points.threshold = 0.025
    this.attachInput()
  }
  resize() {
    this.camera.aspect = this.canvas.clientWidth / this.canvas.clientHeight
  }
  go(mode, instant = false, rate = 1, grain = 0) {
    const nearby = mode === 'pollen' && this.mode === mode
    this.mode = mode
    this.lock = null
    this.grain = grain
    this.lastTime = null
    this.zoomFactor = 1
    const duration = nearby ? 0.4 : mode === 'pollen' ? Math.min(1.4, 3 / rate) : 1.04
    this.transition = this.frame && !instant ? { start: this.frame, elapsed: 0, duration } : null
    this.invalidate()
  }
  update(p, w, dt) {
    const c = this.camera
    const end =
      this.mode === 'manual'
        ? this.manual
        : framing(this.mode, p, w, c.aspect, this.garden, this.dew, this.grain, this.blooms)
    if (this.mode === 'manual' && this.lock) {
      const subject = this.lock()
      if (subject) {
        const offset = depthOffset(end, subject)
        const lateral = subject.distanceToSquared(end.center) - offset * offset
        const distance = end.distance + offset
        if (distance > 0.12 && lateral < ((0.59 * distance) / end.zoom) ** 2) end.focusOffset = offset
        else this.lock = null
      } else this.lock = null
      if (!this.lock) end.focusOffset = 0
    }
    if (this.mode !== 'manual') {
      if (this.mode !== 'home') {
        // Widen the lens in portrait. Moving the camera backwards puts it behind
        // the foreground foliage and hides the far flower during the crossing.
        end.zoom *= Math.min(1, c.aspect / 0.96) / this.zoomFactor
        if (this.mode === 'pollen') {
          // At the highest magnification a single grain fills the depth of
          // field. Bias the rack toward its visible wall instead of its host.
          const surface = -0.82 * w.pollen[this.grain].radius
          end.focusOffset = mix(end.focusOffset, surface, smooth(1, 2.55, 1 / this.zoomFactor))
        }
        const lift = this.mode === 'pollen' ? smooth(2.6, 10, end.distance) * 0.22 : 0
        end.shift = (c.aspect < 0.87 ? 0.103 : 0.038) - lift
      }
    }
    if (this.transition) {
      const tr = this.transition
      tr.elapsed += dt
      const k = smooth(0, tr.duration, tr.elapsed)
      this.frame = lerpView(tr.start, end, k)
      if (k >= 1) this.transition = null
    } else this.frame = end
    const { center, distance, yaw, pitch, spread, shift, focusOffset, zoom } = this.frame
    c.position.setFromSphericalCoords(distance, Math.PI / 2 - pitch, yaw).add(center)
    // Damping follows world time. A scrub, pause or jump always resolves to
    // the requested still, with no residual motion from the previous shot.
    const span = spread / Math.pow(Math.max(zoom, 1), 0.85)
    const elapsed = p.t - this.lastTime
    const track =
      this.lastTime !== null &&
      dt > 0 &&
      elapsed > 0 &&
      elapsed < 0.32 &&
      !this.transition &&
      this.mode !== 'manual'
    this.lastTime = p.t
    const focus = distance + focusOffset
    if (track) {
      const lag = this.aim.sub(center).multiplyScalar(Math.exp(-elapsed / 0.048))
      lag.clampLength(0, distance * 0.017)
      this.aim.add(center)
      this.focus = focus + clamp((this.focus - focus) * Math.exp(-elapsed / 0.089), -span * 0.42, span * 0.42)
    } else {
      this.aim = center.clone()
      this.focus = focus
    }
    c.lookAt(this.aim)
    c.near = Math.min(0.105, distance * 0.018)
    // A small change in field of view accompanies the moving focus group.
    const breathing = 0.036 + 0.18 * smooth(3.8, 1.1, distance) * smooth(1, 1.7, zoom)
    c.zoom = zoom * (1 + 0.017 * smooth(21, 1.1, this.focus) + (breathing * (distance - this.focus)) / distance)
    c.updateProjectionMatrix()
    if (shift) {
      c.projectionMatrix.elements[9] -= shift
      c.projectionMatrixInverse.copy(c.projectionMatrix).invert()
    }
    c.updateMatrixWorld()
    this.drop = p.water.drops[0]
    const g = w.pollen[this.grain]
    const anchor = pollenPoint(p, g).project(c)
    return {
      focus: this.focus,
      spread: span,
      anchor,
      radius: g.radius,
      zoom: c.zoom,
      moving: !!this.transition,
    }
  }
  pick(x, y) {
    const r = this.canvas.getBoundingClientRect()
    this.ray.setFromCamera(
      { x: (2 * (x - r.left)) / r.width - 1, y: 1 - (2 * (y - r.top)) / r.height },
      this.camera
    )
    const hits = this.ray.intersectObjects(this.scene.children, true)
    const d = this.drop
    if (d && this.ray.ray.distanceSqToPoint(d.pos) < d.r * d.r * 1.6) {
      const nearest = hits.find(visibleHit)
      if (!nearest || nearest.distance >= this.ray.ray.origin.distanceTo(d.pos) - d.r)
        return { point: d.pos, subject: 'drop' }
    }
    for (const hit of hits) {
      let obj = hit.object
      if (!visibleHit(hit)) continue
      while (obj && !obj.userData.subject) obj = obj.parent
      let subject = obj?.userData.subject
      if ((subject === 'eye' || subject === 'farEye') && this.frame.distance > 28) subject = 'moth'
      if (subject === 'dew') {
        const local = obj.worldToLocal(hit.point.clone())
        const cost = (d) => local.distanceTo(d.local) - d.r * 7 + (d.r < 0.065 ? 1.7 : 0)
        const drop = obj.userData.drops.reduce((a, b) => (cost(a) < cost(b) ? a : b))
        this.dew = { leaf: obj, drop }
      }
      const grain = hit.object.userData.grainIndices?.[hit.instanceId] ?? obj?.userData.activeGrain
      return { ...hit, subject, grain }
    }
    return {}
  }
  takeOver() {
    if (this.mode === 'manual') return
    this.manual = { ...this.frame, center: this.frame.center.clone() }
    this.transition = null
    this.initialYaw = this.manual.yaw
    this.mode = 'manual'
    this.select('manual')
  }
  // A centre ray can go straight between two filaments. Meter a small
  // cross around it, restricted to the flower already under the pointer.
  focusAt(x, y) {
    const hit = this.pick(x, y)
    if (!['first', 'second', 'core', 'secondCore'].includes(hit.subject)) return hit
    let flower = hit.object
    while (flower && !['first', 'second'].includes(flower.userData.subject)) flower = flower.parent
    const core = flower?.children.find((o) => o.userData.subject === 'core' || o.userData.subject === 'secondCore')
    if (!core) return hit
    const rect = this.canvas.getBoundingClientRect()
    let front = hit
    const unit = Math.min(6, rect.width * 0.012)
    const pos = new T.Vector2()
    // Tiny dust and papillae are pickable on axis. Meter their supporting
    // anthers and style in the periphery, avoiding thousands of extra rays.
    const targets = core.children.filter((o) => o.visible && (!o.isInstancedMesh || o.count < 256))
    for (const [u, v] of [
      [-unit, 0],
      [unit, 0],
      [0, -unit],
      [0, unit],
    ]) {
      pos.set((2 * (x + u - rect.left)) / rect.width - 1, 1 - (2 * (y + v - rect.top)) / rect.height)
      this.ray.setFromCamera(pos, this.camera)
      const near = this.ray.intersectObjects(targets, false).find(visibleHit)
      if (near && near.distance < front.distance - this.frame.spread * 0.16) front = near
    }
    return front
  }
  rotate(x, y) {
    if (!this.frame) return
    this.takeOver()
    this.manual.yaw = clamp(this.manual.yaw - x * 0.0055, this.initialYaw - 1.3, this.initialYaw + 1.3)
    this.manual.pitch = clamp(this.manual.pitch + y * 0.0055, -1.12, 1.26)
    this.invalidate()
  }
  zoom(factor, x, y) {
    if (!this.frame) return
    if (
      ['pollen', 'moth', 'scent', 'beetle', 'dew', 'drop', 'eye', 'farEye', 'firefly0', 'firefly1'].includes(
        this.mode
      )
    ) {
      this.zoomFactor = clamp((this.zoomFactor || 1) * factor, 0.37, 2.45)
    } else {
      this.takeOver()
      const v = this.manual
      const near = clamp(v.distance * factor, 0.62, Math.max(73, 55 / this.camera.aspect))
      if (factor < 1) {
        const hit = this.focusAt(x, y)
        if (hit.point) {
          v.center.lerp(hit.point, clamp(1 - near / v.distance))
          this.lock = surfaceLock(hit)
        }
      }
      v.focusOffset *= near / v.distance
      v.distance = near
      v.spread = Math.min(6, near * mix(0.054, 0.134, smooth(1.7, 19, near)))
    }
    this.invalidate()
  }
  attachInput() {
    const canvas = this.canvas
    const pointers = new Map()
    let initial = null,
      moved = false
    const distance = () => {
      const a = [...pointers.values()]
      return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y)
    }
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      canvas.setPointerCapture(e.pointerId)
      initial = { x: e.clientX, y: e.clientY }
      pointers.set(e.pointerId, initial)
      moved = pointers.size > 1
      canvas.classList.add('holding')
    })
    canvas.addEventListener('pointermove', (e) => {
      const prev = pointers.get(e.pointerId)
      if (!prev) return
      const x = e.clientX,
        y = e.clientY
      if (!moved && Math.hypot(x - initial.x, y - initial.y) < 5) return
      moved = true
      const pinch = pointers.size === 2
      const old = pinch ? distance() : 0
      pointers.set(e.pointerId, { x, y })
      if (pinch) {
        const [a, b] = pointers.values()
        this.zoom(old / Math.max(1, distance()), (a.x + b.x) / 2, (a.y + b.y) / 2)
      } else if (pointers.size === 1) this.rotate(x - prev.x, y - prev.y)
    })
    const finish = (e) => {
      if (!pointers.delete(e.pointerId)) return
      if (!pointers.size) canvas.classList.remove('holding')
      if (!moved && e.type === 'pointerup') {
        const { subject, grain } = this.pick(e.clientX, e.clientY)
        if (subject) this.select(subject, false, grain)
        else if (this.mode !== 'home') this.select('home')
      }
    }
    canvas.addEventListener('pointercancel', finish)
    canvas.addEventListener('pointerup', finish)
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const delta = e.deltaMode === 1 ? e.deltaY * 14 : e.deltaY
        this.zoom(Math.exp(clamp(delta * 0.00134, -0.34, 0.34)), e.clientX, e.clientY)
      },
      { passive: false }
    )
  }
}
