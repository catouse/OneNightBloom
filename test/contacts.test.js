import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Matrix4, Ray, Scene, Texture } from 'three'
import { FPS, Night, sample, V } from '../src/simulation.js'
import { createFlower } from '../src/flower.js'

function specimen(second = false) {
  const n = new Night(),
    map = new Texture()
  const flower = createFlower(new Scene(), { silk: map, pollen: map }, second, n.seed, { reserve() {}, put() {} })
  const draw = (t) => {
    const f = sample(n.seek(t * FPS)).flowers[Number(second)]
    flower.update(f)
    return f
  }
  return { flower, draw }
}

// Independent of the constraints. Index the rendered triangles in centimetre
// cubes and look for actual segment / triangle intersections on either face.
function intersects(geometry, start = 0) {
  const { position, epidermis, uv } = geometry.attributes
  const triangles = geometry.index.array,
    cells = new Map()
  const a = V(),
    b = V(),
    c = V(),
    hit = V(),
    ray = new Ray()
  const key = (x, y, z) => x + 64 * y + 4096 * z
  function read(i) {
    a.fromBufferAttribute(position, triangles[i])
    b.fromBufferAttribute(position, triangles[i + 1])
    c.fromBufferAttribute(position, triangles[i + 2])
  }
  for (let i = 0; i < triangles.length; i += 3) {
    const k = triangles[i]
    if (uv.getY(k) < start || epidermis.getX(k) < 13) continue
    read(i)
    for (let x = Math.floor(Math.min(a.x, b.x, c.x)); x <= Math.max(a.x, b.x, c.x); x++)
      for (let y = Math.floor(Math.min(a.y, b.y, c.y)); y <= Math.max(a.y, b.y, c.y); y++)
        for (let z = Math.floor(Math.min(a.z, b.z, c.z)); z <= Math.max(a.z, b.z, c.z); z++) {
          const id = key(x, y, z)
          if (!cells.has(id)) cells.set(id, [])
          cells.get(id).push(i)
        }
  }
  return (p, q, ignore = -1) => {
    ray.origin.copy(p)
    ray.direction.subVectors(q, p).normalize()
    const length = p.distanceToSquared(q)
    for (let x = Math.floor(Math.min(p.x, q.x)); x <= Math.max(p.x, q.x); x++)
      for (let y = Math.floor(Math.min(p.y, q.y)); y <= Math.max(p.y, q.y); y++)
        for (let z = Math.floor(Math.min(p.z, q.z)); z <= Math.max(p.z, q.z); z++)
          for (const i of cells.get(key(x, y, z)) ?? []) {
            if (epidermis.getX(triangles[i]) === ignore) continue
            read(i)
            if (ray.intersectTriangle(a, b, c, false, hit) && hit.distanceToSquared(p) <= length) return true
          }
    return false
  }
}

test('filaments stay inside both real corollas from bud to landing', () => {
  for (const second of [false, true]) {
    const { flower, draw } = specimen(second)
    const { position } = flower.core.getObjectByName('Filaments').geometry.attributes
    const rows = position.count / (6 * flower.tips.length)
    const point = V(),
      last = V(),
      v = V()
    for (const age of [0, 33, 39, 49, 58, 75]) {
      const f = draw(age + (second ? 35 : 0))
      const cuts = intersects(flower.petals.model.geometry)
      for (let k = 0; k < position.count; k += 6) {
        point.set(0, 0, 0)
        for (let i = 0; i < 5; i++) point.add(v.fromBufferAttribute(position, k + i))
        point.multiplyScalar(f.core / 5)
        if ((k / 6) % rows) assert.ok(!cuts(last, point), `filament ${Math.floor(k / 6 / rows)} at ${age}s`)
        last.copy(point)
      }
    }
  }
})

test('a brushing anther tilts, carries its dust in its own frame, then relaxes', () => {
  const { flower, draw } = specimen()
  const [anthers, dust] = flower.core.children
  function capture(t) {
    draw(t)
    return flower.tips.slice(1).map((_, i) => {
      const matrix = new Matrix4()
      anthers.getMatrixAt(i + 1, matrix)
      const axis = V().setFromMatrixColumn(matrix, 0).normalize()
      const site = V()
        .fromArray(dust.instanceMatrix.array, i * 17 * 16 + 12)
        .applyMatrix4(matrix.invert())
      return { axis, site }
    })
  }
  const rest = capture(0),
    touch = capture(44),
    free = capture(69)
  const yielding = touch.filter(({ axis, site }, i) => {
    assert.ok(site.distanceTo(rest[i].site) < 1e-5)
    const angle = axis.angleTo(rest[i].axis)
    return angle > 0.14 && free[i].axis.angleTo(rest[i].axis) < angle * 0.5
  })
  assert.ok(yielding.length > 5)
  assert.deepEqual(capture(44), touch)
})

test('the folded margins, centres and shoulders separate on both flowers, including inserted rows', () => {
  for (const second of [false, true]) {
    const { flower, draw } = specimen(second)
    const geometry = flower.petals.model.geometry
    const { position, epidermis, uv } = geometry.attributes
    const v = geometry.index.array,
      p = V(),
      q = V()
    const cols = second ? 14 : 20
    for (const age of [0, 13, 16, 29, 33, 39, 49, 68]) {
      draw(age + (second ? 35 : 0))
      const cuts = intersects(geometry, 0.32)
      for (let j = 0; j < v.length; j += 6) {
        const k = v[j],
          id = epidermis.getX(k)
        if (id < 13 || uv.getY(k) < 0.33 || epidermis.getW(k) !== 0) continue
        for (let i = 0; i <= 4; i++) {
          const col = Math.round((i * cols) / 4)
          p.fromBufferAttribute(position, k + col)
          q.fromBufferAttribute(position, v[j + 1] + col)
          assert.ok(!cuts(p, q, id), `petal ${id} at ${age}s, column ${col}`)
        }
      }
    }
  }
})

test('a folded edge slides continuously and rewinds to the same surface', () => {
  const { flower, draw } = specimen()
  const { position } = flower.petals.model.geometry.attributes
  function vertices(step) {
    draw(step / FPS)
    return position.array.slice()
  }
  const a = vertices(937),
    b = vertices(938)
  let largest = 0
  for (let i = 0; i < a.length; i++) largest = Math.max(largest, Math.abs(b[i] - a[i]))
  assert.ok(largest > 0 && largest < 0.025)
  draw(67)
  assert.deepEqual(vertices(938), b)
})

test('the wet tip sags, rebounds when the drop falls and settles under gravity', () => {
  const night = new Night()
  function tip(t) {
    const w = night.seek(t * FPS)
    const { tipFlex, tipSpeed, waterLoad } = w.blooms[0].petals[w.water.drops[0].petal]
    return { tipFlex, tipSpeed, waterLoad }
  }
  const dry = tip(38),
    wet = tip(44),
    released = tip(44.2),
    recoil = tip(44.7),
    rest = tip(46)
  assert.ok(wet.waterLoad > dry.waterLoad && wet.tipFlex > dry.tipFlex + 0.07)
  assert.ok(!released.waterLoad && released.tipSpeed < -0.1)
  assert.ok(recoil.tipFlex < rest.tipFlex && Math.abs(rest.tipSpeed) < 0.01)
  assert.deepEqual(tip(44), wet)
})
