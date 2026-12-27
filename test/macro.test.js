import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { Viewer, framing, visibleHit } from '../src/camera.js'
import { Night, FPS, GRAINS, MOUTH, sample, pollenPoint, V, onMoth, inFlower } from '../src/simulation.js'
import { root, sensor, tip } from '../src/scent.js'
import { wings } from '../src/wings.js'
import { proboscisPoint, proboscisRadius } from '../src/proboscis.js'
import { coat, shaftVertices } from '../src/coat.js'
import { pollenOrientation } from '../src/pollen.js'
import { createFlower } from '../src/flower.js'
import { createMoth, createPollen } from '../src/moth.js'
import { courtyard } from '../src/courtyard.js'
import { lighting, contactShadows } from '../src/optics.js'
import { dewPass } from '../src/droplets.js'
import { MICRO_CASTERS } from '../src/geometry.js'
import { tissueMap } from '../src/tissue.js'
import { shutter } from '../src/shutter.js'

function camera(width, height) {
  const canvas = { clientWidth: width, clientHeight: height, addEventListener() {} }
  const viewer = new Viewer(
    canvas,
    new T.Scene(),
    {},
    () => {},
    () => {}
  )
  viewer.resize()
  viewer.go('pollen', true)
  return viewer
}

test('the macro shadow volume tracks the real focus and excludes the garden in wide shots', () => {
  const field = courtyard(null),
    pass = contactShadows(field)
  const scene = new T.Scene()
  const eye = new T.PerspectiveCamera(32, 1.5, 0.02, 84)
  const center = V(5, 3, 2)
  eye.position.copy(center).add(V(1.5, 0, 0))
  eye.lookAt(center)
  eye.updateMatrixWorld()
  let renders = 0
  const renderer = {
    shadowMap: { enabled: true },
    setRenderTarget() {},
    clearDepth() {},
    render(s, c) {
      assert.equal(s.overrideMaterial.colorWrite, false)
      assert.equal(c.layers.isEnabled(0), false)
      assert.equal(c.layers.isEnabled(MICRO_CASTERS), true)
      assert.equal(this.shadowMap.enabled, false)
      renders++
    },
  }
  pass.draw(renderer, scene, eye, 12)
  assert.equal(renders, 0)
  pass.draw(renderer, scene, eye, 1.5)
  assert.equal(renders, 1)
  assert.equal(renderer.shadowMap.enabled, true)
  assert.equal(scene.overrideMaterial, null)
  const site = center.clone().project(eye).applyMatrix4(pass.uniforms.toLight.value)
  assert.ok(Math.hypot(site.x, site.y) < 0.00001)
  const blocker = center
    .clone()
    .addScaledVector(field.moonDir.value, 0.02)
    .project(eye)
    .applyMatrix4(pass.uniforms.toLight.value)
  assert.ok(Math.abs(site.z - blocker.z - 0.04) < 1e-6)
  pass.draw(renderer, scene, eye, 3)
  assert.equal(pass.uniforms.shadowWeight.value, 0)
})

test('the petal atlas separates branching veins from the seamless epidermis', () => {
  const map = tissueMap()
  assert.equal(tissueMap(), map)
  const { data, width, height } = map.image
  let core = 0,
    shoulder = 0,
    cell = 0
  for (let y = 0; y < height / 2; y += 7) {
    for (let x = 0; x < width / 2; x += 3) {
      const offset = (y * width + x) * 4
      if (data[offset] > 30) core++
      if (data[offset + 1] > 30) shoulder++
      if (data[offset + 2] > 180) cell++
      assert.equal(data[offset + 2], data[offset + 2 + width * 2])
      assert.equal(data[offset + 3], data[offset + 3 + 2 * width * height])
    }
  }
  assert.ok(shoulder > core && core > 40 && cell > 100)
})

test('focus follows both pollen contacts at different frame rates and resets on a seek', () => {
  const night = new Night()
  const wide = camera(1280, 720),
    narrow = camera(390, 844)
  let lag = 0
  for (let step = 69 * FPS; step <= 112 * FPS; step++) {
    const world = night.seek(step),
      p = sample(world)
    const target = framing('pollen', p, world, 16 / 9)
    for (const viewer of [wide, narrow]) {
      if (viewer === narrow && step % 4) continue
      const shot = viewer.update(p, world, viewer === wide ? 1 / 60 : 1 / 15)
      const ideal = target.distance + target.focusOffset
      lag = Math.max(lag, Math.abs(shot.focus - ideal))
      assert.ok(Math.abs(shot.focus - ideal) <= shot.spread * 0.421)
      const grain = world.pollen[0]
      const pos = pollenPoint(p, grain).applyMatrix4(viewer.camera.matrixWorldInverse)
      assert.ok(Math.abs(-pos.z - grain.radius * 0.72 - shot.focus) < 1.04 * shot.spread)
      assert.ok(Math.abs(shot.anchor.x) < 0.14 && Math.abs(shot.anchor.y) < 0.34)
    }
  }
  assert.ok(lag > 0)
  const world = night.seek(76 * FPS),
    p = sample(world)
  const still = wide.update(p, world, 0)
  assert.deepEqual(still, camera(1280, 720).update(p, world, 0))
  wide.zoom(0.55, 640, 360)
  const closer = wide.update(p, world, 0)
  assert.ok(closer.spread < still.spread && closer.zoom > still.zoom)
  const surface = wide.frame.distance - world.pollen[0].radius * 0.82
  assert.ok(Math.abs(closer.focus - surface) < Math.abs(still.focus - surface))
})

test('manual zoom focuses on the picked piece of moving tissue, even off axis', () => {
  const viewer = camera(1280, 720)
  viewer.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1280, height: 720 })
  const night = new Night()
  const w = night.seek(49 * FPS)
  viewer.go('first', true)
  const p = sample(w)
  viewer.update(p, w, 0)
  const panel = new T.Mesh(new T.PlaneGeometry(6, 6), new T.MeshBasicMaterial({ side: T.DoubleSide }))
  viewer.scene.add(panel)
  const lens = viewer.camera
  panel.position.set(1.54, 0, -viewer.frame.distance + 5.2).applyMatrix4(lens.matrixWorld)
  panel.quaternion.copy(lens.quaternion)
  panel.updateMatrixWorld()
  const hit = viewer.pick(702, 351)
  assert.ok(hit.point)
  viewer.zoom(0.68, 702, 351)
  const depth = (pt) => -pt.clone().applyMatrix4(lens.matrixWorldInverse).z
  const locked = viewer.update(p, w, 0)
  assert.ok(Math.abs(depth(hit.point) - locked.focus) < 1e-5)
  panel.geometry.translate(0, 0, 0.48)
  panel.position.y += 0.19
  const moved = hit.point.clone().add(V(0, 0, 0.48).applyQuaternion(panel.quaternion))
  moved.y += 0.19
  const active = viewer.update(sample(night.seek(50 * FPS)), night.world, 0)
  assert.ok(Math.abs(depth(moved) - active.focus) < 1e-5)
  viewer.go('first', true)
  const fresh = viewer.update(p, w, 0)
  assert.ok(Math.abs(depth(moved) - fresh.focus) > 1)
})

