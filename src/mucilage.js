import * as T from 'three'
import { ConvexHull } from 'three/addons/math/ConvexHull.js'
import { FPS, GRAINS, TAU, V, smooth } from './anatomy.js'
import { instance, instances, mesh, surface } from './geometry.js'
import { pollenOrientation } from './pollen.js'

// The roots lie on a convex lobe. Triangulate there once, before the
// crowns lean into each other. Each edge shares a low point between two
// wetted shoulders, with a shallow pool where three cells meet.
export function mantle(parent, tips, dew) {
  const roots = tips.map((b) => b.root)
  const ids = new Map(roots.map((p, i) => [p, i]))
  const nodes = []
  const indices = []
  const halves = new Map()
  function node(cells, sag) {
    const normal = V()
    let water = 0
    for (const b of cells) {
      normal.add(b.normal)
      water += b.sap / cells.length
    }
    const offset = normal.setLength(-sag * (1 - 0.54 * water))
    return nodes.push({ cells, offset, water }) - 1
  }
  for (const b of tips) {
    b.surface = V()
    node([b], 0)
  }
  function halfway(i, j) {
    const key = Math.min(i, j) * tips.length + Math.max(i, j)
    if (!halves.has(key)) {
      const span = Math.min(0.029, roots[i].distanceTo(roots[j]))
      halves.set(key, node([tips[i], tips[j]], 0.14 * span))
    }
    return halves.get(key)
  }
  for (const { edge } of new ConvexHull().setFromPoints(roots).faces) {
    const i = ids.get(edge.head().point)
    const j = ids.get(edge.next.head().point)
    const k = ids.get(edge.prev.head().point)
    const mid = node([tips[i], tips[j], tips[k]], 0.0048)
    for (const [a, b] of [
      [i, j],
      [j, k],
      [k, i],
    ]) {
      const side = halfway(a, b)
      indices.push(a, side, mid, side, b, mid)
    }
  }
  const geometry = new T.BufferGeometry()
  const position = new T.BufferAttribute(new Float32Array(nodes.length * 3), 3)
  const tint = new T.BufferAttribute(new Float32Array(nodes.length * 4), 4)
  geometry.setAttribute('position', position.setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('color', tint.setUsage(T.DynamicDrawUsage))
  geometry.setIndex(indices)
  geometry.boundingSphere = parent.boundingSphere
  const liquid = new T.MeshStandardMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    roughness: 0.11,
  })
  liquid.onBeforeCompile = (shader) => {
    dew.wet(shader)
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      outgoingLight+=.32*glints(reflected,67.)+.18*gardenReflection(reflected,1.65);
      diffuseColor.a=min(.89,diffuseColor.a*(.73+1.64*grazing));
      #include <opaque_fragment>
    `
    )
  }
  const skin = mesh(parent, geometry, liquid, false)
  skin.name = 'Stigma surface film'
  const point = V()
  return () => {
    for (const b of tips) {
      b.surface.lerpVectors(b.root, b.cap, 0.94 + 0.39 * b.sap + b.wet * b.bend * 0.28)
    }
    for (let i = 0; i < nodes.length; i++) {
      const { cells, offset, water } = nodes[i]
      let pool = 0
      point.set(0, 0, 0)
      for (const b of cells) {
        point.add(b.surface)
        pool += b.wet * b.bend
      }
      pool /= cells.length
      point.divideScalar(cells.length).addScaledVector(offset, 1 - 0.73 * pool)
      position.setXYZ(i, point.x, point.y, point.z)
      tint.setXYZW(i, 1, 0.79 + 0.11 * water, 0.51 + 0.19 * water, 0.08 + 0.51 * water + 0.26 * pool)
    }
    position.needsUpdate = tint.needsUpdate = true
    geometry.computeVertexNormals()
  }
}

// A liquid neck consists of two tapered halves. Initially they join at
// their thinnest ring. As the tips withdraw the ends recoil independently,
// leaving a glistening footprint attached to the rotating pollen wall.
export function liquidThreads(parent, dew) {
  const shape = surface(9, 8, (u, v) => {
    const a = TAU * u
    const width = (0.24 + 0.91 * (1 - v) ** 3) * (1 + 0.08 * Math.sin(3 * a + v))
    return V(width * Math.cos(a), v, -width * Math.sin(a))
  })
  const liquid = new T.MeshStandardMaterial({
    color: 0xffdf93,
    roughness: 0.117,
    transparent: true,
    opacity: 0.78,
  })
  if (dew?.wet) {
    liquid.onBeforeCompile = (shader) => {
      dew.wet(shader)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        /* glsl */ `
        outgoingLight+=.53*glints(reflected,30.)+(.27+.54*grazing)*gardenReflection(reflected,1.65);
        #include <opaque_fragment>
      `
      )
    }
  }
  const threads = instances(parent, liquid, GRAINS * 8, shape, false)
  threads.name = 'Receding liquid threads'
  threads.instanceMatrix.setUsage(T.DynamicDrawUsage)
  threads.count = 0
  const ids = (threads.userData.grainIndices = [])
  const pose = new T.Quaternion()
  const pole = V(),
    wall = V(),
    axis = V()
  return (p, grains, centers, near) => {
    threads.visible = near
    threads.count = 0
    if (!near || !p.grips) return
    for (const g of grains) {
      const i = g.id - 1
      const marks = p.grips[i]?.marks
      if (!marks) continue
      const age = p.t - g.deposited / FPS
      pollenOrientation(p, g, pose)
      for (const mark of marks) {
        pole.copy(mark.pole).applyQuaternion(pose)
        wall.copy(centers[i]).addScaledVector(pole, g.radius * 0.957)
        axis.subVectors(mark.tip, wall)
        const gap = axis.length()
        if (gap < 0.00001) continue
        axis.divideScalar(gap)
        // A sliding tine draws a shorter strand than one pulling normally.
        const pull = smooth(-0.39, 0.66, axis.dot(pole))
        const span = g.radius * (0.51 + 0.63 * g.tack) * (0.71 + 0.29 * pull)
        const stretch = Math.max(gap / span, age / 0.21)
        const broken = smooth(1, 1.61, stretch)
        const half = 0.509 * Math.min(gap, span) * (1 - broken)
        const r = g.radius * (0.092 + g.tack * 0.058) * smooth(0, 0.055, age)
        const width = (r * (0.71 + 0.29 * pull)) / Math.sqrt(1 + Math.min(1, stretch))
        const stain = r * (1 - smooth(0.32, 1.6, age))
        if (stain < 0.00008) continue
        // The contact patch flattens onto the exine after the neck snaps.
        axis.lerp(pole, broken).normalize()
        ids[threads.count] = i
        const foot = width * (1 - broken) + 1.36 * stain * broken
        instance(threads, threads.count++, wall, foot, half + broken * stain * 0.86, foot, axis)
        if (half < 0.00005) continue
        ids[threads.count] = i
        axis.subVectors(wall, mark.tip).normalize()
        instance(threads, threads.count++, mark.tip, width, half, width, axis)
      }
    }
    if (threads.count) {
      threads.instanceMatrix.needsUpdate = true
      threads.boundingSphere = null
    }
  }
}
