// Check a sightline through the actual deformed geometry, independently of rasterisation.
import * as T from 'three'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { Night, FPS, sample, pollenPoint, V } from '../src/simulation.js'
import { framing, visibleHit } from '../src/camera.js'
import { createFlower } from '../src/flower.js'
import { createMoth, createPollen } from '../src/moth.js'
import { createGarden } from '../src/garden.js'

const seed = Number(process.argv[2]) || 528
const aspect = Number(process.argv[3]) || 16 / 9
const gust = Number(process.argv[4]) || 0
const stride = Math.max(1, Math.floor(Number(process.argv[5]) || 4))
const water = process.argv[6] === 'drop'
const night = new Night(seed)
const scene = new T.Scene()
const drops = []
const dew = {
  reserve() {
    return drops.push({}) - 1
  },
  put(id, pos, r, n) {
    Object.assign(drops[id], { pos, r, n: n.clone() })
  },
}
function cutout(name) {
  const path = fileURLToPath(new URL('../public/textures/' + name + '.webp', import.meta.url))
  const data = execFileSync('magick', [path, '-resize', '192x192!', '-depth', '8', 'rgba:-'])
  const tex = new T.Texture()
  tex.userData.mask = { data, width: 192, height: 192 }
  return tex
}
const maps = { wings: cutout('wings'), silk: new T.Texture(), pollen: new T.Texture(), fur: new T.Texture() }
const flowers = [false, true].map((second) => createFlower(scene, maps, second, seed, dew))
const moth = createMoth(scene, maps, seed, flowers)
const pollen = createPollen(scene, seed)
const garden = createGarden(scene, cutout('leaf'), seed, dew, new T.Texture())
const ray = new T.Raycaster()
const blockers = []
scene.traverse((o) => {
  if (o.isMesh) {
    if (o.parent.parent?.userData.subject === 'pollen') return
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere()
    blockers.push(o)
  }
})
const names = new Map()
scene.children.forEach((obj, i) =>
  obj.traverse((m) =>
    names.set(m, (obj.userData.subject || 'plant' + i) + '/' + (m.parent?.children.indexOf(m) ?? 0))
  )
)
let frames = 0,
  blocked = 0,
  first = true,
  longest = 0,
  run = 0,
  lastView,
  biggest = 0
for (let i = (water ? 34 : 69) * FPS; i <= (water ? 52 : 120) * FPS; i += stride) {
  if (gust && night.world.step < gust * FPS && i >= gust * FPS) {
    night.seek(gust * FPS)
    night.act('wind')
  }
  const w = night.seek(i)
  const p = sample(w)
  flowers.forEach((f, j) => f.update(p.flowers[j], p.env))
  garden.update(p, 900)
  moth.update(p, w)
  const shot = framing(water ? 'drop' : 'pollen', p, w, aspect)
  pollen(p, w)
  scene.updateMatrixWorld()
  const pos = V()
    .setFromSphericalCoords(shot.distance, Math.PI / 2 - shot.pitch, shot.yaw)
    .add(shot.center)
  const drop = p.water.drops[0]
  const dest = water ? drop.pos.clone() : pollenPoint(p, w.pollen[0])
  const distance = dest.distanceTo(pos)
  if (lastView) biggest = Math.max(biggest, (Math.abs(shot.distance - lastView.distance) * FPS) / stride)
  lastView = shot
  ray.set(pos, dest.sub(pos).normalize())
  ray.far = distance - (water ? 0.77 * drop.r : 0.91 * w.pollen[0].radius)
  ray.near = 0.01
  const hit = ray.intersectObjects(blockers, false).find(visibleHit)
  const bead = drops.find((d) => {
    if (!d.r || (water && d.pos === drop.pos)) return false
    const s = ray.ray.direction.dot(d.pos.clone().sub(pos))
    return s > 0 && s < ray.far && ray.ray.distanceSqToPoint(d.pos) < d.r * d.r
  })
  frames++
  if (hit || bead) {
    if (first)
      console.log(
        'blocked from',
        i / FPS,
        'by',
        hit ? names.get(hit.object) : 'water',
        'depth gap',
        distance - (hit?.distance ?? 0),
        'camera',
        pos.toArray()
      )
    blocked++
    run++
    first = false
    longest = Math.max(longest, run)
  } else {
    if (!first) console.log('clear at', i / FPS)
    first = true
    run = 0
  }
}
console.log({ seed, aspect, gust, stride, frames, blocked, longest, maxDollySpeed: biggest })
if (blocked) process.exitCode = 1