test('exposure follows the last blade surface and only airborne grains, resetting at a cut', () => {
  const model = new T.Mesh(new T.PlaneGeometry())
  const positions = model.geometry.attributes.position
  model.position.set(2, 0, -3)
  model.updateMatrixWorld()
  const capture = { value: new T.FramebufferTexture(1024, 576) }
  const expose = shutter([{ petals: { model } }], capture)
  const grain = { place: 'air', radius: 0.013, local: V(0, 1, 0), velocity: V(0.44, -1.6, 0) }
  const shot = (step, rate = 1) => expose({ t: step / FPS, step }, { pollen: [grain, { place: 'coat' }] }, rate)
  assert.equal(shot(40), undefined)
  const layer = shot(41)
  const [blade, dust] = layer.children
  const { previous } = blade.geometry.attributes
  assert.equal(dust.count, 1)
  assert.equal(dust.visible, true)
  assert.ok(V().fromBufferAttribute(dust.geometry.attributes.velocity, 0).distanceTo(grain.velocity) < 1e-6)
  const before = positions.getX(0)
  positions.setX(0, before + 0.1)
  model.position.x += 0.2
  model.updateMatrixWorld()
  assert.equal(previous.getX(0), before)
  assert.equal(blade.material.uniforms.pastModel.value.elements[12], 2)
  assert.equal(blade.matrixWorld.elements[12], 2.2)
  assert.ok(blade.material.uniforms.exposure.value > dust.material.uniforms.exposure.value * FPS)
  assert.equal(shot(41, 0), undefined)
  assert.equal(shot(410), undefined)
  assert.equal(shot(40), undefined)
  grain.place = 'fallen'
  shot(41)
  assert.equal(previous.getX(0), positions.getX(0))
  assert.equal(dust.visible, false)
})

test('each worn wing margin carries its fringe through the beat and exposes its notches to picking', () => {
  const atlas = new T.Texture()
  const data = new Uint8Array(192 * 192 * 4)
  for (let y = 12; y < 177; y++)
    for (let x = 6; x < 186; x++) {
      if (y < 74 || y > 107) data[4 * (y * 192 + x) + 3] = 255
    }
  atlas.userData.mask = { width: 192, height: 192, data }
  const group = new T.Group()
  const move = wings(group, atlas)
  const p = sample(new Night().world)
  const [wing, hairs] = group.children[1].children
  const edge = wing.userData.trailing
  assert.notDeepEqual(edge, group.children[3].children[0].userData.trailing)
  const notch = edge.findIndex((y, i) => i > 256 && i < 946 && y < 0.374)
  assert.ok(notch > 0)
  const visible = (y) => visibleHit({ object: wing, uv: new T.Vector2((notch + 0.5) / edge.length, 1 - y) })
  assert.ok(!visible(0.38) && visible(0.338))
  const points = hairs.geometry.attributes.position
  const check = (t) => {
    move(t, p.moth, p.env, 0)
    for (let i = 0; i < points.count; i += 183) {
      const root = V()
        .fromBufferAttribute(points, i)
        .lerp(V().fromBufferAttribute(points, i + 1), 0.5)
      const ray = new T.Raycaster(root.clone().add(V(0, 3, 0)), V(0, -1, 0))
      const [hit] = ray.intersectObject(wing, false)
      assert.ok(hit && root.distanceTo(hit.point) < 0.00001)
    }
    return points.array.slice()
  }
  const still = check(70)
  assert.notDeepEqual(check(70.15), still)
  assert.deepEqual(check(70), still)
})

test('the wing flexes at its tip, with a shutter trail only during playback', () => {
  const group = new T.Group()
  const flap = wings(group, new T.Texture())
  const p = sample(new Night().world)
  const wing = group.children[1].children[0].geometry
  const { position, previous, uv } = wing.attributes
  flap(70, p.moth, p.env, 0)
  const still = position.array.slice()
  assert.deepEqual(previous.array, still)
  flap(70, p.moth, p.env, 1)
  assert.deepEqual(position.array, still)
  assert.notDeepEqual(previous.array, still)
  flap(70.2, p.moth, p.env, 1)
  let tip = 0
  for (let i = 0; i < position.count; i++) {
    const delta = Math.abs(position.getY(i) - still[i * 3 + 1])
    if (uv.getX(i) === 0) assert.equal(delta, 0)
    if (uv.getX(i) > 0.92) tip = Math.max(tip, delta)
  }
  assert.ok(tip > 0.1)
  flap(70, p.moth, p.env, 0)
  assert.deepEqual(position.array, still)
  assert.deepEqual(previous.array, still)
})

test('a grain compresses a hair at its free end and the hair recovers after release', () => {
  const group = new T.Group()
  const hair = {
    root: V(0, -0.72, 0),
    n: V(0, -1, 0),
    tip: V(0, -0.812, 0),
    width: V(0.003, 0, 0),
    col: new T.Color(),
  }
  const bend = coat(group, [hair], new T.MeshStandardMaterial())
  const p = sample(new Night().world)
  const { position } = group.children[0].geometry.attributes
  const before = position.array.slice()
  const grain = { place: 'coat', local: V(0, -0.783, 0), radius: 0.03 }
  const w = { target: 0, pollen: [grain] }
  bend(p, w)
  assert.equal(position.getY(0), before[1])
  const tip = position.count - 1
  assert.ok(position.getY(tip) > before.at(-2) + 0.03)
  assert.ok(Math.abs(position.getY(tip) - grain.local.y - grain.radius) < 1e-6)
  grain.place = 'air'
  bend(p, w)
  assert.deepEqual(position.array, before)
})

test('changing the followed grain preserves each grain’s tint and pose', () => {
  const scene = new T.Scene(),
    night = new Night()
  const update = createPollen(scene, 528)
  const w = night.seek(75 * FPS + 9),
    p = sample(w)
  const [others, marked] = scene.children[0].children
  const material = marked.children[0].material
  update(p, w, 0)
  const detail = marked.children[0].geometry
  const camera = new T.PerspectiveCamera(36)
  camera.position.copy(marked.position).add(V(0, 0, 48))
  update(p, w, 0, camera)
  assert.equal(marked.children[0].geometry, others.geometry)
  const distant = others.geometry.attributes.position.count
  camera.position.copy(marked.position).add(V(0, 0, 1.56))
  update(p, w, 0, camera)
  assert.equal(marked.children[0].geometry, detail)
  assert.ok(others.geometry.attributes.position.count > distant)
  assert.ok(others.geometry.attributes.position.count < detail.attributes.position.count)
  const tint = material.color.clone()
  const orientation = marked.quaternion.clone()
  const location = marked.position.clone()
  const axis = V(1, 0, 0).applyQuaternion(orientation)
  const matrix = new T.Matrix4()
  const axes = others.userData.grainIndices.map((id, i) => {
    others.getMatrixAt(i, matrix)
    return V().setFromMatrixColumn(matrix, 0).normalize().dot(axis)
  })
  assert.ok(axes.some((dot) => dot < -0.5) && axes.some((dot) => Math.abs(dot) < 0.25))
  update(p, w, 7)
  others.getMatrixAt(0, matrix)
  const color = new T.Color()
  others.getColorAt(0, color)
  assert.ok(Math.abs(color.g - tint.g) < 1e-6)
  const q = new T.Quaternion(),
    center = V()
  matrix.decompose(center, q, V())
  assert.ok(center.distanceTo(location) < 1e-5)
  assert.ok(orientation.angleTo(q.normalize()) < 1e-6)
  assert.ok(marked.position.distanceTo(pollenPoint(p, w.pollen[7])) < 1e-8)
  assert.notDeepEqual(material.color, tint)
  update(p, w, 0)
  assert.deepEqual(material.color, tint)
  assert.ok(marked.quaternion.equals(orientation))
})

