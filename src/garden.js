import * as T from 'three'
import { leafBeetle, lanternBeetle } from './insects.js'
import { flowers, FPS, random, smooth, TAU, V } from './simulation.js'
import { bladeSurface, bladePose, receiver, leafPhase, flightLeaves } from './blade.js'
import { puffLimit } from './scent.js'
import { layout } from './petals.js'
import { combine, instance, instances, mesh, surface, tube, Z } from './geometry.js'

const { cos, sin, PI } = Math
const color = (v) => new T.Color(v)
const material = (v, roughness = 0.5) => new T.MeshStandardMaterial({ color: v, roughness })

// Carry each outer midrib down the tube. Adjacent sepals share the valley
// between their ribs, even where their azimuths are unevenly spaced.
function calyx(scene, sepals) {
  const tissue = []
  const profile = (z) => 0.39 + 0.72 * smooth(-3.7, -0.84, z) - 0.91 * smooth(-0.87, 0.07, z)
  const green = color(0x657739),
    vein = color(0xb4b95d)
  function blade(rows, cols, point) {
    const colors = []
    const geometry = surface(rows, cols, (u, v) => {
      const { a, r, z, tint } = point(u, v)
      colors.push(tint.r, tint.g, tint.b)
      return V(r * cos(a), r * sin(a), z)
    })
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    tissue.push(geometry)
  }
  blade(21, sepals.length * 8, (u, v) => {
    const j = u * sepals.length
    const i = Math.min(Math.floor(j), sepals.length - 1)
    const t = j - i,
      p = sepals[i],
      q = sepals[(i + 1) % sepals.length]
    const rib = (0.5 + 0.5 * cos(TAU * t)) ** 3 * (p.ridge + (q.ridge - p.ridge) * t)
    const a = p.a + 2 * p.right * t - 0.18 * (1 - v) ** 2
    const z = -3.66 + 3.73 * v
    const r = profile(z) + rib * (0.045 + 0.058 * v)
    const tint = color(0x873c28).lerp(green, smooth(0.07, 0.73, v)).lerp(vein, 0.3 * rib)
    tint.multiplyScalar(1 - 0.67 * smooth(0.29, 0.82, v))
    return { a, r, z, tint }
  })
  for (const p of sepals) {
    if (p.blush < 0.3) continue
    blade(10, 6, (u, v) => {
      const x = 2 * u - 1
      const a = p.a + x * p.left * sin(PI * v) ** 0.68 + 0.28 * p.twist * v
      const z = -3.11 + p.lean + (1.14 + p.flare) * v
      const r = profile(z) + (0.065 - 0.1 * x * x) * sin(PI * v) + (0.24 + 0.43 * p.blush) * v ** 3
      const tint = green.clone().lerp(color(0xa7422f), v * p.blush).lerp(vein, 0.23 * (1 - x * x))
      return { a, r, z, tint }
    })
  }
  return combine(scene, tissue, new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide }))
}

function peduncle(scene, base, spec, seed) {
  const direction = V(0, 0, 1).applyEuler(new T.Euler(-spec.tilt, spec.yaw, 0, 'YXZ'))
  const end = spec.base
  const elbow = end.clone().addScaledVector(direction, -3.8 * spec.scale)
  const bend = base
    .clone()
    .lerp(elbow, 0.58)
    .add(V(spec.lag ? 0.91 : -0.91, -0.4, 1.1))
  const path = new T.CatmullRomCurve3([base, bend, elbow, end])
  const g = tube(path.points, (u) => spec.scale * (0.38 + 0.28 * u - 0.56 * u ** 16), 41, 32)
  const { position, normal, uv } = g.attributes
  const colors = [],
    ridge = V()
  for (let i = 0; i < position.count; i++) {
    const x = uv.getX(i),
      y = uv.getY(i)
    const n = normal.getX(i),
      m = normal.getY(i),
      o = normal.getZ(i)
    const amp = (0.58 + 0.42 * cos(y * TAU * 12 + 2 * x)) ** 3
    ridge.set(n, m, o).multiplyScalar(0.045 * amp)
    position.setXYZ(i, position.getX(i) + ridge.x, position.getY(i) + ridge.y, position.getZ(i) + ridge.z)
    const c = color(0x587037)
      .lerp(color(0x85352b), Math.sqrt(x))
      .lerp(color(0xf9aa58), 0.35 * amp)
    colors.push(c.r, c.g, c.b)
  }
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  const original = position.array.slice()
  const stem = mesh(scene, g, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.49 }))
  stem.userData.subject = spec.id
  const collar = calyx(scene, layout(random(seed)).filter((p) => !p.j))
  collar.userData.subject = spec.id
  return (f) => {
    collar.position.copy(f.pos)
    collar.quaternion.copy(f.q)
    collar.scale.setScalar(f.scale)
    const d = f.pos.clone().sub(end)
    for (let i = 0; i < position.count; i++) {
      const s = uv.getX(i) ** 2
      position.setXYZ(i, original[i * 3] + d.x * s, original[i * 3 + 1] + d.y * s, original[i * 3 + 2] + d.z * s)
    }
    position.needsUpdate = true
  }
}

