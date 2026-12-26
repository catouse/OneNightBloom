import * as T from 'three'
import { LOBE, STIGMA, STIGMA_OFFSET, V, TAU, random, onMoth, smooth } from './anatomy.js'
import { tube, combine, instance, instances, MICRO_CASTERS } from './geometry.js'

const { cos, sin } = Math

// Capillary necks end inside both wet surfaces. Use a fixed neighbour list
// in the unloaded lobe, then update just the endpoints as the papillae flex.
function secretionFilm(core, tips, dew) {
  const links = []
  for (const [i, a] of tips.entries()) {
    let nearest,
      gap = 0.032
    for (let j = 0; j < i; j++) {
      const b = tips[j]
      const d = a.cap.distanceTo(b.cap)
      if (d < 0.81 * (a.r + b.r) || d >= gap) continue
      gap = d
      nearest = b
    }
    if (nearest) links.push([a, nearest])
  }
  const liquid = new T.MeshStandardMaterial({
    color: 0xffe8ad,
    roughness: 0.105,
    transparent: true,
    opacity: 0.51,
    depthWrite: false,
  })
  liquid.onBeforeCompile = dew.wet
  const throat = new T.LatheGeometry(
    [
      [1.09, -1],
      [0.78, -0.64],
      [0.65, -0.19],
      [0.62, 0.24],
      [0.73, 0.69],
      [1, 1],
    ].map(([x, y]) => new T.Vector2(x, y)),
    8
  )
  const film = instances(core, liquid, links.length + tips.length, throat, false)
  film.name = 'Stigma film'
  film.boundingSphere = new T.Sphere(STIGMA.clone(), 0.42)
  film.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const axis = V(),
    mid = V(),
    point = V()
  function bridge(a, b, r) {
    axis.subVectors(b, a)
    const span = axis.length()
    if (span < 0.002 || r < 0.00035) return
    instance(film, film.count++, mid.lerpVectors(a, b, 0.5), r, 0.5 * span, r, axis.normalize())
  }
  function spread() {
    film.count = 0
    for (const [a, b] of links) {
      const d = a.cap.distanceTo(b.cap)
      bridge(a.cap, b.cap, Math.min(a.r, b.r) * 0.86 * smooth(0.039, 0.022, d))
    }
    for (const b of tips) {
      const g = b.contact
      if (!g) continue
      const d = b.cap.distanceTo(g.local)
      const neck = smooth(0.019, 0.003, d - g.r)
      if (!neck || d < g.r) continue
      point.lerpVectors(g.local, b.cap, (0.91 * g.r) / d)
      bridge(b.cap, point, neck * b.r * 0.86)
    }
    film.instanceMatrix.needsUpdate = true
  }
  spread()
  return { film, spread }
}

function secretion(silk, dew, cells) {
  const material = new T.MeshStandardMaterial({
    color: cells ? 0xffecaa : 0xffe495,
    roughness: cells ? 0.24 : 0.39,
    emissive: cells ? 0x765126 : 0x4a340a,
    map: silk,
    bumpMap: silk,
    bumpScale: cells ? 0.00034 : 0.0025,
  })
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      /* glsl */ `
      #include <roughnessmap_fragment>
      float film=texture2D(map,vMapUv*vec2(.65,1.3)).g;
      roughnessFactor=clamp(roughnessFactor+.29*(.53-film),.14,.55);
    `
    )
    dew.wet(shader)
  }
  return material
}

