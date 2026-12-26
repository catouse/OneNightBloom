import * as T from 'three'
import { fiberHeight, fibers } from './pollen.js'
import {
  FPS,
  clamp,
  pollenPoint,
  contact,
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
import { exine } from './exine.js'
import { coat } from './coat.js'
import { wings } from './wings.js'
import { antenna, root, tip } from './scent.js'
import { combine, dynamicTube, ellipsoid, instance, mesh, surface, tube } from './geometry.js'

const { sin, cos, PI, abs, sqrt } = Math
const shade = (hex) => new T.Color(hex)
const umber = new T.MeshStandardMaterial({ color: 0x442817, roughness: 0.63 })
const beige = new T.MeshStandardMaterial({ color: 0xd3a165, roughness: 0.62 })
const chitin = new T.MeshStandardMaterial({ color: 0x28190e, roughness: 0.45, side: T.DoubleSide })

function eyes(head, garden) {
  const petals = [new T.Vector4(), new T.Vector4()]
  const axes = [V(), V()]
  const light = { value: 0.4 }
  const eye = new T.ShaderMaterial({
    uniforms: { garden: { value: garden }, petals: { value: petals }, axes: { value: axes }, light },
    vertexShader: /* glsl */ `
      varying vec3 n,view,tangent;
      varying vec2 v;
      void main() {
        v = uv;
        vec4 mv=modelViewMatrix*vec4(position,1.);
        n=normalize(normalMatrix*normal);
        tangent=normalMatrix*vec3(position.z,0.,-position.x);
        view=-mv.xyz;
        gl_Position=projectionMatrix*mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 n,view,tangent;
      varying vec2 v;
      uniform sampler2D garden;
      uniform vec4 petals[2];
      uniform vec3 axes[2];
      uniform float light;

      void main(){
        vec2 p=v*vec2(116.,58.);
        vec2 tile=vec2(1.,1.73205);
        vec2 a=mod(p,tile)-tile*.5, b=mod(p-tile*.5,tile)-tile*.5;
        vec2 cell=dot(a,a)<dot(b,b)?a:b;
        float d=max(abs(cell.x),dot(abs(cell),vec2(.5,.866025)));
        float aa=length(fwidth(p));
        float detail=1.-smoothstep(.33,1.26,aa);
        float seam=smoothstep(.38-min(.11,aa*.35),.5,d)*detail;
        vec2 id=floor(2.*(p-cell)/tile+.5);
        float dye=fract(52.982*fract(dot(id,vec2(.06711,.005837))));
        vec3 T=normalize(tangent);
        vec3 B=normalize(cross(n,T));
        vec3 V=normalize(view);
        vec3 axis=normalize(n);
        // Each ommatidium has its own convex lens above a light-absorbing core.
        vec2 tilt=cell*(.13+.075*dye) + .034*(dye-.5);
        vec3 N=normalize(axis+detail*(tilt.x*T+tilt.y*B));
        vec3 R=reflect(-V,N);
        vec3 world=(vec4(R,0.)*viewMatrix).xyz;
        vec2 uv=.5+vec2(atan(world.x,world.z)*.159155,asin(clamp(world.y,-1.,1.))*.31831);
        vec3 trees=textureLod(garden,uv,1.36).rgb;
        float edge=1.-clamp(dot(axis,V),0.,1.);
        float pupil=smoothstep(.923,.998,dot(axis,V));
        float tint=clamp(.25+1.46*edge+detail*(dye-.5)*.29,0.,1.);
        vec3 c=mix(vec3(.039,.021,.007),vec3(.014,.042,.054),tint);
        c*= (1.-.85*pupil)*(.69+light)*(.96-.36*seam+.19*detail*(dye-.5));
        c+=trees*(.49+1.22*edge)*(.35+1.45*light);
        for(int i=0;i<2;i++){
          vec4 bloom=petals[i];
          float facing=dot(bloom.xyz,world);
          vec3 right=normalize(cross(axes[i],bloom.xyz));
          float a=atan(dot(right,world),dot(cross(bloom.xyz,right),world));
          float r=sqrt(max(0.,1.-facing)/max(.001,1.-bloom.w));
          float radial=sin(13.*a+2.*sin(3.*a));
          float overlap=.15*cos(9.*a-.5*r)+.16*radial;
          float petal=1.-smoothstep(.7+overlap,1.03+overlap,r);
          vec3 tint=mix(vec3(.55,.33,.057),vec3(.38,.45,.5),smoothstep(.12,.42,r));
          c+=tint*light*petal*(.62+.18*radial+.22*sin(19.*a-r));
        }
        float spec=pow(max(0.,dot(R,normalize(vec3(-.43,.76,.58)))),65.);
        float rim=pow(max(0.,dot(world,normalize(vec3(.52,.62,-.84)))),18.);
        c+=vec3(.87,.94,1.)*(.45+light)*2.25*spec+vec3(.35,.66,1.)*rim;
        c+=vec3(.035,.083,.115)*pow(edge,2.3);
        c*=1.-.17*seam;
        gl_FragColor=vec4(c,1.);
      }
    `,
  })
  for (const side of [-1, 1]) {
    const o = mesh(head, new T.SphereGeometry(1, 72, 48), eye)
    o.position.set(-1.175, 0.116, 0.38 * side)
    o.scale.set(0.305, 0.31, 0.253)
    o.userData.subject = side === 1 ? 'eye' : 'farEye'
  }
  return (p) => {
    light.value = p.env.brightness
    const head = onMoth(p.moth, V(-1.175, 0.116, 0))
    p.flowers.forEach((f, i) => {
      const center = inFlower(f, V(0, 0, 3.7)).sub(head)
      const radius = f.scale * (1 + 8.6 * f.open)
      const cutoff = center.length() / Math.hypot(center.length(), radius)
      center.normalize()
      petals[i].set(center.x, center.y, center.z, cutoff)
      axes[i].set(0, 1, 0).applyQuaternion(f.q)
    })
  }
}

// Each section has a continuous shell and short, swept three-dimensional scales.
function velvet(parent, rng, fur) {
  const hairs = []
  const abdomen = new T.Group()
  parent.add(abdomen)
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
    const owner = i === 2 ? abdomen : parent
    const positions = [],
      normals = [],
      colors = []
    const tint = []
    const shell = surface(48, 60, (x, y) => {
      const { p, col } = section(i, x * 2 - 1, y * TAU)
      tint.push(col.r, col.g, col.b)
      return p
    })
    shell.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
    mesh(owner, shell, skinMat)
    const nScales = [5400, 16300, 11300][i]
    for (let k = 0; k < nScales; k++) {
      const a = rng() * TAU
      const { p, n, col } = section(i, rng() * 1.997 - 0.998, a)
      const length = rng()
      const size = (0.051 + 0.097 * length) * (i === 1 ? 1.16 : i === 2 ? 0.78 : 0.8)
      // The ventral scales share their density and envelope with the contact model.
      const chest = i === 1 ? smooth(-0.39, -0.61, p.y) : 0
      const density = chest ? fibers(p) : 0
      const dir = V(0.92, 0.32 * (rng() - 0.5), 0.33 * (rng() - 0.5))
        .addScaledVector(n, 0.69)
        .normalize()
      const reach = fiberHeight(density) * (0.29 + 0.71 * length)
      // Swept scales lie flatter than the longest free tips.
      const scale = mix(size, Math.min(size, reach / Math.max(0.66, dir.dot(n))), chest)
      const lateral = V(0, sin(a), -cos(a)).multiplyScalar(
        (0.0016 + 0.0039 * rng()) * (1 - chest * (1 - density) * 0.48)
      )
      col.multiplyScalar(0.39 + 1.76 * rng())
      const end = p.clone().addScaledVector(dir, scale)
      p.addScaledVector(n, -0.004)
      if (chest > 0.4 && p.x > -0.73 && p.x < 0.18 && p.z > -0.235 && p.z < 0.56) {
        // The underside has longer guard hairs among the short swept scales.
        const lift = smooth(0.4, 1, chest) * 0.61
        const exposed = end.clone().sub(p).dot(n)
        end.addScaledVector(n, (reach - exposed) * lift)
        lateral.x += lateral.y * 0.36 - lateral.z * 0.47
        hairs.push({ root: p, n, tip: end, width: lateral, col })
        continue
      }
      const left = p.clone().add(lateral),
        right = p.clone().sub(lateral)
      for (const v of [left, right, end]) {
        positions.push(v.x, v.y, v.z)
        normals.push(n.x, n.y, n.z)
        const mult = v === end ? 1.52 : 0.88
        colors.push(col.r * mult, col.g * mult, col.b * mult)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    mesh(owner, g, scaleMat, false)
  }
  const bend = coat(parent, hairs, scaleMat)
  return (p, w) => {
    const feed = p.moth.support * p.moth.reach
    const pump = feed * (0.012 + 0.021 * sin(p.t * 6.75 + 0.38 * sin(p.t * 2.75)))
    abdomen.scale.set(1 - 0.48 * pump, 1 + pump, 1 + 0.86 * pump)
    abdomen.position.set(0.54 * (1 - abdomen.scale.x), 0.24 * pump, 0)
    bend(p, w)
  }
}

function feelers(group) {
  const antennae = []
  const palps = []
  for (const s of [-1, 1]) {
    const pivot = new T.Group()
    pivot.position.copy(root(s))
    group.add(pivot)
    const points = [
      root(s),
      V(-1.74, 0.7, 0.37 * s),
      V(-2.39, 1.06, 0.74 * s),
      V(-2.91, 1.18, 1.05 * s),
      tip(s),
    ].map((point) => point.sub(pivot.position))
    const axis = new T.CatmullRomCurve3(points)
    const stem = [tube(points, (u) => 0.014 + 0.027 * sin(u * PI), 29, 7)]
    for (let i = 1; i < 31; i++) {
      const u = i / 32,
        center = axis.getPoint(u)
      const tip = center.clone().add(V(0.042, 0.049, 0.103 * s).multiplyScalar(sin(u * PI)))
      stem.push(tube([center, tip], 0.005, 2, 3))
    }
    palps.push(
      tube(
        [V(-1.06, -0.24, 0.21 * s), V(-1.4, -0.22, 0.155 * s), V(-1.68, -0.034, 0.114 * s)],
        (u) => 0.116 * (1 - u) + 0.024,
        11,
        7
      )
    )
    combine(pivot, stem, umber, false)
    antennae.push({ pivot, s })
    ellipsoid(pivot, beige, points[4], V(0.057, 0.025, 0.03))
  }
  combine(group, palps, beige)
  return (t, support) => {
    for (const { pivot, s } of antennae) {
      const { yaw, pitch } = antenna(t, s, support)
      pivot.rotation.set(0, yaw, pitch, 'YXZ')
    }
  }
}

function legs(group, flowers) {
  const parts = []
  for (const s of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const root = V(-0.59 + j * 0.42, -0.29, 0.29 * s)
      const knee = V(-0.97 + j * 0.92 + (j === 1 ? 0.16 : 0), -0.69, 0.69 * s)
      const flying = j === 0 ? V(-0.95, -0.84, 0.5 * s) : V(-0.57 + j * 1.095, -1.23 + 0.14 * j, 0.67 * s)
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
      // Fold the joints in sequence as weight shifts. Keep the last
      // segment of each gripping foot planted on its own filament.
      const load = m.support * m.reach
      const step = load * smooth(0.52, 1, sin(p.t * 3.72 + i * 2.43))
      joint.y += step * 0.036
      joint.x -= step * 0.019
      tarsus.z += Math.sign(ankle.z) * step * 0.022
      const toe = paw.clone().lerp(tarsus, 0.27)
      toe.y += 0.029 * step
      update([root, joint, tarsus, toe, paw])
      cap.position.copy(joint)
    })
  }
}

