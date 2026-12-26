import * as T from 'three'
import {
  ANTHER,
  ANTHER_OFFSET,
  STIGMA,
  STIGMA_OFFSET,
  NECTAR,
  V,
  TAU,
  smooth,
  mix,
  random,
  clamp,
} from './simulation.js'
import { tube, combine, instance, instances, mesh, ellipsoid } from './geometry.js'

// From outer sepals to inner petals. Each row grows along its bent centreline.
const layers = [
  // count, length, half width, basal angle, fan, tip curl, first and last opening time
  [13, 14.1, 0.62, 1.12, 0.79, 0.52, 6, 44],
  [11, 12.3, 1.58, 0.82, 0.79, 0.74, 13, 51],
  [9, 11.3, 2.08, 0.62, 0.74, 0.68, 19, 58],
  [8, 9.75, 1.94, 0.56, 0.745, 0.61, 25, 65],
]
const color = (v) => new T.Color(v)
const { sin, cos, PI } = Math

function corolla(parent, silk, rng, second) {
  const rows = second ? 32 : 43,
    cols = second ? 14 : 20
  const count = layers.reduce((n, a) => n + a[0], 0) * (rows + 1) * (cols + 1)
  const geometry = new T.BufferGeometry()
  const positions = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  const colors = new Float32Array(count * 3)
  const indices = [],
    petals = []
  const striae = new Float32Array(count),
    transverse = new Float32Array(count)
  let k = 0
  for (let j = 0; j < layers.length; j++) {
    const [n, L, W, a0, fan, curl, start, end] = layers[j]
    const offset = rng() * TAU
    for (let i = 0; i < n; i++) {
      const a = offset + ((i + 0.24 * (rng() - 0.5)) * TAU) / n
      const phase = rng() * TAU
      const len = L * (0.9 + 0.18 * rng())
      const width = W * (0.89 + 0.22 * rng())
      const inclination = a0 + (rng() - 0.5) * 0.26 + 0.035 * sin(a)
      const spread = fan + (rng() - 0.5) * 0.23
      const recurved = curl * (0.44 + rng() * 1.26)
      const twist = 0.76 * (rng() - 0.5)
      const lag = (rng() - 0.5) * 6
      const petal = { a, j, len, width, phase, twist, start: start + lag, end: end + lag, lines: [] }
      petals.push(petal)
      const sepal = j === 0
      const base = color(sepal ? 0x746236 : 0xbca369)
      const middle = color(sepal ? 0xde744b : j === 1 ? 0xf2ede4 : 0xfff8e4)
      const tip = color(sepal ? 0xf5b191 : 0xfdfcff)
      if (sepal) middle.lerp(color(0x99302f), rng() * 0.7)
      for (let r = 0; r <= rows; r++) {
        const v = r / rows
        const s = Math.max(0.001, sin(PI * v))
        const half = s ** (sepal ? 0.72 : 0.66 + v * 0.16) * (0.81 + 0.36 * v) * width
        const openAngle =
          inclination + spread * (1 - (1 - v) ** 2) + recurved * v ** 5 + 0.052 * sin(v * 10 + phase)
        const budAngle = (0.74 - 0.085 * j) * cos(PI * v) - 0.098 - (3 - j) * 0.019
        const line = { v, k, openAngle, budAngle, half, sweep: 0.105 * sin(phase + v * 3.7) * v }
        petal.lines.push(line)
        for (let c = 0; c <= cols; c++, k++) {
          const u = c / cols,
            x = u * 2 - 1,
            edge = Math.abs(x)
          const wave = 0.047 * sin(19 * v + 4 * x + phase) + 0.025 * sin(33 * v + x * 6 + phase)
          const ripple = 0.017 * sin(x * 18 + 4 * v + phase) + 0.026 * sin(x * 10 + phase + v)
          transverse[k] = half * x * (1 + wave * edge * v)
          striae[k] =
            half * (0.175 * x * x + twist * v * x + ripple + wave * edge ** 3) + 0.014 * sin(x * PI * 8)
          uv[k * 2] = 0.5 + 0.475 * x * (0.55 + 0.45 * s) + 0.017 * sin(phase)
          uv[k * 2 + 1] = v
          const col = base
            .clone()
            .lerp(middle, smooth(0, 0.41, v))
            .lerp(tip, smooth(0.37, 0.95, v))
          if (sepal) col.lerp(color(0xffd9af), edge ** 3 * 0.46)
          else col.lerp(color(0xfff9f3), edge ** 4 * 0.55)
          col.multiplyScalar(mix(0.38, 1.16, smooth(0.01, 0.52, v)) * (1 - 0.055 * cos(5 * x + phase) * s))
          col.toArray(colors, k * 3)
          if (c < cols && r < rows) {
            const next = k + cols + 1
            indices.push(k, next, k + 1, next, next + 1, k + 1)
          }
        }
      }
    }
  }
  geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage))
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  geometry.boundingSphere = new T.Sphere(V(0, 0, 1), 16.4)
  const material = new T.MeshStandardMaterial({
    map: silk,
    bumpMap: silk,
    bumpScale: 0.029,
    roughness: 0.47,
    side: T.DoubleSide,
    vertexColors: true,
    transparent: true,
    forceSinglePass: true,
    depthWrite: true,
  })
  const glow = { value: 0.32 }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.filmLight = glow
    shader.fragmentShader =
      'uniform float filmLight;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        /* glsl */ `
      // Thin-tissue transmission. The backlit edge glows more than the fleshy base.
      vec3 toMoon = normalize(mat3(viewMatrix) * vec3(-.51, .82, -.51));
      float edge = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.3);
      float scatter = pow(max(0., dot(-normal, toMoon)), 1.8);
      float thickness = smoothstep(0.05, .9, vMapUv.y) * .72 + .28;
      vec3 backlight = vec3(.64,.88,1.22) * (scatter * .84 + edge * .63 + .24);
      outgoingLight += diffuseColor.rgb * filmLight * thickness * backlight;
      outgoingLight *= vec3(1.14,1.18,1.24);
      outgoingLight += filmLight * 1.24 * vec3(1.,.65,.185) * diffuseColor.rgb * (1.-smoothstep(.0,.48,vMapUv.y));
      diffuseColor.a = 1. - (.047+.102*scatter) * thickness * (1.-edge);
      #include <opaque_fragment>
    `
      )
  }
  const model = mesh(parent, geometry, material)
  let lastAge = -1e5,
    lastWind = 10
  function grow(age, env) {
    glow.value = 0.31 + 0.47 * env.brightness
    const now = clamp(age, -3, 69)
    if (now === lastAge && lastWind === env.wind) return false
    lastAge = now
    lastWind = env.wind
    const swelling = smooth(-3, 27, now)
    for (const p of petals) {
      let r = 1.17 - 0.177 * p.j,
        z = -0.88 + p.j * 0.27
      const open = smooth(p.start, p.end, now)
      const growth = (0.72 + 0.128 * swelling + 0.152 * open) * p.len
      const size = growth / rows
      const curve = 0.13 * env.wind * sin(p.a + 0.4)
      for (const l of p.lines) {
        const v = l.v
        // The outer tip unfurls after the base. Integrating the tangent keeps the petal continuous.
        const loosen = smooth(p.start - 4 + 7 * v, p.end - 3.5 + 5 * v, now)
        const bend = mix(l.budAngle * (0.75 + 0.25 * swelling), l.openAngle + curve * v, loosen)
        const sd = sin(bend),
          cd = cos(bend)
        if (v > 0) {
          r += size * sd
          z += size * cd
        }
        const angle = p.a + l.sweep + (1 - open) * v * 0.21
        const ca = cos(angle),
          sa = sin(angle)
        const width = mix(Math.min(1.27, (0.15 + 0.44 * Math.max(0, r)) / (l.half + 0.04)), 1, open)
        const taper = (1 - loosen) * v ** 5 * 0.27
        for (let k = l.k; k <= l.k + cols; k++) {
          const w = transverse[k] * width
          const cupping = striae[k] * width + (1 - open) * w * w * 0.14
          const radius = Math.max(0.025, r - cd * cupping + taper)
          positions[k * 3] = radius * ca - w * sa
          positions[k * 3 + 1] = radius * sa + w * ca
          positions[k * 3 + 2] = z + sd * cupping - open * 0.3 * v * v
        }
      }
    }
    geometry.attributes.position.needsUpdate = true
    geometry.computeVertexNormals()
    return true
  }
  function at(petal, u, v, radius, normal) {
    const line = petals[petal].lines[Math.round(rows * v)]
    const k = line.k + Math.round(cols * u)
    normal.fromBufferAttribute(geometry.attributes.normal, k)
    if (petal < layers[0][0]) normal.negate()
    return V()
      .fromArray(positions, k * 3)
      .addScaledVector(normal, radius * 0.49)
  }
  return { grow, at, model }
}

const ivory = new T.MeshStandardMaterial({ color: 0xffdf8d, roughness: 0.55, emissive: 0x45230a })

const gold = new T.MeshStandardMaterial({ color: 0xffbd40, roughness: 0.68, emissive: 0x442507 })

function stamens(core, rng, second, pollen, silk) {
  const stigmaMaterial = new T.MeshStandardMaterial({
    color: 0xffefb4,
    roughness: 0.49,
    emissive: 0x392905,
    map: silk,
    bumpMap: silk,
    bumpScale: 0.0025,
  })
  const yellow = new T.MeshStandardMaterial({
    color: 0xfff4b4,
    map: pollen,
    bumpMap: pollen,
    bumpScale: 0.018,
    emissiveMap: pollen,
    emissive: 0xffac32,
    emissiveIntensity: 0.34,
    roughness: 0.55,
  })
  yellow.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      outgoingLight *= vec3(1.37,2.03,2.2);
      #include <opaque_fragment>
    `
    )
  }
  const count = second ? 106 : 145
  const filaments = [],
    tips = []
  // A taller cluster along the lip provides reachable support for the middle and hind legs.
  const ledge = second
    ? [V(1.44, 0.41, 5.8), V(-0.71, -0.14, 5.83)]
    : [V(1.41, -1.39, 5.55), V(2.14, -1.66, 6.28), V(2.98, -1.86, 5.83), V(3.24, -1.06, 5.58)]
  const antherShape = new T.SphereGeometry(1, 22, 14)
  const shell = antherShape.attributes.position
  for (let j = 0; j < shell.count; j++) {
    const x = shell.getX(j),
      y = shell.getY(j),
      z = shell.getZ(j)
    const ridge = 0.81 + 0.2 * smooth(0, 0.48, Math.abs(x))
    shell.setXYZ(j, x * (1 + 0.14 * sin(y * 3.6)), y, z * ridge)
  }
  antherShape.computeVertexNormals()
  const anthers = instances(core, yellow, count, antherShape)
  const dustCount = second ? 10 : 17
  const dust = instances(core, gold, count * dustCount, new T.IcosahedronGeometry(1, 1), false)
  const up = V(0, 1, 0)
  for (let i = 0; i < count; i++) {
    const a = (i * 2.399963 + rng() * 0.13) % TAU
    const r = 0.67 + 2.57 * Math.sqrt((i + rng()) / count)
    const h = 5.66 + (rng() - 0.5) * 1.52 - r * 0.43
    const tilt = 0.31 + 0.45 * rng()
    const tip = i ? V(r * cos(a), r * sin(a) - tilt, h + 0.38 * sin(a)) : ANTHER.clone().sub(ANTHER_OFFSET)
    if (ledge[i - 1]) tip.copy(ledge[i - 1])
    const root = V(0.8 * cos(a), 0.78 * sin(a), 0.08)
    const mid = root
      .clone()
      .lerp(tip, 0.62)
      .add(V(cos(a) * 0.14, -0.87 + 0.18 * sin(a), 0.45))
    const shoulder = root
      .clone()
      .lerp(tip, 0.86)
      .add(V(0.16 * cos(a), -0.5, 0.19))
    const girth = 0.018 + 0.018 * rng()
    filaments.push(tube([root, mid, shoulder, tip], (u) => girth * (1.33 - 0.66 * u), second ? 9 : 14, 5))
    const direction = i ? V(-sin(a), cos(a), (rng() - 0.5) * 1.9).normalize() : V(1, -0.04, -0.22).normalize()
    const q = new T.Quaternion().setFromUnitVectors(up, direction)
    const length = i ? 0.13 + 0.135 * rng() : 0.253
    const radius = i ? 0.061 + 0.038 * rng() : 0.11
    const tint = color(0xffedc4).lerp(color(0xfffffc), rng())
    instance(anthers, i, tip, radius, length, radius, q, tint)
    tips.push(tip)
    for (let j = 0; j < dustCount; j++) {
      const y = 2 * rng() - 1,
        a = TAU * rng()
      const w = 0.98 * radius * Math.sqrt(1 - y * y)
      const p = V(cos(a) * w, y * length, sin(a) * w)
        .applyQuaternion(q)
        .add(tip)
      instance(dust, i * dustCount + j, p, 0.009 + 0.012 * rng())
    }
  }
  combine(core, filaments, ivory)
  const style = [V(0.12, 0, 0), V(0.06, -0.57, 3), V(-0.39, -0.14, 5.16), V(-0.64, 0.96, 6.76)]
  const lobes = [tube(style, (u) => 0.142 - 0.056 * u, 22, 10)]
  const ends = instances(core, stigmaMaterial, 12, new T.SphereGeometry(1, 22, 14))
  const hairs = instances(core, stigmaMaterial, 12 * 76, new T.SphereGeometry(1, 6, 4), false)
  const fine = random(second ? 36 : 91)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU
    const start = style[3],
      len = 0.8 + rng() * 0.29
    const end = i
      ? V(-0.64 + len * cos(a), 0.96 + len * sin(a), 6.98 + 0.49 * rng())
      : STIGMA.clone().sub(STIGMA_OFFSET)
    const middle = start.clone().add(V(0.37 * cos(a), 0.35 * sin(a), 0.46))
    lobes.push(tube([start, middle, end], (u) => 0.058 + 0.026 * sin(u * PI), 21, 12))
    for (let j = 0; j < 76; j++) {
      const u = fine(),
        angle = TAU * fine()
      const radial = V(cos(angle), sin(angle), cos(angle * 4)).normalize()
      const pos = end
        .clone()
        .lerp(middle, u * 0.52)
        .addScaledVector(radial, 0.071)
      instance(hairs, 76 * i + j, pos, 0.005, 0.011 + 0.012 * fine(), 0.005, radial)
    }
    instance(ends, i, end, 0.072, 0.1, 0.073, V(cos(a), sin(a), 0))
  }
  combine(core, lobes, stigmaMaterial)
  ellipsoid(core, ivory, V(0, 0, -0.04), V(1, 1, 0.35))
  const throat = new T.MeshStandardMaterial({ color: 0xe4ab4c, roughness: 0.33, emissive: 0x492506 })
  const nectary = mesh(core, new T.TorusGeometry(0.62, 0.23, 13, 32), throat)
  nectary.position.set(0, -0.045, 0.21)
  const honey = new T.MeshStandardMaterial({
    color: 0xffc142,
    roughness: 0.13,
    metalness: 0.15,
    emissive: 0x522e07,
  })
  const bead = ellipsoid(core, honey, NECTAR, V(0.22, 0.22, 0.22))
  return { tips, dust, hairs, bead }
}