export function stigma(core, rng, second, silk, dew) {
  const material = secretion(silk, dew, false)
  const style = [V(0.12, 0, 0), V(0.06, -0.57, 3), V(-0.39, -0.14, 5.16), V(-0.64, 0.96, 6.76)]
  const lobes = [tube(style, (u) => 0.142 - 0.056 * u, 22, 10)]
  const ends = instances(core, material, 12, new T.SphereGeometry(1, 36, 24))
  const fine = random(second ? 36 : 91)
  const active = second ? 492 : 0
  const shape = new T.SphereGeometry(1, second ? 12 : 7, second ? 8 : 5)
  const shell = shape.attributes.position
  for (let i = 0; i < shell.count; i++) {
    const y = shell.getY(i),
      width = 0.84 + 0.24 * y
    shell.setXYZ(i, shell.getX(i) * width + 0.094 * y * y, y, shell.getZ(i) * width)
  }
  shape.computeVertexNormals()
  const hairs = instances(core, secretion(silk, dew, true), 12 * 117 + active, shape, false)
  hairs.name = 'Stigma papillae'
  hairs.layers.enable(MICRO_CASTERS)
  const tips = []
  const tint = new T.Color()
  let k = 0
  function papilla(root, axis, receptive) {
    const r = (0.0062 + fine() * 0.0078) * (receptive ? 1 : 0.75)
    const h = (0.0059 + 0.0107 * fine()) * (receptive ? 1.3 : 0.8)
    const normal = axis
      .clone()
      .add(V(fine() - 0.5, fine() - 0.5, fine() - 0.5).multiplyScalar(0.46))
      .normalize()
    const pos = root.clone().addScaledVector(normal, h * 0.66)
    tint.setRGB(0.91 + 0.36 * fine(), 0.74 + 0.37 * fine(), 0.39 + 0.56 * fine())
    instance(hairs, k++, pos, r, h, r, normal, tint)
    if (receptive)
      tips.push({
        root,
        normal,
        r,
        h,
        free: pos.addScaledVector(normal, h),
        cap: root.clone().addScaledVector(normal, 1.02 * h),
        bend: 0,
      })
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + (fine() - 0.5) * 0.29
    const start = style[3],
      len = 0.67 + rng() * 0.48
    const end = i
      ? V(-0.64 + len * cos(a), 0.96 + len * sin(a) - 0.13 * cos(3 * a), 6.92 + 0.67 * rng())
      : STIGMA.clone().sub(STIGMA_OFFSET)
    const arc = a + (fine() - 0.5) * 0.77
    const middle = start.clone().add(V(0.41 * cos(arc), 0.35 * sin(arc), 0.31 + fine() * 0.31))
    const stalk = tube([start, middle, end], (u) => 0.058 + 0.026 * sin(u * Math.PI), 21, 12)
    lobes.push(stalk)
    const receptive = !i && second
    const radius = receptive ? LOBE : V(0.072, 0.1, 0.073)
    const orient = new T.Quaternion()
    if (!receptive) orient.setFromUnitVectors(V(0, 1, 0), V(cos(a), sin(a), 0))
    instance(ends, i, end, radius.x, radius.y, radius.z, orient)
    // Each papilla grows from its own spot on the ellipsoid along its
    // inverse-transpose normal. The slightly buried base stays continuous.
    const count = receptive ? active : 69
    for (let j = 0; j < count; j++) {
      const y = (2 * (j + 0.18 + 0.64 * fine())) / count - 1
      const angle = 2.399963 * j + 0.14 * fine()
      const r = Math.sqrt(1 - y * y)
      const dir = V(r * cos(angle), y, r * sin(angle))
      // Perturb the attachment sites as a group without detaching any root.
      dir.addScaledVector(V(sin(7 * y + angle), sin(2.1 * angle), cos(5 * y - angle)), 0.054).normalize()
      const root = dir.clone().multiply(radius).applyQuaternion(orient).add(end)
      papilla(root, dir.divide(radius).applyQuaternion(orient).normalize(), receptive)
    }
    const { position, normal } = stalk.attributes
    for (let j = 0; j < 48; j++) {
      const ix = (10 + Math.floor(j / 6)) * 13 + 2 * (j % 6)
      const t = fine()
      const interp = (attr) =>
        V()
          .fromBufferAttribute(attr, ix)
          .lerp(V().fromBufferAttribute(attr, ix + 1), t)
      papilla(interp(position), interp(normal).normalize(), false)
    }
  }
  hairs.count = k
  combine(core, lobes, material)
  const film = second && secretionFilm(core, tips, dew)
  const axis = V(),
    point = V(),
    delta = V()
  let touched = false
  function press(f) {
    if (!second) return
    const contacts = []
    const v = f.visitor
    const inverse = v && f.q.clone().invert()
    for (const g of f.pollen) {
      if (g.place === 'stigma') contacts.push({ local: g.local, r: g.radius / f.scale })
      if (v && g.place === 'coat') {
        const local = onMoth(v, g.local)
          .sub(f.pos)
          .applyQuaternion(inverse)
          .divideScalar(f.scale * f.core)
        if (local.distanceToSquared(STIGMA) < 0.13) contacts.push({ local, r: g.radius / f.scale })
      }
    }
    if (!contacts.length && !touched) return
    touched = !!contacts.length
    for (let i = 0; i < tips.length; i++) {
      const b = tips[i]
      let bend = 0
      b.contact = null
      for (const g of contacts) {
        const gap = delta.subVectors(b.free, g.local).lengthSq()
        const load = smooth((g.r + 0.021) ** 2, (g.r * 0.82) ** 2, gap)
        if (load <= bend) continue
        bend = load
        b.contact = g
        axis
          .copy(b.normal)
          .addScaledVector(delta.projectOnPlane(b.normal).normalize(), load * 0.89)
          .normalize()
      }
      if (!bend && !b.bend) continue
      b.bend = bend
      if (!bend) axis.copy(b.normal)
      const h = b.h * (1 - 0.58 * bend)
      point.copy(b.root).addScaledVector(axis, h * 0.66)
      b.cap.copy(b.root).addScaledVector(axis, h * 1.02)
      instance(hairs, i, point, b.r, h, b.r, axis)
      hairs.instanceMatrix.needsUpdate = true
    }
    film.spread()
  }
  return { hairs, press, film: film?.film }
}