test('each collapsed wall keeps its relief through selection, instancing and a change in scale', () => {
  const scene = new T.Scene(),
    night = new Night()
  const draw = createPollen(scene, night.seed)
  const w = night.seek(75.6 * FPS),
    p = sample(w)
  const [others, marked] = scene.children[0].children
  const wall = marked.children[0]
  draw(p, w, 0)
  const first = wall.morphTargetInfluences.slice()
  const attr = wall.geometry.attributes.position
  const point = V(),
    reference = V()
  let dent = 0,
    intact = 0
  for (let i = 0; i < attr.count; i += 11) {
    wall.getVertexPosition(i, point)
    const loss = reference.fromBufferAttribute(attr, i).length() - point.length()
    dent = Math.max(dent, loss)
    if (Math.abs(loss) < 0.0001) intact++
  }
  assert.ok(dent > 0.075 && intact > 10)
  assert.ok(others.material.bumpMap.image.data.some((v) => v > 200))
  // Compare the wall itself in local space, independent of each grain's
  // rigid orientation. The dark furrows and the exposed tips both vary.
  const { width, height } = others.material.bumpMap.image
  const body = (width + 1) * (height + 1)
  const marks = []
  for (let i = 0; i < attr.count; i += 5) {
    wall.getVertexPosition(i, point)
    if (i < body ? wall.geometry.attributes.color.getY(i) < 0.23 : point.length() > 1.12)
      marks.push({ i, from: point.clone() })
  }
  draw(p, w, 7)
  let channel = 0,
    spine = 0
  for (const { i, from } of marks) {
    wall.getVertexPosition(i, point)
    if (i < body) channel = Math.max(channel, from.angleTo(point))
    else spine = Math.max(spine, Math.abs(from.length() - point.length()))
  }
  assert.ok(channel > 0.04 && spine > 0.03)
  const distant = new T.PerspectiveCamera()
  distant.position.copy(marked.position).add(V(0, 0, 53))
  draw(p, w, 7, distant)
  assert.notDeepEqual(wall.morphTargetInfluences, first)
  const slot = { morphTargetInfluences: [] }
  slot.morphTargetInfluences.length = first.length
  others.getMorphAt(others.userData.grainIndices.indexOf(0), slot)
  assert.deepEqual(slot.morphTargetInfluences, first.map(Math.fround))
  draw(p, w, 0)
  assert.deepEqual(wall.morphTargetInfluences, first)
})

test('nearby grains share a neck across a handoff until their surfaces separate', () => {
  const scene = new T.Scene(),
    night = new Night()
  const update = createPollen(scene, night.seed)
  const w = night.seek(78 * FPS),
    p = sample(w)
  const links = scene.getObjectByName('Pollenkitt')
  const camera = new T.PerspectiveCamera(36)
  update(p, w)
  assert.ok(links.count > 0)
  const connections = links.instanceMatrix.array.slice(0, links.count * 16)
  for (let i = 0; i < links.count; i++) {
    const point = V().fromArray(connections, i * 16 + 12)
    const close = w.pollen.filter((g) => pollenPoint(p, g).distanceTo(point) < g.radius + 0.005)
    assert.ok(close.length >= 2)
  }
  camera.position.copy(pollenPoint(p, w.pollen[0])).add(V(0, 0, 50))
  update(p, w, 0, camera)
  assert.equal(links.count, 0)
  update(p, w, 1)
  assert.deepEqual(links.instanceMatrix.array.subarray(0, links.count * 16), connections)
  // Carry one grain away from a neighbour on the anther. Inspect the
  // cross section independently of all other grains and the active ID.
  const [a, b] = w.pollen
  a.place = 'anther'
  a.local = V(2, -1, 6)
  b.place = 'coat'
  const origin = pollenPoint(p, a)
  function neck(gap) {
    b.local = origin
      .clone()
      .add(V(a.radius + b.radius + gap, 0, 0))
      .sub(p.moth.pos)
      .applyQuaternion(p.moth.q.clone().invert())
    update(p, w)
    const matrix = new T.Matrix4()
    for (let i = 0; i < links.count; i++) {
      links.getMatrixAt(i, matrix)
      if (V().setFromMatrixPosition(matrix).distanceTo(origin) < a.radius + 0.005)
        return V().setFromMatrixScale(matrix).x
    }
    return 0
  }
  assert.ok(neck(0.002) > neck(0.007))
  assert.ok(neck(0.007) > 0)
  assert.equal(neck(0.011), 0)
})

test('the second grain remains visible between the legs before and after pickup', () => {
  const scene = new T.Scene(),
    night = new Night(528),
    map = new T.Texture()
  const maps = { silk: map, pollen: map, wings: map, fur: map }
  const donor = createFlower(scene, maps, false, 528, { reserve() {}, put() {} })
  const moth = createMoth(scene, maps, 528, [donor])
  const grains = createPollen(scene, 528)
  const neighbors = scene.children.find((o) => o.userData.subject === 'pollen').children[0]
  const viewer = camera(1280, 720)
  viewer.go('pollen', true, 1, 1)
  const ray = new T.Raycaster()
  for (const t of [75.5, 76.3, 80.1]) {
    const world = night.seek(Math.round(t * FPS)),
      p = sample(world)
    assert.equal(world.pollen[1].place, t < 76 ? 'anther' : 'coat')
    donor.update(p.flowers[0], p.env)
    moth.update(p, world)
    grains(p, world, 1)
    scene.updateMatrixWorld()
    viewer.update(p, world, 0)
    const target = pollenPoint(p, world.pollen[1])
    const lens = viewer.camera.position
    ray.far = lens.distanceTo(target) - world.pollen[1].radius * 0.87
    ray.set(lens, target.sub(lens).normalize())
    assert.equal(ray.intersectObjects([neighbors, moth.group, donor.group], true).length, 0, 'at ' + t)
  }
})

test('the canopy moves with wind while light and reflections stay in garden space across lenses', () => {
  const scene = new T.Scene(),
    lens = new T.PerspectiveCamera()
  const field = courtyard(new T.Texture())
  const canopy = new T.Texture()
  const light = lighting(scene, field, canopy)
  const projector = scene.children.find((o) => o.isSpotLight)
  assert.equal(projector.map, canopy)
  const n = new Night()
  const p = sample(n.seek(50 * FPS))
  light(lens, p.env, p.t)
  const pos = projector.position.clone()
  const sky = field.moon.value.clone()
  const warmth = field.lantern.value.clone()
  const reflected = field.foliage.value.clone()
  const heart = field.throat.value.clone()
  assert.ok(reflected.g > reflected.r && heart.r > heart.g)
  // Perspective depth varies as 1/distance. Orthographic depth is linear.
  const rim = scene.children.find((o) => o.isDirectionalLight && o.castShadow)
  const change = (camera, d) => (V(0, 0, -d - 1).project(camera).z - V(0, 0, -d).project(camera).z) * 0.5
  assert.ok(Math.abs(change(projector.shadow.camera, 104) - field.shadowDepth.value.x / (104 * 105)) < 1e-8)
  assert.ok(Math.abs(change(rim.shadow.camera, 39) - field.shadowDepth.value.y) < 1e-8)
  lens.position.set(5, 2, -4)
  lens.lookAt(V(0, 0, 0))
  light(lens, p.env, p.t)
  assert.deepEqual(pos, projector.position)
  assert.deepEqual(sky, field.moon.value)
  light(lens, { ...p.env, wind: 1, gust: 1, lamp: 1 }, p.t)
  assert.ok(pos.distanceTo(projector.position) > 1)
  assert.ok(field.lantern.value.r > warmth.r)
  assert.ok(field.throat.value.r > heart.r && field.foliage.value.g > reflected.g)
  const beam = projector.position.clone().sub(projector.target.position).normalize()
  assert.ok(beam.distanceTo(field.moonDir.value) < 1e-8)
  light(lens, p.env, p.t)
  assert.deepEqual(pos, projector.position)
  assert.deepEqual(field.throat.value, heart)
  assert.deepEqual(field.foliage.value, reflected)
})

