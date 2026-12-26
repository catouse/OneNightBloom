import * as T from 'three'
import {
  ANTHER_OFFSET,
  STIGMA_OFFSET,
  FPS,
  clamp,
  contact,
  COAT,
  GRAINS,
  inFlower,
  mix,
  MOUTH,
  onMoth,
  random,
  smooth,
  TAU,
  V,
} from './simulation.js'
import { combine, dynamicTube, ellipsoid, instance, instances, mesh, surface, tube } from './geometry.js'

const { sin, cos, PI, abs, sqrt } = Math
const shade = (hex) => new T.Color(hex)
const umber = new T.MeshStandardMaterial({ color: 0x442817, roughness: 0.63 })
const beige = new T.MeshStandardMaterial({ color: 0xd3a165, roughness: 0.62 })
const chitin = new T.MeshStandardMaterial({ color: 0x28190e, roughness: 0.45, side: T.DoubleSide })

function eyes(head) {
  const eye = new T.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 n,view;
      varying vec2 v;
      void main() {
        v = uv;
        vec4 mv=modelViewMatrix*vec4(position,1.);
        n=normalize(normalMatrix*normal);
        view=-mv.xyz;
        gl_Position=projectionMatrix*mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 n,view;
      varying vec2 v;
      void main(){
        vec2 p = v * vec2(92.,46.);
        vec2 tile = vec2(1.,1.73205);
        vec2 a=mod(p,tile)-tile*.5, b=mod(p-tile*.5,tile)-tile*.5;
        vec2 cell=dot(a,a)<dot(b,b)?a:b;
        float d=max(abs(cell.x),dot(abs(cell),vec2(.5,.866)));
        float aa=length(fwidth(p));
        float facet=(1.-smoothstep(.4-min(.12,aa),.5,d))*(1.-smoothstep(.2,1.,aa));
        vec3 N=normalize(n + vec3(cell*.06,0.)*facet);
        vec3 V=normalize(view);
        vec3 R=reflect(-V,N);
        float sheen=pow(1.-max(0.,dot(N,V)),2.);
        float spec=pow(max(0.,dot(R,normalize(vec3(-.43,.76,.58)))),43.);
        float moon=pow(max(0.,dot(R,normalize(vec3(.59,.68,-.3)))),15.);
        vec3 c=mix(vec3(.009,.005,.004),vec3(.105,.058,.027),sheen + .28 * facet);
        c+=vec3(.2,.33,.41) * pow(max(N.y,0.),4.);
        c+=vec3(.65,.92,1.) * (2.7*spec+1.5*moon);
        c*=.77+.23*facet;
        gl_FragColor=vec4(c,1.);
      }
    `,
  })
  for (const side of [-1, 1]) {
    const o = mesh(head, new T.SphereGeometry(1, 44, 29), eye)
    o.position.set(-1.175, 0.116, 0.38 * side)
    o.scale.set(0.305, 0.31, 0.253)
    o.userData.subject = side === 1 ? 'eye' : 'farEye'
  }
}

// Each section has a continuous shell and short, swept three-dimensional scales.
function velvet(parent, rng, fur) {
  const positions = [],
    normals = [],
    colors = []
  const scaleMat = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.91, side: T.DoubleSide })
  const skinMat = new T.MeshStandardMaterial({
    map: fur,
    bumpMap: fur,
    bumpScale: 0.008,
    vertexColors: true,
    roughness: 0.77,
    side: T.DoubleSide,
  })
  skinMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      vec3 hairs = texture2D(map,vMapUv).rgb;
      float value = dot(hairs,vec3(.8,1.29,.77));
      diffuseColor.rgb *= .13+1.28*value*value;
    `
    )
  }
  const dark = shade(0x2c1916),
    cream = shade(0xffe7b5),
    brown = shade(0x885536)
  function section(index, u, a) {
    const c = cos(a),
      s = sin(a)
    let x, y, z, n, col
    if (index < 2) {
      const thorax = index === 1
      const r = sqrt(Math.max(0, 1 - u * u))
      const stripe = abs(c + 0.18 * u + 0.11 * u * u)
      x = thorax ? u * 0.952 : -1.02 + u * 0.563
      y = thorax ? 0.72 * r * c : 0.052 + 0.476 * r * c
      z = (thorax ? 0.705 : 0.491) * r * s
      n = V(u * 0.76, c * r, s * r).normalize()
      col = brown.clone().lerp(dark, 0.63)
      if (thorax) {
        const streak = smooth(0.07, 0.02, abs(stripe - 0.72)) + 0.6 * smooth(0.09, 0.02, abs(stripe - 0.28))
        col.lerp(cream, clamp(streak + 0.26 * smooth(-0.4, -0.89, u)))
        if (c < -0.2) col.lerp(cream, smooth(-0.15, -0.91, c) * 0.88)
      } else col.lerp(cream, 0.28 + 0.48 * smooth(0.2, -0.65, c))
    } else {
      const v = (u + 1) * 0.5,
        rib = (v * 8.5) % 1
      const r = (0.573 + 0.15 * sin(v * 4.2)) * (1 - v ** 1.7) ** 0.6 * (0.91 + 0.09 * sin(rib * PI))
      x = 0.54 + v * 3.18
      y = r * c - 0.055 - 0.32 * v - 0.32 * v * v
      z = r * 0.89 * s
      n = V(0.08 + 0.35 * v, c, s).normalize()
      const band = 0.5 + 0.5 * cos(v * PI * 16.9 - 1.86 * c)
      col = brown.clone().lerp(dark, band * 0.92)
      col.lerp(cream, 0.75 * smooth(0.19, 0.02, band) * smooth(1, 0.28, c))
      col.lerp(cream, 0.81 * smooth(-0.17, -0.85, c))
      if (abs(c - 0.1) < 0.33 && rib < 0.28) col.lerp(shade(0xfa9b73), 0.75)
      if (abs(c - 0.55) < 0.09) col.lerp(cream, 0.63)
      if (v > 0.9) col.lerp(dark, 0.68)
    }
    return { p: V(x, y, z), n, col }
  }
  for (let i = 0; i < 3; i++) {
    const tint = []
    const shell = surface(48, 60, (x, y) => {
      const { p, col } = section(i, x * 2 - 1, y * TAU)
      tint.push(col.r, col.g, col.b)
      return p
    })
    shell.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
    mesh(parent, shell, skinMat)
    const nScales = [5400, 16300, 11300][i]
    for (let k = 0; k < nScales; k++) {
      const a = rng() * TAU
      const { p, n, col } = section(i, rng() * 1.997 - 0.998, a)
      const size = (0.051 + 0.097 * rng()) * (i === 1 ? 1.16 : i === 2 ? 0.78 : 0.8)
      const dir = V(0.92, 0.32 * (rng() - 0.5), 0.33 * (rng() - 0.5))
        .addScaledVector(n, 0.69)
        .normalize()
      const lateral = V(0, sin(a), -cos(a)).multiplyScalar(0.0016 + 0.0039 * rng())
      col.multiplyScalar(0.39 + 1.76 * rng())
      const end = p.clone().addScaledVector(dir, size)
      p.addScaledVector(n, -0.004)
      const left = p.clone().add(lateral),
        right = p.clone().sub(lateral)
      for (const v of [left, right, end]) {
        positions.push(v.x, v.y, v.z)
        normals.push(n.x, n.y, n.z)
        const mult = v === end ? 1.52 : 0.88
        colors.push(col.r * mult, col.g * mult, col.b * mult)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  mesh(parent, g, scaleMat, false)
}

function wings(group, atlas) {
  const mat = new T.MeshStandardMaterial({
    map: atlas,
    bumpMap: atlas,
    bumpScale: 0.024,
    roughness: 0.72,
    side: T.DoubleSide,
    alphaTest: 0.45,
  })
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      float edge = 1.-abs(dot(normal,normalize(vViewPosition)));
      outgoingLight = outgoingLight * vec3(1.2,1.16,1.07) + diffuseColor.rgb * (.32+edge*.38);
      #include <opaque_fragment>
    `
    )
  }
  const frames = []
  for (const sign of [-1, 1]) {
    for (const fore of [false, true]) {
      const pivot = new T.Group()
      pivot.position.set(fore ? -0.27 : 0.066, 0.34, sign * 0.33)
      group.add(pivot)
      const uv = []
      const wing = surface(18, 32, (u, v) => {
        const tx = u * (fore ? 1 : 0.61)
        const split = 0.486 + smooth(0.24, 0.54, tx) * 0.049
        const ty = fore ? split * v : split + (1 - split) * v
        uv.push(tx, 1 - ty)
        const span = (tx - 0.011) * 5.99
        const x = (ty - (fore ? 0.285 : 0.561)) * 4.05 + (fore ? 0.78 : 1.03) * u
        const camber = 0.18 * sin(PI * v) * sin(u * PI) - 0.24 * u * u + 0.027 * sin(48 * v + 12 * u) * u
        return V(x, camber, span * sign)
      })
      wing.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
      mesh(pivot, wing, mat)
      frames.push({ pivot, sign, fore })
    }
  }
  return (t, moth, env) => {
    const phase = (t * 2.36 + 0.08 * sin(t * 4.24)) * TAU
    for (const { pivot, sign, fore } of frames) {
      const k = moth.support
      const stroke = sin(phase + (fore ? 0.08 : -0.12) + sign * 0.09)
      const angle = mix(0.89 + 0.525 * stroke, 0.91 + 0.088 * stroke, k)
      const sweep = mix(0.34 + 0.12 * cos(phase), 0.39, k)
      pivot.rotation.order = 'YXZ'
      pivot.rotation.set(
        -sign * (angle + (fore ? 0.024 : -0.027) + env.wind * 0.061 * sign),
        sign * sweep,
        0.08 * cos(phase) * (1 - k)
      )
    }
  }
}

function feelers(group) {
  const antennae = []
  const palps = []
  for (const s of [-1, 1]) {
    const points = [
      V(-1.3, 0.29, 0.19 * s),
      V(-1.74, 0.7, 0.37 * s),
      V(-2.39, 1.06, 0.74 * s),
      V(-2.91, 1.18, 1.05 * s),
      V(-3.17, 1.07, 1.195 * s),
    ]
    const axis = new T.CatmullRomCurve3(points)
    antennae.push(tube(points, (u) => 0.014 + 0.027 * sin(u * PI), 29, 7))
    for (let i = 1; i < 31; i++) {
      const u = i / 32,
        center = axis.getPoint(u)
      const tip = center.clone().add(V(0.042, 0.049, 0.103 * s).multiplyScalar(sin(u * PI)))
      antennae.push(tube([center, tip], 0.005, 2, 3))
    }
    palps.push(
      tube(
        [V(-1.06, -0.24, 0.21 * s), V(-1.4, -0.22, 0.155 * s), V(-1.68, -0.034, 0.114 * s)],
        (u) => 0.116 * (1 - u) + 0.024,
        11,
        7
      )
    )
    ellipsoid(group, beige, points[4], V(0.057, 0.025, 0.03))
  }
  combine(group, antennae, umber, false)
  combine(group, palps, beige)
}

function legs(group, flowers) {
  const parts = []
  for (const s of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const root = V(-0.59 + j * 0.42, -0.29, 0.29 * s)
      const knee = V(-0.97 + j * 0.92 + (j === 1 ? 0.16 : 0), -0.69, 0.69 * s)
      const flying = j === 0 ? V(-0.62, -0.77, 0.5 * s) : V(-0.57 + j * 1.095, -1.23 + 0.14 * j, 0.67 * s)
      const ankle = V(-1.23 + 1.16 * j, -1.43 + 0.09 * j, 0.87 * s)
      const update = dynamicTube(
        group,
        21,
        (u) => 0.011 + 0.025 * (1 - u) + 0.009 * sin(2 * PI * u) ** 2,
        chitin,
        8
      )
      const cap = ellipsoid(group, umber, knee, V(0.042, 0.051, 0.042))
      parts.push({ root, knee, flying, ankle, update, cap })
    }
  }
  let last = -1,
    holds = []
  return (p, index) => {
    const m = p.moth
    const inv = m.q.clone().invert()
    const f = p.flowers[index]
    if (last !== index && m.support > 0) {
      last = index
      const used = new Set([0])
      holds = parts.map((leg) => {
        const foot = onMoth(contact(f, index), leg.ankle)
        let nearest = -1,
          min = Infinity
        flowers[index].tips.forEach((tip, j) => {
          if (used.has(j)) return
          const d = inFlower(f, tip).distanceToSquared(foot)
          if (d < min) {
            nearest = j
            min = d
          }
        })
        used.add(nearest)
        return flowers[index].tips[nearest]
      })
    }
    parts.forEach(({ root, knee, flying, ankle, update, cap }, i) => {
      const paw = flying.clone()
      if (m.support > 0 && holds[i]) {
        const hold = inFlower(f, holds[i]).sub(m.pos).applyQuaternion(inv)
        paw.lerp(hold, m.support)
      }
      const joint = knee.clone().lerp(paw, 0.225 * m.support)
      joint.z += Math.sign(knee.z) * 0.16 * m.support
      const tarsus = paw
        .clone()
        .lerp(joint, 0.24)
        .add(V(-0.075, -0.08, 0.045 * Math.sign(ankle.z)))
      update([root, joint, tarsus, paw])
      cap.position.copy(joint)
    })
  }
}

export function createMoth(scene, maps, seed, flowers) {
  const group = new T.Group()
  group.userData.subject = 'moth'
  scene.add(group)
  velvet(group, random(seed + 49), maps.fur)
  eyes(group)
  feelers(group)
  const flap = wings(group, maps.wings)
  const grip = legs(group, flowers)
  const proboscis = dynamicTube(group, 64, (u) => 0.036 - 0.016 * u, chitin, 8)
  const outline = []
  for (let i = 0; i <= 28; i++) {
    const u = i / 28
    const r = 0.369 * (1 - u * 0.84),
      a = u * PI * 4.66
    outline.push(V(-r * sin(a) - 0.24 * u, r * cos(a) - 0.369, 0.04 * sin(PI * u)))
  }
  return {
    group,
    update(p, w) {
      const m = p.moth
      group.position.copy(m.pos)
      group.quaternion.copy(m.q)
      const tip = m.tip.clone().sub(m.pos).applyQuaternion(m.q.clone().invert())
      const chord = tip.sub(MOUTH)
      const path = outline.map((offset, i) => {
        const u = i / 28
        const coil = offset.clone().addScaledVector(outline.at(-1), -u)
        const bend = V(-0.41, -0.44, 0.31).multiplyScalar(sin(PI * u) * m.reach)
        return MOUTH.clone()
          .addScaledVector(chord, u)
          .addScaledVector(coil, 1 - m.reach)
          .add(bend)
      })
      proboscis(path)
      flap(p.t, m, p.env)
      grip(p, m.supportTarget ?? w.target)
    },
  }
}

// All grains have persistent identities. The marked grain occupies the exact contact site.
export function createPollen(scene, seed) {
  const rng = random(seed + 338)
  const group = new T.Group()
  scene.add(group)
  group.userData.subject = 'pollen'
  const granular = new T.MeshStandardMaterial({ color: 0xffb126, emissive: 0x793800, roughness: 0.58 })
  const others = instances(group, granular, GRAINS - 1, new T.IcosahedronGeometry(1, 2), false)
  others.frustumCulled = false
  const grain = new T.Group()
  group.add(grain)
  const shell = new T.IcosahedronGeometry(1, 15)
  const pos = shell.attributes.position
  const cols = []
  for (let i = 0; i < pos.count; i++) {
    const v = V().fromBufferAttribute(pos, i)
    const pores = cos(Math.atan2(v.z, v.x) * 3) * (1 - v.y * v.y)
    const crease = smooth(0.87, 0.995, pores)
    const r = 1 + 0.022 * cos(v.y * 38) * sin(v.x * 37 + v.z * 31) - crease * 0.073
    pos.setXYZ(i, v.x * r, v.y * r, v.z * r)
    const c = shade(0xffc10b)
      .lerp(shade(0xc35301), crease)
      .multiplyScalar(0.65 + rng() * 0.95)
    cols.push(c.r, c.g, c.b)
  }
  shell.setAttribute('color', new T.Float32BufferAttribute(cols, 3))
  mesh(
    grain,
    shell,
    new T.MeshStandardMaterial({ vertexColors: true, emissive: 0xb44d02, roughness: 0.46 }),
    false
  )
  const spines = instances(
    grain,
    new T.MeshStandardMaterial({ color: 0xffe676, emissive: 0x853208 }),
    153,
    new T.ConeGeometry(0.073, 0.24, 5),
    false
  )
  for (let i = 0; i < 153; i++) {
    const a = i * 2.399964,
      y = i / 76 - 1,
      b = sqrt(1 - y * y)
    const n = V(cos(a) * b, y, sin(a) * b)
    instance(spines, i, n.clone().multiplyScalar(1.042), 1, 0.56 + rng() * 0.58, 1, n)
  }
  grain.scale.setScalar(0.046)
  const locations = Array.from({ length: GRAINS }, (_, i) => {
    const a = i * 2.39996,
      d = 0.066 + 0.126 * sqrt(i / GRAINS)
    const x = cos(a) * d
    const phi = 0.62 + 0.9 * sin(a),
      span = 0.109 * sqrt(1 - (x / 0.253) ** 2)
    // The two contact surfaces face each other. Reverse the spiral and turn
    // it into the thorax's local frame so neighbours stay on the same side.
    const angle = -a - (5 * PI) / 12
    const cx = COAT.x + d * cos(angle),
      cz = COAT.z + 0.9 * d * sin(angle)
    return {
      anther: V(x, span * sin(phi), span * cos(phi) - 0.22 * x).sub(ANTHER_OFFSET),
      coat: V(cx, -0.72 * sqrt(1 - (cx / 0.952) ** 2 - (cz / 0.705) ** 2) - 0.05, cz).sub(COAT),
      stigma: V(0.099 * cos(a), 0.075 * sin(a), 0.015 * sin(3 * a)).sub(STIGMA_OFFSET),
      radius: 0.008 + 0.011 * rng(),
    }
  })
  return (p, w) => {
    const origins = {
      anther: [p.flowers[0].anther, p.flowers[0].q, p.flowers[0].scale * p.flowers[0].core],
      coat: [onMoth(p.moth, COAT), p.moth.q, 1],
      stigma: [p.flowers[1].stigma, p.flowers[1].q, p.flowers[1].scale * p.flowers[1].core],
    }
    const [origin, rotation] = origins[w.pollen[0].place]
    grain.position.copy(origin)
    grain.quaternion.copy(rotation)
    const moved = w.state === 'sip' ? smooth(0, 0.24, p.t - w.since / FPS) : 1
    const site = w.target ? 'coat' : 'anther'
    if (moved < 1) grain.quaternion.slerp(origins[site][1], 1 - moved)
    for (let i = 1; i < GRAINS; i++) {
      const place = w.pollen[i].place
      const offset = locations[i][place],
        radius = locations[i].radius
      const [point, q, scale] = origins[place]
      const pos = offset.clone().multiplyScalar(scale).applyQuaternion(q).add(point)
      if (moved < 1 && place === w.pollen[0].place) {
        const [source, orientation] = origins[site]
        pos.lerp(locations[i][site].clone().applyQuaternion(orientation).add(source), 1 - moved)
      }
      instance(others, i - 1, pos, radius)
    }
    others.boundingSphere = null
    others.instanceMatrix.needsUpdate = true
  }
}