export function createFlower(scene, maps, second, seed, dew) {
  const rng = random(seed + (second ? 500 : 0))
  const group = new T.Group()
  const core = new T.Group()
  group.add(core)
  scene.add(group)
  group.userData.subject = second ? 'second' : 'first'
  core.userData.subject = second ? 'secondCore' : 'core'
  const petals = corolla(group, maps.silk, rng, second)
  const { tips, dust, hairs, bead } = stamens(core, rng, second, maps.pollen, maps.silk)
  const drops = []
  for (let i = 0; i < layers[0][0]; i++) {
    const v = 0.28 + 0.51 * rng()
    drops.push({ id: dew.reserve(), petal: i, u: 0.39 + 0.21 * rng(), v, r: 0.09 + 0.062 * rng() })
    drops.push({ id: dew.reserve(), petal: i, u: 0.62, v: v + 0.057, r: 0.042 + 0.027 * rng() })
  }
  for (let i = 0; i < (second ? 34 : 102); i++) {
    const r = 0.028 + 0.145 * rng() ** 3
    const petal = 13 + Math.floor(27 * rng()),
      u = 0.04 + 0.92 * rng(),
      v = 0.42 + 0.51 * rng()
    if (drops.some((d) => d.petal === petal && Math.hypot(2.5 * (d.u - u), 9 * (d.v - v)) < r + d.r + 0.12))
      continue
    drops.push({ id: dew.reserve(), r, petal, u, v })
  }
  const normal = V()
  function update(f, env) {
    group.position.copy(f.pos)
    group.quaternion.copy(f.q)
    group.scale.setScalar(f.scale)
    core.scale.setScalar(f.core)
    bead.scale.set(f.bead * 1.26, f.bead * 1.21, f.bead)
    const changed = petals.grow(f.age, env)
    for (const drop of drops) {
      if (changed) {
        drop.local = petals.at(drop.petal, drop.u, drop.v, drop.r, normal)
        drop.axis = normal.clone()
      }
      dew.put(
        drop.id,
        drop.local.clone().multiplyScalar(f.scale).applyQuaternion(f.q).add(f.pos),
        drop.r * f.scale,
        normal.copy(drop.axis).applyQuaternion(f.q)
      )
    }
  }
  function detail(camera) {
    const distance = camera.position.distanceTo(group.position) / group.scale.x
    dust.visible = distance < 27
    hairs.visible = distance < 18
  }
  return { group, core, tips, update, detail, petals }
}