function visit(field) {
  const scene = new T.Scene(),
    tex = new T.Texture(),
    night = new Night()
  const maps = { silk: tex, pollen: tex, wings: tex, fur: tex, field }
  const dew = field ? dewPass(field) : { reserve() {}, put() {} }
  const flowers = [false, true].map((second) => createFlower(scene, maps, second, 528, dew))
  const moth = createMoth(scene, maps, 528, flowers)
  const at = (t) => {
    const w = night.seek(Math.round(t * FPS)),
      p = sample(w)
    flowers.forEach((flower, i) => flower.update(p.flowers[i], p.env))
    moth.update(p, w)
    return p
  }
  return { at, flowers, moth, night }
}

test('the hovering shadow follows each flexed wing and all six feet, including withdrawal', () => {
  const { at, flowers, moth, night } = visit(courtyard(new T.Texture()))
  const shader = { ...T.ShaderLib.standard, uniforms: {} }
  flowers[0].petals.model.material.onBeforeCompile(shader)
  const { foot, wingTip, wingWidth, skyAxis, toMoth, thorax } = shader.uniforms
  const legs = moth.group.children.filter((o) => o.geometry?.parameters?.heightSegments === 21)
  assert.equal(legs.length, 6)
  assert.ok(legs.every((leg) => leg.castShadow))
  const world = (v) => v.clone().applyMatrix3(toMoth.value.clone().transpose()).add(thorax.value)
  const p = at(72.3)
  assert.ok(Math.abs(skyAxis.value.length() - 1) < 1e-8)
  assert.ok(thorax.value.distanceTo(p.moth.pos) < 1e-8)
  const tips = wingTip.value.map((v) => v.clone())
  const widths = wingWidth.value.slice()
  at(72.47)
  assert.ok(tips.every((v, i) => v.distanceTo(wingTip.value[i]) > 0.04))
  assert.ok(widths.some((r, i) => Math.abs(r - wingWidth.value[i]) > 0.05))
  const landed = at(76)
  const sites = foot.value.map(world)
  for (const [i, site] of sites.entries())
    assert.ok(site.distanceTo(inFlower(landed.flowers[0], flowers[0].holds[i])) < 1e-7)
  night.act('wind')
  at(79)
  assert.ok(foot.value.every((v, i) => world(v).distanceTo(sites[i]) > 1))
  at(72.3)
  assert.deepEqual(tips, wingTip.value)
  assert.deepEqual(widths, wingWidth.value)
})

test('corolla light on the moving coat comes from the nearer white blades and fades in open air', () => {
  const field = courtyard(new T.Texture())
  const { at, moth, flowers } = visit(field)
  const shader = { ...T.ShaderLib.standard, uniforms: {} }
  moth.group.getObjectByName('Guard hairs').material.onBeforeCompile(shader)
  const { petalTint, petalSource, lantern } = shader.uniforms
  assert.equal(lantern, field.lantern)
  at(50)
  const distant = petalTint.value.length()
  const first = at(76)
  const tint = petalTint.value.clone()
  const source = petalSource.value.clone()
  assert.ok(tint.length() > 0.08 && tint.length() > 4 * distant && tint.x > tint.z)
  assert.ok(source.distanceTo(first.flowers[0].pos) < 7)
  at(86)
  assert.equal(petalTint.value.length(), 0)
  const second = at(106)
  assert.ok(petalTint.value.length() > 0.08)
  assert.ok(petalSource.value.distanceTo(second.flowers[1].pos) < 6)
  at(76)
  assert.deepEqual(petalTint.value, tint)
  assert.deepEqual(petalSource.value, source)
  // Recolour only the sampled petals. The warm return follows the pigment.
  const { model, reflectors } = flowers[0].petals
  for (const { center } of reflectors) model.geometry.attributes.color.setXYZ(center, 0, 1, 0)
  at(76)
  assert.equal(petalTint.value.x + petalTint.value.z, 0)
  assert.ok(petalTint.value.y > 0)
})

test('loaded guard tips read as tapered supports at the two contacts and recover on rewind', () => {
  const { night, at, moth } = visit()
  const mesh = moth.group.getObjectByName('Guard hairs')
  const { position, fibre, shaftAxis } = mesh.geometry.attributes
  const dry = fibre.array.slice()
  const axes = shaftAxis.array.slice()
  const viewer = camera(1280, 720)
  for (const [t, carried] of [
    [75.6, 10],
    [104.8, 21],
  ]) {
    const p = at(t)
    viewer.update(p, night.world, 0)
    viewer.camera.updateMatrixWorld()
    mesh.updateWorldMatrix(true, false)
    const screen = (i) =>
      V()
        .fromBufferAttribute(position, i)
        .applyMatrix4(mesh.matrixWorld)
        .project(viewer.camera)
        .multiply(V(640, 360, 0))
    const spans = []
    for (let k = 0; k < fibre.count; k += shaftVertices) {
      const end = k + shaftVertices - 1
      if (fibre.getZ(end) !== 1) continue
      const r = end - 5
      assert.equal(fibre.getY(end), 0)
      assert.ok(fibre.getY(r) < fibre.getY(r - 4) && fibre.getY(r) > dry[r * 3 + 1])
      const last = V().fromBufferAttribute(position, r - 4).lerp(V().fromBufferAttribute(position, r - 2), 0.5)
      const tangent = V().fromBufferAttribute(position, end).sub(last).normalize()
      assert.ok(tangent.dot(V().fromBufferAttribute(shaftAxis, r).normalize()) > 0.999)
      assert.equal(shaftAxis.getW(r), 1)
      assert.equal(shaftAxis.getW(r + 1), -1)
      spans.push(Math.max(screen(r).distanceTo(screen(r + 2)), screen(r + 1).distanceTo(screen(r + 3))))
    }
    assert.equal(spans.length, carried * 4)
    assert.ok(spans.filter((w) => w >= 1).length >= spans.length * (t > 100 ? 0.9 : 0.75))
    const shot = framing('pollen', p, night.world, 16 / 9)
    const axis = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
    assert.ok(axis.dot(p.grips[0].stem.clone().normalize().applyQuaternion(p.moth.q)) < 0.91)
  }
  at(72)
  assert.deepEqual(fibre.array, dry)
  assert.deepEqual(shaftAxis.array, axes)
})

test('focus leaves a separating tip continuously and reaches the wet rim on replay', () => {
  const { night, at } = visit()
  const viewer = camera(1280, 720)
  const p = at(105.2)
  const grip = p.grips[0]
  const frame = () => framing('pollen', p, night.world, 16 / 9)
  const shot = frame()
  const forward = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
  const tip = shot.center.clone().addScaledVector(forward, 0.065)
  grip.sites.push(tip)
  grip.pressure.push(0.001)
  assert.ok(Math.abs(frame().focusOffset - shot.focusOffset) < 1e-7)
  grip.pressure.pop()
  grip.sites.pop()
  const close = viewer.update(p, night.world, 0)
  const samples = []
  for (let step = 105.2 * FPS; step <= 106 * FPS; step += 3) {
    const pose = at(step / FPS)
    const still = viewer.update(pose, night.world, 0)
    samples.push(still.focus - viewer.frame.distance)
    assert.ok(Math.abs(still.zoom - close.zoom) < 0.004)
  }
  assert.ok(samples.at(-1) > samples[0] + 0.001)
  for (let i = 1; i < samples.length; i++) assert.ok(Math.abs(samples[i] - samples[i - 1]) < 0.002)
  assert.deepEqual(viewer.update(at(105.2), night.world, 0), close)
})