function cladode(scene, from, mid, to, width, tilt, map) {
  const path = new T.CatmullRomCurve3([from, mid, to])
  const g = surface(52, 14, (u, v) => {
    const center = path.getPoint(v),
      tangent = path.getTangent(v)
    const axis = V()
      .crossVectors(tangent, Z)
      .normalize()
      .applyAxisAngle(tangent, tilt + 0.78 * sin(v * 4))
    const n = V().crossVectors(axis, tangent).normalize()
    const x = 2 * u - 1
    const shape = 0.13 + 0.85 * Math.pow(sin(v * PI), 0.45)
    const scallop = 1 - 0.105 * Math.pow(0.5 + 0.5 * cos(v * 58 + 2 * x), 2)
    return center
      .addScaledVector(axis, x * width * shape * scallop)
      .addScaledVector(n, width * (0.055 * sin(x * PI * 2.5) - 0.23 * x * x + 0.14 * Math.exp(-Math.abs(x) * 23)))
  })
  const uv = g.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (uv.getX(i) - 0.5) * 0.42, 0.24 + uv.getY(i) * 0.49)
  const mat = new T.MeshStandardMaterial({
    color: 0x99e4bb,
    map,
    bumpMap: map,
    bumpScale: 0.06,
    roughness: 0.41,
    side: T.DoubleSide,
  })
  mesh(scene, g, mat)
  mesh(
    scene,
    tube([from, mid, to], (u) => 0.15 * (1 - u) ** 0.44, 32, 6),
    material(0x506136)
  )
}

function leafBlade(scene, base, point, breadth, twist, sag, rng, dew, leafMaterial, count, fixedPhase) {
  const group = new T.Group()
  scene.add(group)
  const root = base.clone().add(V(Math.sign(base.x) * 2, base.y > 8 ? 9 : -8, -8))
  const lower = base
    .clone()
    .lerp(root, 0.45)
    .add(V(-1, 0.5, 1.4))
  mesh(
    scene,
    tube(
      [root, lower, base.clone().addScaledVector(point.clone().sub(base), 0.065)],
      (u) => 0.18 - 0.083 * u,
      13,
      6
    ),
    material(0x203b1d)
  )
  const jitter = TAU * rng()
  const phase = fixedPhase ?? jitter
  const at = bladeSurface(base, point, breadth, twist, sag, phase)
  const g = surface(28, 16, at)
  mesh(group, g, leafMaterial, true)
  group.position.copy(base)
  const drops = []
  for (let i = 0; i < count; i++) {
    const v = 0.13 + rng() * 0.74
    const u = 0.5 + 0.53 * (rng() - 0.5) * sin(PI * v) ** 0.66
    const center = at(u, v)
    const n = at(u + 0.003, v)
      .sub(center)
      .cross(at(u, v + 0.003).sub(center))
      .normalize()
    const r = 0.024 + 0.183 * rng() ** 3
    const local = center.addScaledVector(n, r * 0.43)
    if (fixedPhase === leafPhase && v > 0.31 && v < 0.79 && Math.abs(u - 0.5) < 0.15) continue
    if (drops.some((drop) => drop.local.distanceTo(local) < 1.16 * (r + drop.r))) continue
    drops.push({ id: dew.reserve(), local, n, r })
  }
  if (drops.length) {
    group.userData.subject = 'dew'
    group.userData.drops = drops
  }
  const direction = V()
  const motion = (t, env, bend = 0) => {
    group.quaternion.copy(bladePose(t, env, phase, bend))
    for (const d of drops) {
      dew.put(
        d.id,
        d.local.clone().applyQuaternion(group.quaternion).add(base),
        d.r,
        direction.copy(d.n).applyQuaternion(group.quaternion)
      )
    }
  }
  return { group, at, motion }
}

