import * as T from 'three'
import { clamp, COAT, FPS, inFlower, mix, onMoth, pollenPoint, smooth, V } from './simulation.js'

// Raycaster sees the rectangular mesh even where the cut-out texture is clear.
export function visibleHit({ object, uv }) {
  if (object.isPoints || !object.visible || object.renderOrder < 0) return false
  const mask = object.material?.map?.userData.mask
  if (!mask || !object.material.alphaTest) return true
  const u = clamp(Math.floor(uv.x * mask.width), 0, mask.width - 1)
  const v = clamp(Math.floor((1 - uv.y) * mask.height), 0, mask.height - 1)
  return mask.data[(v * mask.width + u) * 4 + 3] >= object.material.alphaTest * 255
}

function view(center, distance, yaw = 0, pitch = 0, spread = distance * 0.113) {
  return { center, distance, yaw, pitch, spread, shift: 0, focusOffset: 0, zoom: 1 }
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

export function framing(mode, p, w, aspect, garden, dew, selected = 0) {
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
    const release = deposit ? nearLobe * smooth(2.8, 5.7, p.t - deposit / FPS) : 0
    const pitch =
      0.104 * release -
      0.083 * turn +
      0.222 * nearAnther -
      0.041 * nearLobe -
      0.12 -
      0.45 * crossing * (0.76 + 0.24 * behind) * (1 - after) +
      0.1 * after +
      0.22 * returning
    const yaw =
      mix(-0.24, -0.1, crossing) + 0.29 * returning - 0.76 * nearLobe + 0.455 * release + 0.021 * nearAnther
    const shot = view(pos, distance, yaw, pitch, distance * 0.138)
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
    return view(center, 18.6, -0.13 + 0.31 * secondView, 0.022, 3.75)
  }
  if (mode === 'eye' || mode === 'farEye') {
    const s = mode === 'eye' ? 1 : -1
    const eye = onMoth(p.moth, V(-1.175, 0.116, 0.38 * s))
    const from = V(-0.36, 0.08, 0.935 * s)
      .applyQuaternion(p.moth.q)
      .normalize()
    return view(eye, 2.49, Math.atan2(from.x, from.z), Math.asin(from.y), 0.5)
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
    return view(center, distance, yaw, pitch, 0.21 * distance)
  }
  if (mode === 'dew') {
    const { leaf, drop } = dew
    const center = leaf.localToWorld(drop.local.clone())
    const from = drop.n
      .clone()
      .applyQuaternion(leaf.quaternion)
      .add(V(0.05, 0.13, 1.5))
      .normalize()
    return view(center, drop.r * 14, Math.atan2(from.x, from.z), Math.asin(from.y), drop.r * 2.1)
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
    const center = inFlower(f, V(0, -0.44, core ? 4.93 : 4.1))
    const size = mix(19.5, 32.8, smooth(0.05, 0.9, f.open))
    const yaw = i ? -0.49 : 0.27
    return view(center, (core ? 13.1 : size) * f.scale, yaw, 0.26, core ? 3.4 : 5.1)
  }
  const unfold = smooth(7, 37, p.t)
  const center = V(-3.45, 0.15, 2.4).lerp(
    V(portrait * (-0.9 + 14.4 * secondView), -2.2 - portrait * 1.26, 2 - portrait * 10 * secondView),
    unfold
  )
  const distance = mix(Math.max(22.8, 16.4 / aspect), Math.max(48.4, 46.5 / aspect), unfold)
  const panorama = view(center, distance, 0, 0, 5.7)
  const rack = w.target === 1 ? smooth(2, -7, p.moth.pos.z) : 0
  panorama.focusOffset = mix(-2.4, center.z - p.flowers[1].stigma.z - 1.5, rack)
  return panorama
}

export class Viewer {
  constructor(canvas, scene, garden, invalidate, select) {
    this.scene = scene
    this.garden = garden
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
    this.grain = grain
    this.zoomFactor = 1
    const duration = nearby ? 0.4 : mode === 'pollen' ? Math.min(1.4, 3 / rate) : 1.04
    this.transition = this.frame && !instant ? { start: this.frame, elapsed: 0, duration } : null
    this.invalidate()
  }
  update(p, w, dt) {
    const c = this.camera
    const end =
      this.mode === 'manual' ? this.manual : framing(this.mode, p, w, c.aspect, this.garden, this.dew, this.grain)
    if (this.mode !== 'manual') {
      if (this.mode !== 'home') {
        // Widen the lens in portrait. Moving the camera backwards puts it behind
        // the foreground foliage and hides the far flower during the crossing.
        end.zoom = Math.min(1, c.aspect / 0.96) / this.zoomFactor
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
    c.lookAt(center)
    c.near = Math.min(0.105, distance * 0.018)
    c.zoom = zoom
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
      focus: distance + focusOffset,
      spread,
      anchor,
      radius: g.radius,
      zoom,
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
      return { point: hit.point, subject, grain }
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
        const { point } = this.pick(x, y)
        if (point) v.center.lerp(point, clamp(1 - near / v.distance))
      }
      v.focusOffset *= near / v.distance
      v.distance = near
      v.spread = Math.min(6, near * 0.146)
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