test('down shares deep loads and keeps traces as four contact shadows release independently', () => {
  const { at, moth, night } = visit()
  const { fibre, color } = moth.group.getObjectByName('Guard hairs').geometry.attributes
  const clean = color.array.slice()
  function down() {
    let loaded = 0,
      stained = 0
    for (let k = 0; k < fibre.count; k += shaftVertices) {
      if (fibre.getX(k) <= 0.3) continue
      const tip = k + shaftVertices - 1
      if (fibre.getZ(tip) > 0) {
        assert.ok(fibre.getZ(tip) < 1)
        loaded++
      }
      if (color.getX(tip) !== clean[3 * tip]) stained++
    }
    return { loaded, stained }
  }
  at(81)
  assert.deepEqual(down(), { loaded: 0, stained: 0 })
  at(84)
  const carried = down()
  assert.ok(carried.loaded > 0 && !carried.stained)
  const t = (night.seek(110 * FPS).pollen[0].deposited + 3) / FPS
  const p = at(t)
  const { pressure, load } = p.grips[0]
  assert.equal(pressure.length, 4)
  assert.ok(Math.min(...pressure) > 0 && Math.min(...pressure) < load && load < 1)
  const scene = new T.Scene()
  const draw = createPollen(scene, night.seed)
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' }
  scene.children[0].children[1].children[0].material.onBeforeCompile(shader)
  draw(p, night.world)
  const holds = shader.uniforms.holds.value.image.data
  const shadows = pressure.map((_, i) => holds[4 * i + 3])
  assert.ok(shadows.every((s) => s > 0 && s < 1))
  // Releasing one tip must not lighten the other three contacts.
  pressure[2] = 0
  draw(p, night.world)
  shadows[2] = 0
  assert.deepEqual(pressure.map((_, i) => holds[4 * i + 3]), shadows)
  at(113)
  assert.ok(down().loaded < carried.loaded && down().stained > 0)
  at(84)
  assert.deepEqual(down(), carried)
  assert.deepEqual(color.array, clean)
})

test('the wet lobe clears both a compressed grain and a grain carried on the far side', () => {
  const { at, flowers, night } = visit()
  const ray = new T.Raycaster()
  for (const t of [105.2, 105.3, 105.4, 105.75, 106, 106.25]) {
    const p = at(t)
    const core = flowers[1].core
    core.updateWorldMatrix(true, true)
    for (const i of [0, 17]) {
      const shot = framing('pollen', p, night.world, 16 / 9, null, null, i)
      const axis = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
      ray.set(shot.center.clone().addScaledVector(axis, shot.distance), axis.negate())
      ray.far = shot.distance - 0.91 * night.world.pollen[i].radius
      assert.ok(!ray.intersectObject(core, true).some(visibleHit), 'grain ' + (i + 1) + ' at ' + t)
    }
  }
})

test('the guard hairs clear the deposited grain during recovery and the next feeding sweeps', () => {
  const { night, moth } = visit()
  const hairs = moth.group.getObjectByName('Guard hairs')
  const ray = new T.Raycaster()
  function check(step) {
    const w = night.seek(Math.floor(step))
    const p = sample(w, step / FPS)
    moth.update(p, w)
    hairs.updateWorldMatrix(true, false)
    const shot = framing('pollen', p, w, 16 / 9)
    const toward = V().setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
    ray.set(shot.center.clone().addScaledVector(toward, shot.distance), toward.negate())
    ray.far = shot.distance - 0.91 * w.pollen[0].radius
    assert.equal(ray.intersectObject(hairs, false).length, 0, 'blocked at ' + step)
  }
  const first = night.seek(110 * FPS).pollen[0].deposited
  assert.ok(first)
  for (let step = first; step <= first + 5 * FPS; step += 3) check(step)
  night.seek(76 * FPS)
  night.act('wind')
  const deposited = night.seek(110 * FPS).pollen[0].deposited
  assert.ok(deposited)
  for (let step = deposited; step <= deposited + 0.55 * FPS; step += 0.5) check(step)
})

test('the four contact shadows follow the actual tips across selection and fade at handoff', () => {
  const { night, at } = visit()
  const scene = new T.Scene()
  const draw = createPollen(scene, night.seed)
  const [others, marked] = scene.children[0].children
  const shader = { uniforms: {}, vertexShader: '', fragmentShader: '' }
  marked.children[0].material.onBeforeCompile(shader)
  const data = shader.uniforms.holds.value.image.data
  const p = at(104.8)
  draw(p, night.world, 0)
  const anchor = data.slice(0, 16)
  assert.equal(p.grips[0].sites.length, 4)
  for (const [i, site] of p.grips[0].sites.entries()) {
    const touch = marked.localToWorld(V().fromArray(data, 4 * i))
    assert.ok(touch.distanceTo(site) < 1e-6)
    assert.equal(data[4 * i + 3], 1)
  }
  draw(p, night.world, 1)
  const j = 16 * (1 + others.userData.grainIndices.indexOf(0))
  assert.deepEqual(data.slice(j, j + 16), anchor)
  draw(at(106), night.world, 0)
  assert.ok(data.slice(0, 16).every((x) => !x))
  draw(at(104.8), night.world, 0)
  assert.deepEqual(data.slice(0, 16), anchor)
})

test('tapered undercoat interleaves with guard hairs and the stigma has flared, unequal cells', () => {
  const { moth, flowers } = visit()
  const { fibre } = moth.group.getObjectByName('Guard hairs').geometry.attributes
  const radii = [[], []]
  for (let k = 0; k < fibre.count; k += shaftVertices) {
    const soft = Number(fibre.getX(k) > 0.3)
    radii[soft].push(fibre.getY(k))
    let previous = Infinity
    for (let j = k; j < k + shaftVertices; j += 4) {
      assert.ok(fibre.getY(j) < previous)
      previous = fibre.getY(j)
    }
    assert.equal(previous, 0)
  }
  const average = (a) => a.reduce((sum, r) => sum + r, 0) / a.length
  assert.ok(radii.every((a) => a.length > 0))
  assert.ok(average(radii[1]) < 0.62 * average(radii[0]))
  const cells = flowers[1].core.getObjectByName('Stigma papillae')
  const { position, uv } = cells.geometry.attributes
  let base = 0,
    neck = 0
  for (let j = 0; j < position.count; j++) {
    const radius = Math.hypot(position.getX(j), position.getZ(j))
    if (uv.getY(j) < 0.3) base = Math.max(radius, base)
    else if (uv.getY(j) < 0.49) neck = Math.max(radius, neck)
  }
  assert.ok(base > 1.24 * neck)
  const matrix = new T.Matrix4(),
    scale = V()
  const ratios = Array.from({ length: cells.count }, (_, i) => {
    cells.getMatrixAt(i, matrix)
    scale.setFromMatrixScale(matrix)
    return scale.z / scale.x
  })
  assert.ok(Math.max(...ratios) - Math.min(...ratios) > 0.35)
})