function woodAndMoss(scene, rng, map) {
  const path = new T.CatmullRomCurve3([
    V(-33, -10, -5),
    V(-18.4, -10.35, -3.5),
    V(-10, -14.2, -1.5),
    V(2, -24.4, -6),
    V(13, -23, -13),
    V(24, -14, -18),
    V(37, -13, -20),
  ])
  const radius = (u) => 2.33 + 0.67 * cos(u * 18) + 0.21 * sin(u * 41)
  const bark = tube(path.points, radius, 120, 22)
  const { position, normal } = bark.attributes
  const c = []
  for (let i = 0; i < position.count; i++) {
    const point = V()
      .fromBufferAttribute(position, i)
      .addScaledVector(V().fromBufferAttribute(normal, i), rng() * 0.33)
    position.setXYZ(i, point.x, point.y, point.z)
    const tint = color(0x556762).lerp(color(0x9ca899), rng())
    c.push(tint.r, tint.g, tint.b)
  }
  bark.setAttribute('color', new T.Float32BufferAttribute(c, 3))
  map.wrapS = T.RepeatWrapping
  map.repeat.x = 4
  mesh(
    scene,
    bark,
    new T.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 0.115, vertexColors: true, roughness: 0.82 })
  )
  const clusters = 820
  const mossMaterial = new T.MeshStandardMaterial({ roughness: 0.86 })
  const moss = instances(scene, mossMaterial, clusters, new T.IcosahedronGeometry(1, 0), false)
  const stems = instances(scene, mossMaterial, clusters * 6, new T.ConeGeometry(1, 1, 4), false)
  const axis = V(),
    tmp = V()
  for (let i = 0; i < clusters; i++) {
    const t = i < 600 ? 0.04 + 0.33 * rng() : 0.72 + rng() * 0.22
    const a = 2.42 * rng() - 0.88
    axis.set(0.12, cos(a), sin(a)).normalize()
    const r = 0.09 + rng() * 0.24
    const center = path.getPointAt(t).addScaledVector(axis, radius(t) + 0.09)
    const col = color(0x0b2615).lerp(color(0x677632), rng() ** 2)
    instance(moss, i, center, r, 0.74 * r, r, axis, col)
    for (let j = 0; j < 6; j++) {
      tmp
        .set(rng() - 0.5, rng() * 0.72, rng() - 0.5)
        .add(axis)
        .normalize()
      const p = center.clone().addScaledVector(tmp, r * 0.97)
      instance(stems, i * 6 + j, p, 0.042, 0.15 + rng() * 0.36, 0.038, tmp, col.clone().multiplyScalar(1 + rng()))
    }
  }
}

function nightAir(scene, rng) {
  const data = [],
    phases = []
  for (let i = 0; i < 170; i++) {
    const near = i < 11
    const x = (rng() - 0.5) * 62
    data.push(x, -13 + rng() * 29, near ? -3 - rng() * 17 : -20 + rng() * 31)
    phases.push(TAU * rng(), near ? 1 : 0.045 + 0.15 * rng())
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(data, 3))
  g.setAttribute('phase', new T.Float32BufferAttribute(phases, 2))
  const u = {
    t: { value: 0 },
    idle: { value: new T.Vector2() },
    gust: { value: 0 },
    height: { value: 720 },
    dusk: { value: 0 },
  }
  const points = new T.Points(
    g,
    new T.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: /* glsl */ `
      uniform float t, gust, height, dusk;
      uniform vec2 idle;
      attribute vec2 phase;
      varying float intensity;
      vec4 drift(float time, float a, float b){
        return vec4(sin(a+time*.54)+.54*cos(time*.86+a), sin(time*(.3+b*.32)+a)*1.45,
                    cos(a+time*.42), .27+.73*pow(.5+.5*sin(a+time*1.3),2.));
      }
      void main(){
        float a = phase.x, b = phase.y;
        vec4 mote=drift(t,a,b);
        if(idle.y>0.) mote=mix(mote,drift(t+idle.x,a,b),idle.y);
        vec3 p = position + mote.xyz;
        p.x += gust*(3.+b);
        vec4 mv=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mv;
        gl_PointSize=clamp(height*(.29+2.9*b)/(-mv.z),1.,94.);
        intensity=mix(.4,1.6,b)*mote.w*(1.-.88*dusk);
      }
    `,
      fragmentShader: /* glsl */ `
      varying float intensity;
      void main(){
        float d=length(gl_PointCoord-.5)*2.;
        float k = .19*exp(-d*5.) + 2.45*exp(-d*d*165.);
        gl_FragColor=vec4(vec3(1.,.68,.16)*k*intensity,1.);
      }
    `,
    })
  )
  scene.add(points)
  return (p, h) => {
    u.t.value = p.t
    u.idle.value.set(p.env.idle?.seconds ?? 0, p.env.idle?.weight ?? 0)
    u.gust.value = p.env.wind
    u.dusk.value = p.env.sunset
    u.height.value = h
  }
}

