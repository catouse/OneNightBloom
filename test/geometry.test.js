import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { DEFAULT_SEED, FPS, Night, V, pollenPoint, sample } from '../src/simulation.js'
import { createFlower } from '../src/flower.js'
import { createPollen } from '../src/moth.js'

test('the mesh swells, unfurls in layers, and returns to the same shape on rewind', () => {
  const texture = new T.Texture()
  const flower = createFlower(new T.Scene(), { silk: texture, pollen: texture }, false, DEFAULT_SEED, {
    reserve() {},
    put() {},
  })
  const { position, uv } = flower.petals.model.geometry.attributes
  const night = new Night()
  let width = 0
  while (uv.getY(width) === 0) width++
  const rows = Math.round(1 / uv.getY(width))
  const read = (t) => {
    const p = sample(night.seek(Math.round(t * FPS)))
    flower.update(p.flowers[0], p.env)
    return [0, 13, 24, 33].map((petal) => {
      let length = 0,
        tip
      for (let r = 0; r <= rows; r++) {
        const i = (petal * (rows + 1) + r) * width + Math.floor(width / 2)
        const center = V().fromBufferAttribute(position, i)
        if (tip) length += center.distanceTo(tip)
        tip = center
      }
      return { length, tip, radius: Math.hypot(tip.x, tip.y) }
    })
  }
  const closed = read(0),
    swelling = read(7),
    opening = read(26)
  const next = read(26 + 1 / FPS),
    open = read(70)
  for (let i = 0; i < 4; i++) {
    assert.ok(swelling[i].length > closed[i].length && open[i].length > swelling[i].length)
    assert.ok(closed[i].radius < 0.5 && open[i].radius > 8)
    assert.ok(next[i].tip.distanceTo(opening[i].tip) < 0.05)
    if (i) assert.ok(opening[i].radius < opening[i - 1].radius)
  }
  assert.deepEqual(read(26), opening)
})

test('the marked grain stays attached, and neighbours pass around it during both transfers', () => {
  const scene = new T.Scene(),
    night = new Night()
  const update = createPollen(scene, DEFAULT_SEED)
  const pollen = scene.children.find((o) => o.userData.subject === 'pollen')
  const grains = pollen.children.find((o) => o.isInstancedMesh)
  const marked = pollen.children.find((o) => o.isGroup)
  const matrix = new T.Matrix4()
  for (let i = 69 * FPS; i <= 120 * FPS; i++) {
    const w = night.seek(i),
      p = sample(w)
    update(p, w)
    const center = pollenPoint(p, w.pollen[0])
    assert.ok(center.distanceTo(marked.position) < 1e-8)
    for (let j = 0; j < grains.count; j++) {
      grains.getMatrixAt(j, matrix)
      const pos = V().setFromMatrixPosition(matrix)
      const radius = V().setFromMatrixScale(matrix).x
      assert.ok(
        pos.distanceTo(center) >= marked.scale.x + radius,
        'overlap at step ' + i + ' with grain ' + (j + 2)
      )
    }
  }
})

test('the seeded pollen clusters sit on the rendered anther and share a comparable scale', () => {
  const texture = new T.Texture()
  const flower = createFlower(new T.Scene(), { silk: texture, pollen: texture }, false, DEFAULT_SEED, {
    reserve() {},
    put() {},
  })
  const w = new Night().seek(74 * FPS)
  flower.update(sample(w).flowers[0])
  const anthers = flower.core.children[0]
  const { index, attributes } = anthers.geometry
  const matrix = new T.Matrix4()
  anthers.getMatrixAt(0, matrix)
  const points = Array.from({ length: attributes.position.count }, (_, i) =>
    V().fromBufferAttribute(attributes.position, i).applyMatrix4(matrix)
  )
  const face = new T.Triangle(),
    point = V()
  let neighbours = 0
  for (const g of w.pollen) {
    assert.ok(g.radius > w.pollen[0].radius / 2)
    let d = Infinity
    for (let i = 0; i < index.count; i += 3) {
      face.set(points[index.getX(i)], points[index.getX(i + 1)], points[index.getX(i + 2)])
      face.closestPointToPoint(g.local, point)
      d = Math.min(d, point.distanceTo(g.local))
    }
    assert.ok(d < g.radius, 'detached grain ' + g.id)
    if (w.pollen.some((h) => g !== h && g.local.distanceTo(h.local) < h.radius + g.radius + 0.008)) neighbours++
  }
  assert.ok(neighbours > w.pollen.length / 2)
})