test('the proboscis pays out from the base and retracts continuously, including an aborted approach', () => {
  const { night, moth, at } = visit()
  const tube = moth.group.getObjectByName('Proboscis').geometry
  const { radialSegments: sides, heightSegments: rows } = tube.parameters
  function inspect(t) {
    const { moth: m } = at(t)
    let prev,
      arc = 0
    for (let i = 0; i <= rows; i++) {
      const point = V()
      for (let j = 0; j < sides; j++)
        point.add(V().fromBufferAttribute(tube.attributes.position, i * (sides + 1) + j))
      point.divideScalar(sides)
      if (!i) assert.ok(onMoth(m, point).distanceTo(m.mouth) < 1e-6)
      if (prev) arc += point.distanceTo(prev)
      prev = point
    }
    assert.ok(Math.abs(arc - 5.53) < 0.045, 'length at ' + t + ' is ' + arc)
    assert.ok(onMoth(m, prev).distanceTo(m.tip) < 1e-6)
    return m.tube.paid
  }
  assert.equal(inspect(70), 0)
  const half = inspect(72.5)
  assert.ok(half > 0.2 && half < 0.7)
  assert.equal(inspect(75.2), 1)
  assert.ok(inspect(81.7) > 0.1 && inspect(81.8) < 1)
  assert.equal(inspect(83), 0)
  assert.equal(inspect(106), 1)
  assert.equal(inspect(72.5), half)
  night.act('wind')
  const withdrawing = inspect(72.8)
  assert.equal(night.world.state, 'withdraw')
  const partial = inspect(73.3)
  assert.ok(partial > 0 && partial < withdrawing)
  assert.equal(inspect(74.3), 0)
})

test('the moth checks its reach, backs off and finds the nectar without crossing the coils', () => {
  const night = new Night()
  const at = (t) => sample(night.seek(t * FPS))
  const a = at(72.3).moth
  const b = at(72.4).moth
  assert.equal(a.reach, b.reach)
  assert.ok(a.tip.distanceTo(b.tip) > 0.03)
  assert.ok(at(73).moth.reach > b.reach)
  const gap = (p) => p.moth.tip.distanceTo(p.flowers[0].nectar)
  const first = gap(at(74.15))
  assert.ok(first > 0.05 && gap(at(74.35)) > first + 0.12)
  assert.ok(gap(at(75)) < 0.001)
  const path = Array.from({ length: 129 }, () => V())
  const radii = path.map((_, i) => (i >= 126 ? 0.029 : proboscisRadius(i / 128)))
  function inspect(m) {
    let length = 0
    for (let i = 0; i < path.length; i++) {
      const p = proboscisPoint(m.tube, i / 128, path[i])
      if (i) length += p.distanceTo(path[i - 1])
      // Leave room for both tapered walls and the terminal brush.
      for (let k = 0; k < i - 4; k++) {
        if (p.distanceToSquared(path[k]) < (radii[i] + radii[k]) ** 2)
          assert.fail('overlapping turns at rings ' + k + ' and ' + i)
      }
    }
    assert.ok(Math.abs(length - 5.53) < 0.02)
  }
  for (const t of [70, 72.3, 73, 74.15, 74.35, 75, 81.35, 103.3, 105, 112.55]) inspect(at(t).moth)
  // Compare the two descriptions of the same instant across an abort.
  at(72.5)
  night.act('wind')
  const step = night.seek(73 * FPS).since
  assert.equal(night.world.state, 'withdraw')
  const before = sample(night.seek(step - 1), step / FPS).moth
  const after = sample(night.seek(step)).moth
  for (let i = 0; i <= 128; i++) {
    assert.ok(proboscisPoint(before.tube, i / 128).distanceTo(proboscisPoint(after.tube, i / 128)) < 1e-6)
  }
  for (let i = 0; i <= 90; i += 3) inspect(sample(night.seek(step + i)).moth)
})

test('the turning head carries the mouth and both scent receptors while the feet land in sequence', () => {
  const { at, moth } = visit()
  const head = moth.group.getObjectByName('Head')
  const abdomen = moth.group.getObjectByName('Abdomen')
  for (const t of [72.3, 74.25, 75.6, 81.34, 104.7, 106]) {
    const p = at(t)
    const m = p.moth
    assert.ok(head.localToWorld(MOUTH.clone()).distanceTo(m.mouth) < 1e-8)
    for (const side of [-1, 1]) {
      const antenna = head.getObjectByName(side < 0 ? 'Left antenna' : 'Right antenna')
      const end = antenna.localToWorld(tip(side).sub(root(side)))
      assert.ok(end.distanceTo(sensor(p, side)) < 1e-8)
    }
    const hinge = V(0.54, 0, 0)
    assert.ok(abdomen.localToWorld(hinge.clone()).distanceTo(onMoth(m, hinge)) < 0.01)
  }
  const touched = (t) => at(t).flowers[0].canopy.feet.map((f) => f.load > 0)
  assert.deepEqual(touched(74), Array(6).fill(false))
  assert.deepEqual(touched(74.25), [true, true, false, true, true, false])
  assert.deepEqual(touched(74.5), Array(6).fill(true))
  const m = at(74.85).moth
  assert.ok(m.balance > 0 && m.feel < 0)
})

test('the withdrawing proboscis clears the tracked grain even between simulation steps after a crosswind', () => {
  const n = new Night()
  n.seek(86 * FPS)
  n.act('wind')
  const departure = n.seek(120 * FPS).events.find((e) => e.state === 'leave')
  const ray = new T.Ray()
  for (let i = 0; i <= FPS * 4; i++) {
    const tick = departure.step + i / 4
    const world = n.seek(Math.floor(tick))
    const p = sample(world, tick / FPS)
    const shot = framing('pollen', p, world, 390 / 844)
    ray.origin.copy(shot.center)
    ray.direction.setFromSphericalCoords(1, Math.PI / 2 - shot.pitch, shot.yaw)
    for (let j = 0; j <= 128; j++) {
      const point = onMoth(p.moth, proboscisPoint(p.moth.tube, j / 128))
      assert.ok(ray.distanceToPoint(point) > 0.054, 'tube crossed the grain at ' + p.t)
    }
  }
})

test('both exposed corneas can be picked, with scales and spiracles reserved for close views', () => {
  const { moth, night, at } = visit()
  const p = at(64)
  const camera = new T.PerspectiveCamera()
  const fine = moth.group.getObjectsByProperty('name', 'Orbital scales')
  assert.equal(fine.length, 2)
  fine.push(moth.group.getObjectByName('Spiracles'), moth.group.getObjectByName('Sensilla'))
  camera.position.copy(p.moth.pos).add(V(0, 0, 48))
  moth.detail(camera)
  assert.ok(fine.every((o) => !o.visible))
  moth.group.updateMatrixWorld()
  for (const side of ['eye', 'farEye']) {
    const shot = framing(side, p, night.world, 16 / 9)
    camera.position.setFromSphericalCoords(shot.distance, Math.PI / 2 - shot.pitch, shot.yaw).add(shot.center)
    moth.detail(camera)
    assert.ok(fine.every((o) => o.visible))
    const ray = new T.Raycaster(camera.position, shot.center.clone().sub(camera.position).normalize())
    const [hit] = ray.intersectObject(moth.group)
    assert.equal(hit.object.userData.subject, side)
    assert.ok(hit.object.material.isShaderMaterial)
  }
})