export function createMoth(scene, maps, seed, flowers) {
  const group = new T.Group()
  group.userData.subject = 'moth'
  scene.add(group)
  const breathe = velvet(group, random(seed + 49), maps.fur)
  const reflect = eyes(group, maps.garden)
  const sweep = feelers(group)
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
    update(p, w, rate = 0) {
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
      breathe(p, w)
      reflect(p)
      sweep(p.t, m.support)
      flap(p.t, m, p.env, rate)
      grip(p, m.supportTarget ?? w.target)
    },
  }
}

// All grains have persistent identities. The marked grain occupies the exact contact site.
export function createPollen(scene, seed) {
  const group = new T.Group()
  scene.add(group)
  group.userData.subject = 'pollen'
  const { grain, others, material, colors, detail } = exine(group, GRAINS, seed)
  const axis = V(1, 0, 0)
  const rot = new T.Quaternion()
  const spin = new T.Quaternion()
  function orientation(p, g) {
    const host =
      g.rotation ?? (g.place === 'anther' ? p.flowers[0].q : g.place === 'stigma' ? p.flowers[1].q : p.moth.q)
    rot.copy(host)
    const movedAt = g.deposited ?? g.picked
    if (movedAt !== null && p.t - movedAt / FPS < 0.21) {
      const from = g.deposited !== null ? p.moth.q : p.flowers[0].q
      rot.slerp(from, 1 - smooth(0, 0.21, p.t - movedAt / FPS))
    }
    return rot.multiply(spin.setFromAxisAngle(axis, g.spin))
  }
  const order = (others.userData.grainIndices = [])
  return (p, w, selected = 0, camera) => {
    // Keep tint and rotation attached to each grain when its instance slot changes.
    if (group.userData.activeGrain !== selected) {
      group.userData.activeGrain = selected
      material.color.copy(colors[selected])
      let slot = 0
      colors.forEach((color, i) => {
        if (i === selected) return
        order[slot] = i
        others.setColorAt(slot++, color)
      })
      others.instanceColor.needsUpdate = true
    }
    const marked = w.pollen[selected]
    grain.position.copy(pollenPoint(p, marked))
    grain.scale.setScalar(marked.radius)
    grain.quaternion.copy(orientation(p, marked))
    detail(camera)
    for (let k = 0; k < order.length; k++) {
      const g = w.pollen[order[k]]
      instance(others, k, pollenPoint(p, g), g.radius, g.radius, g.radius, orientation(p, g))
    }
    others.boundingSphere = null
    others.instanceMatrix.needsUpdate = true
  }
}