// A temporary optical aid. The moving tracers sample the same advected
// puffs as the antennae. They have no collisions or independent clock.
function scentTrails(scene) {
  const tracers = 32
  const capacity = 2 * puffLimit * tracers
  const g = new T.BufferGeometry()
  const points = new T.BufferAttribute(new Float32Array(capacity * 3), 3)
  const density = new T.BufferAttribute(new Float32Array(capacity * 2), 2)
  g.setAttribute('position', points)
  g.setAttribute('density', density)
  const height = { value: 720 }
  const trails = new T.Points(
    g,
    new T.ShaderMaterial({
      uniforms: { height },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
      uniform float height;
      attribute vec2 density;
      varying float opacity;
      void main(){
        vec4 mv = modelViewMatrix * vec4(position, 1.);
        gl_Position = projectionMatrix * mv;
        // Limit the world-space radius as well as the raster size. Wide
        // portrait optics keep a wisp as thin as in the landscape view.
        gl_PointSize = clamp(min(.78,density.y) * height * projectionMatrix[1][1] / max(1., -mv.z), 1., 115.);
        opacity = density.x * smoothstep(.5, 5., -mv.z);
      }
    `,
      fragmentShader: /* glsl */ `
      varying float opacity;
      void main() {
        vec2 p = gl_PointCoord * 2. - 1.;
        float d = dot(p,p);
        float glow = .34 * exp(-d * 5.) + .66 * exp(-d * 57.);
        gl_FragColor = vec4(mix(vec3(.24,.85,.67),vec3(.96,1.14,.83),glow),glow*opacity);
      }
    `,
    })
  )
  trails.renderOrder = 1
  trails.frustumCulled = false
  scene.add(trails)
  return (p, h, visible) => {
    trails.visible = visible
    if (!visible) return
    let k = 0
    height.value = h
    for (const stream of p.plumes) {
      for (let j = 0; j < stream.length; j++) {
        const puff = stream[j]
        const age = p.t - puff.born / FPS
        const next = stream[j + 1]?.pos ?? puff.pos
        const strength = Math.sqrt(puff.strength) * Math.min(1, age * 2)
        for (let n = 0; n < tracers; n++) {
          const fraction = ((n % 4) + 0.3 * sin(n * 135 + puff.phase * 5)) / 4
          const line = Math.floor(n / 4)
          const phase = 2.4 * line + 0.9 * (age + fraction * 0.25)
          const r = puff.width * (0.13 + 0.082 * line)
          const pos = puff.pos.clone().lerp(next, fraction)
          const swirl = phase + 0.7 * sin(phase * 1.8 + p.t * 0.86)
          points.setXYZ(k, pos.x + r * 0.48 * sin(phase), pos.y + r * cos(swirl), pos.z + r * sin(swirl))
          const fine = n % 4 === 1
          density.setXY(
            k++,
            strength * (fine ? 1.38 + sin(puff.phase * 12.7 + n) : 0.46),
            fine ? 0.18 : 0.7 * puff.width
          )
        }
      }
    }
    points.needsUpdate = density.needsUpdate = true
    g.setDrawRange(0, k)
  }
}

export function createGarden(scene, leaf, seed, dew, bark) {
  const rng = random(seed + 237)
  const foliage = new T.MeshStandardMaterial({
    map: leaf,
    bumpMap: leaf,
    bumpScale: 0.072,
    roughness: 0.39,
    side: T.DoubleSide,
    alphaTest: 0.46,
    color: 0x75ecf9,
  })
  foliage.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      float fres = pow(1. - abs(dot(normal,normalize(vViewPosition))), 3.);
      outgoingLight.rgb = mat3(.55,.02,.02,.025,1.0,.325,.0,.05,1.)*outgoingLight;
      outgoingLight += fres * vec3(.005,.026,.035);
      #include <opaque_fragment>
    `
    )
    dew.wet(shader)
    dew.shade(shader)
  }
  const blades = [
    // Base, tip, half width, roll, arch, dew count
    [[-27, -13, 6], [-12.4, -5.0, 5], 5.65, 0.75, 1.08, 65],
    [[-23, -15, 4], [-9.4, -12.9, 5], 4.42, 0.34, 1, 32],
    [[-35, 4.9, -2], [-17.6, 2.4, -4], 3.22, 0.46, 0.25, 22],
    [[-19, 15.4, -2], [-14, 6.23, -5], 2.36, -0.15, 0.34, 15],
    [[-33, 17, -2], [-21, 2.38, 0], 3.79, 0.46, 0.37, 17],
    [[-16, -14, -6], [-20.65, -0.8, -3.7], 3.9, -0.68, 0.21, 18],
    [[-4, -16.5, -5], [9.3, -9.36, -2], 4.48, 0.6, 0.91, 17],
    ...flightLeaves,
    [[33, -10, -1], [21.45, 1.4, -3.5], 5.4, 0.16, 1.09, 23],
    [[34, 2, -3], [23.15, 4.48, -4.3], 3.4, 0.66, 0.3, 13],
    [[32, 13, -4], [19.86, 6.57, -8.1], 3.52, 0.98, 1.5, 12],
    [[4, -19, -19], [-3, -4, -15], 6.5, -0.6, 1.4, 0],
    [[31, -12.6, -23], [9.7, -7.65, -16], 5.4, -0.69, 0.64, 0],
    [[32, -14, -21], [28, 5, -24], 7.1, 0.54, 0.9, 0],
  ].map(([base, tip, breadth, roll, arch, n, phase]) =>
    leafBlade(scene, V(...base), V(...tip), breadth, roll, arch, rng, dew, foliage, n, phase)
  )
  const landingLeaf = leafBlade(scene, ...receiver, random(seed + 777), dew, foliage, 28, leafPhase)
  const flowing = [dew.reserve(), dew.reserve()]
  const beetle = leafBeetle(blades[0])
  const lanterns = [0, 1].map((i) => lanternBeetle(scene, i))
  woodAndMoss(scene, rng, bark)
  const joints = [V(-15.1, -7, -3.8), V(25.2, -11, -17.8)]
  cladode(scene, V(-13, -14, -3), V(-15.2, -10, -2.7), joints[0], 2, 0.1, leaf)
  cladode(scene, joints[0], V(-13.4, -3.45, -3.65), V(-13.8, 4.8, -5.7), 1.52, 0.16, leaf)
  cladode(scene, joints[0], V(-16.92, -7.46, -2.34), V(-20.7, -3, -0.5), 1.6, 0.87, leaf)
  cladode(scene, V(19, -16, -15.3), V(21.3, -12.1, -16.6), joints[1], 1.9, -0.34, leaf)
  cladode(scene, joints[1], V(26, -6, -16), V(22, 2.8, -20), 2.23, -0.89, leaf)
  const stems = flowers.map((spec, i) => peduncle(scene, joints[i], spec, seed + i * 500))
  const fireflies = nightAir(scene, rng)
  const trails = scentTrails(scene)
  return {
    beetle: beetle.bug,
    blades: [...blades, landingLeaf],
    dew: { leaf: blades[0].group, drop: blades[0].group.userData.drops.reduce((a, b) => (a.r > b.r ? a : b)) },
    update(p, h, showScent = false) {
      for (const blade of blades) blade.motion(p.t, p.env)
      landingLeaf.motion(p.t, p.env, p.water.bend)
      p.water.drops.forEach((d, i) =>
        dew.put(flowing[i], d.pos, d.r, d.normal, d.stretch, d.place === 'air', i, p.water)
      )
      for (let i = 0; i < stems.length; i++) stems[i](p.flowers[i])
      beetle.update(p)
      for (const move of lanterns) move(p)
      fireflies(p, h)
      trails(p, h, showScent)
    },
  }
}