test('six separate tarsi load the anthers they touch and the stems recover even after an interruption', () => {
  const { at, flowers, moth, night } = visit()
  const legs = moth.group.children.filter((c) => c.geometry?.parameters?.heightSegments === 21)
  assert.equal(legs.length, 6)
  at(71)
  const rest = flowers[0].holds.map((p) => p.clone())
  const pressed = at(76)
  const claws = moth.group.getObjectByName('Tarsal claws')
  assert.equal(claws.count, 12)
  const check = (p, index) => {
    const f = p.flowers[index]
    const holds = flowers[index].holds
    assert.equal(new Set(holds).size, 6)
    for (let i = 0; i < 6; i++) {
      const attr = legs[i].geometry.attributes.position
      const center = V()
      for (let j = 0; j < 8; j++) center.add(V().fromBufferAttribute(attr, attr.count - 9 + j))
      const foot = onMoth(p.moth, center.multiplyScalar(1 / 8))
      assert.ok(foot.distanceTo(inFlower(f, holds[i])) < 0.00001)
      const roots = [0, 1].map((j) => V().fromArray(claws.instanceMatrix.array, (i * 2 + j) * 16 + 12))
      assert.ok(roots[0].distanceTo(roots[1]) > 0.01)
      assert.ok(roots.every((v) => v.distanceTo(center) < 0.032))
    }
  }
  check(pressed, 0)
  const loads = flowers[0].holds.map((p, i) => p.distanceTo(rest[i]))
  assert.ok(loads.every((d) => d > 0.09 && d < 0.28))
  night.act('wind')
  const leaving = at(76.36)
  assert.equal(leaving.moth.supportTarget, 0)
  assert.equal(night.world.target, 1)
  assert.ok(leaving.flowers[0].canopy.feet.some((f) => f.load > 0.1))
  at(80)
  assert.deepEqual(flowers[0].holds, rest)
  check(at(105), 1)
  check(at(76), 0)
  assert.deepEqual(
    flowers[0].holds.map((p, i) => p.distanceTo(rest[i])),
    loads
  )
})

test('grains roll into actual guard hairs, leave a stain and bend the receptive papillae locally', () => {
  const { at, flowers, moth, night } = visit()
  const coat = moth.group.getObjectByName('Guard hairs').geometry.attributes
  const cells = flowers[1].core.getObjectByName('Stigma papillae')
  const before = cells.instanceMatrix.array.slice()
  const film = flowers[1].core.getObjectByName('Stigma film')
  const sheet = film.getObjectByName('Stigma surface film')
  const { position: skin, normal, color: tint } = sheet.geometry.attributes
  const dry = skin.array.slice()
  // Every edge belongs to two faces, including the seams between pools.
  const edges = new Map()
  const indices = sheet.geometry.index.array
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i]
    const b = indices[i % 3 === 2 ? i - 2 : i + 1]
    const key = Math.min(a, b) * skin.count + Math.max(a, b)
    edges.set(key, (edges.get(key) ?? 0) + 1)
  }
  assert.ok(edges.size > 1000 && Array.from(edges.values()).every((n) => n === 2))
  const opacity = Array.from({ length: tint.count }, (_, i) => tint.getW(i))
  assert.ok(Math.max(...opacity) - Math.min(...opacity) > 0.4)
  const initial = film.count
  assert.ok(initial > 0 && film.material.transparent)
  const clean = coat.color.array.slice()
  const normals = coat.normal.array.slice()
  at(75.12)
  const start = night.world.pollen[0].local.clone()
  at(75.6)
  const grain = night.world.pollen[0]
  assert.ok(start.distanceTo(grain.local) > 0.004 && start.distanceTo(grain.local) < grain.radius)
  for (const t of [79, 88, 104.8]) {
    at(t)
    for (const g of night.world.pollen) {
      if (g.place !== 'coat') continue
      let count = 0
      for (let i = shaftVertices - 1; i < coat.position.count; i += shaftVertices) {
        const d = V().fromBufferAttribute(coat.position, i).distanceTo(g.local)
        if (Math.abs(d - g.radius) >= 1e-6) continue
        count++
        // Section centres stay outside the shell and turn progressively
        // round the sides of the grain. Check the actual rendered vertices.
        let prior, tangent
        for (let k = i - shaftVertices + 1; k <= i - 1; k += 4) {
          const point =
            k === i - 1
              ? V().fromBufferAttribute(coat.position, i)
              : V()
                  .fromBufferAttribute(coat.position, k)
                  .lerp(V().fromBufferAttribute(coat.position, k + 2), 0.5)
          assert.ok(point.distanceTo(g.local) >= g.radius - 1e-6)
          if (prior) {
            const next = point.clone().sub(prior)
            if (tangent) assert.ok(next.angleTo(tangent) < Math.PI * 0.45)
            tangent = next
          }
          prior = point
        }
      }
      assert.ok(count >= 3, 'missing contact for grain ' + g.id + ' at ' + t)
    }
  }
  at(106)
  assert.equal(night.world.pollen[0].place, 'stigma')
  assert.notDeepEqual(coat.color.array, clean)
  const wet = cells.instanceMatrix.array.slice()
  const pressed = skin.array.slice()
  const changed = dry.filter((x, i) => Math.abs(x - pressed[i]) > 1e-7).length
  assert.ok(changed > 90 && changed < dry.length / 3)
  assert.ok(normal.array.every(Number.isFinite))
  assert.ok(film.count > initial)
  const necks = film.instanceMatrix.array.slice(0, film.count * 16)
  let moved = 0
  for (let i = 0; i < wet.length; i += 16) {
    if (wet[i + 13] !== before[i + 13]) moved++
  }
  assert.ok(moved > 3 && moved < cells.count / 3)
  at(72)
  assert.equal(film.count, initial)
  assert.deepEqual(coat.color.array, clean)
  assert.deepEqual(coat.normal.array, normals)
  assert.deepEqual(cells.instanceMatrix.array, before)
  assert.deepEqual(skin.array, dry)
  at(106)
  assert.deepEqual(skin.array, pressed)
  assert.deepEqual(cells.instanceMatrix.array, wet)
  assert.deepEqual(film.instanceMatrix.array.subarray(0, film.count * 16), necks)
})

test('liquid necks stay on the turning shell and actual tips, break, recede and rewind', () => {
  const { at, night, moth } = visit()
  const scene = new T.Scene()
  const draw = createPollen(scene, night.seed)
  const strands = scene.getObjectByName('Receding liquid threads')
  const hair = moth.group.getObjectByName('Guard hairs').geometry.attributes.position
  const step = night.seek(112 * FPS).pollen[0].deposited
  function inspect(offset, selected = 0) {
    const p = at((step + offset) / FPS)
    const w = night.world
    const g = w.pollen[0]
    draw(p, w, selected)
    const links = []
    for (let i = 0; i < strands.count; i++) {
      if (strands.userData.grainIndices[i] !== 0) continue
      const m = new T.Matrix4()
      strands.getMatrixAt(i, m)
      links.push(m)
    }
    return { p, links, center: pollenPoint(p, g), pose: pollenOrientation(p, g), r: g.radius }
  }
  assert.equal(inspect(-1).links.length, 0)
  const start = inspect(4)
  assert.equal(start.links.length, 8)
  const points = []
  for (let j = shaftVertices - 1; j < hair.count; j += shaftVertices)
    points.push(onMoth(start.p.moth, V().fromBufferAttribute(hair, j)))
  const poles = []
  for (let i = 0; i < start.links.length; i += 2) {
    const a = start.links[i],
      b = start.links[i + 1]
    const base = V().setFromMatrixPosition(a)
    const tip = V().setFromMatrixPosition(b)
    assert.ok(points.some((v) => v.distanceTo(tip) < 2e-6))
    assert.ok(Math.abs(base.distanceTo(start.center) - 0.957 * start.r) < 2e-6)
    const middle = (m) => V(0, 1, 0).applyMatrix4(m)
    assert.ok(middle(a).distanceTo(middle(b)) < 0.0007)
    poles.push(base.sub(start.center).normalize().applyQuaternion(start.pose.clone().invert()))
  }
  const after = inspect(29)
  assert.equal(after.links.length, 4)
  assert.ok(start.pose.angleTo(after.pose) > 0.04)
  for (const [i, m] of after.links.entries()) {
    const anchor = V().setFromMatrixPosition(m).sub(after.center).normalize()
    assert.ok(anchor.distanceTo(poles[i].applyQuaternion(after.pose)) < 0.0002)
    assert.ok(V().setFromMatrixScale(m).y < 0.15 * after.r)
  }
  assert.equal(inspect(103).links.length, 0)
  assert.deepEqual(inspect(4, 1).links, start.links)
})

