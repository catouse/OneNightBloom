import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { Viewer, framing } from '../src/camera.js'
import { Night, FPS, sample, pollenPoint, V } from '../src/simulation.js'
import { wings } from '../src/wings.js'
import { coat } from '../src/coat.js'
import { createFlower } from '../src/flower.js'
import { createMoth, createPollen } from '../src/moth.js'
import { tissueMap } from '../src/tissue.js'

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
  assert.ok(position.getY(6) > before[19] + 0.03)
  assert.ok(Math.abs(position.getY(6) - grain.local.y - grain.radius) < 1e-6)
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
  camera.position.copy(marked.position).add(V(0, 0, 1.56))
  update(p, w, 0, camera)
  assert.equal(marked.children[0].geometry, detail)
  const tint = material.color.clone()
  const orientation = marked.quaternion.clone()
  const location = marked.position.clone()
  update(p, w, 7)
  const matrix = new T.Matrix4()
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
