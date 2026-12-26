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
    const center = pollenPoint(p, w.pollen[0].place)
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