test('powder piles flank the moving brush and replay identically when opening a late shot first', () => {
  const { at, flowers, night, moth } = visit()
  const anchor = flowers[0].core.getObjectByName('Loose anther powder')
  const grit = moth.group.getObjectByName('Carried powder')
  const hair = moth.group.getObjectByName('Guard hairs').geometry.attributes.position
  at(74)
  const rest = anchor.instanceMatrix.array.slice()
  const sizes = Array.from({ length: anchor.count }, (_, j) =>
    V()
      .fromArray(rest, 16 * j + 4)
      .length()
  )
  assert.ok(Math.min(...sizes) * 8 < Math.max(...sizes))
  assert.ok(Math.max(...sizes) < Math.min(...night.world.pollen.map((g) => g.radius)))
  assert.equal(grit.count, 0)
  const moved = () =>
    sizes.filter(
      (_, i) =>
        V()
          .fromArray(rest, 16 * i + 12)
          .distanceTo(V().fromArray(anchor.instanceMatrix.array, 16 * i + 12)) > 0.0001
    ).length
  at(75.6)
  const picking = moved()
  assert.ok(picking > 0)
  at(77.2)
  assert.ok(night.world.pollen[0].rake.back > 0 && night.world.pollen[0].rake.forward > 0)
  assert.ok(moved() > picking && moved() < anchor.count)
  assert.equal(night.world.pollen.length, GRAINS)
  const later = at(86)
  assert.ok(grit.count > 0 && grit.count <= 4 * night.world.pollen.filter((g) => g.picked).length)
  const ends = new Set()
  for (let k = 0; k < hair.count; k += shaftVertices)
    for (let j = shaftVertices - 10; j < shaftVertices; j++)
      ends.add(
        V()
          .fromBufferAttribute(hair, k + j)
          .toArray()
          .join()
      )
  for (let j = 0; j < grit.count; j++)
    assert.ok(
      ends.has(
        V()
          .fromArray(grit.instanceMatrix.array, 16 * j + 12)
          .toArray()
          .join()
      )
    )
  const swept = anchor.instanceMatrix.array.slice()
  at(108)
  assert.deepEqual(anchor.instanceMatrix.array, swept)
  const tex = new T.Texture()
  const fresh = createFlower(new T.Scene(), { silk: tex, pollen: tex }, false, night.seed, {
    reserve() {},
    put() {},
  })
  fresh.update(later.flowers[0])
  assert.deepEqual(fresh.core.getObjectByName('Loose anther powder').instanceMatrix.array, swept)
  at(73)
  assert.equal(grit.count, 0)
  assert.deepEqual(anchor.instanceMatrix.array, rest)
  at(86)
  assert.deepEqual(anchor.instanceMatrix.array, swept)
  at(76)
  night.act('wind')
  at(86)
  assert.notDeepEqual(anchor.instanceMatrix.array, swept)
  assert.equal(night.world.pollen.length, GRAINS)
})

test('residue stays on the brushed surfaces while a deposited grain gradually wets and replays', () => {
  const { at, night, flowers, moth } = visit()
  const powder = flowers[0].core.getObjectByName('Pollen residue')
  const stains = moth.group.getObjectByName('Pollen residue')
  const coat = moth.group.getObjectByName('Guard hairs').geometry.attributes.position
  const film = flowers[1].core.getObjectByName('Wetting fronts')
  const trapped = flowers[1].core.getObjectByName('Trapped powder')
  at(85)
  assert.equal(powder.count, 3 * night.world.pollen.filter((g) => g.imprint).length)
  const marks = powder.instanceMatrix.array.slice(0, powder.count * 16)
  assert.equal(stains.count, 0)
  assert.equal(film.count, 0)
  assert.equal(trapped.count, 0)
  const read = (t) => {
    at(t)
    assert.equal(film.count, night.world.pollen.filter((g) => g.deposited && g.deposited < t * FPS).length)
    const matrix = new T.Matrix4()
    film.getMatrixAt(0, matrix)
    return V().setFromMatrixScale(matrix)
  }
  const onset = read(105.4),
    rising = read(106),
    settled = read(107.5)
  assert.ok(onset.x < rising.x && rising.x < settled.x)
  assert.ok(onset.y < rising.y && rising.y < settled.y)
  assert.deepEqual(read(114), settled)
  assert.ok(trapped.count >= film.count && trapped.count <= film.count * 3)
  const rim = []
  const place = new T.Matrix4()
  const surface = film.geometry.attributes.position
  for (let i = 0; i < film.count; i++) {
    film.getMatrixAt(i, place)
    for (let j = 0; j < surface.count; j++) rim.push(V().fromBufferAttribute(surface, j).applyMatrix4(place))
  }
  for (let i = 0; i < trapped.count; i++) {
    const point = V().fromArray(trapped.instanceMatrix.array, i * 16 + 12)
    assert.ok(rim.some((v) => v.distanceTo(point) < 1e-6))
  }
  assert.deepEqual(powder.instanceMatrix.array.subarray(0, powder.count * 16), marks)
  assert.ok(stains.count > 0)
  const vertices = new Set()
  for (let i = 0; i < coat.count; i++) vertices.add(V().fromBufferAttribute(coat, i).toArray().join())
  for (let i = 0; i < stains.count; i++)
    assert.ok(
      vertices.has(
        V()
          .fromArray(stains.instanceMatrix.array, i * 16 + 12)
          .toArray()
          .join()
      )
    )
  at(71)
  assert.equal(stains.count + powder.count + film.count + trapped.count, 0)
  assert.deepEqual(read(106), rising)
})

test('each settled grain touches a papilla or its liquid film after the moth leaves', () => {
  const { at, flowers, night } = visit()
  const f = at(115).flowers[1]
  const surfaces = ['Stigma papillae', 'Stigma film'].map((name) => flowers[1].core.getObjectByName(name))
  const matrix = new T.Matrix4()
  const point = V()
  function touches(mesh, center, radius) {
    const position = mesh.geometry.attributes.position
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix)
      if (point.setFromMatrixPosition(matrix).distanceTo(center) > radius + 0.04) continue
      for (let j = 0; j < position.count; j++) {
        point.fromBufferAttribute(position, j).applyMatrix4(matrix)
        if (point.distanceToSquared(center) < radius * radius) return true
      }
    }
    return false
  }
  const settled = night.world.pollen.filter((g) => g.place === 'stigma')
  assert.ok(settled.length > 1)
  const detached = settled.filter((g) => !surfaces.some((mesh) => touches(mesh, g.local, g.radius / f.scale)))
  assert.deepEqual(
    detached.map((g) => g.id),
    []
  )
})
