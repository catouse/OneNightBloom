import * as T from 'three'
import { eyes } from './eyes.js'
import { fiberHeight, fibers, pollenOrientation } from './pollen.js'
import { clamp, pollenPoint, GRAINS, inFlower, mix, random, smooth, TAU, V } from './simulation.js'
import { NECK, footReach } from './anatomy.js'
import { exine } from './exine.js'
import { pollenkitt } from './pollenkitt.js'
import { liquidThreads } from './mucilage.js'
import { proboscisPoint, proboscisRadius } from './proboscis.js'
import { coat } from './coat.js'
import { wings } from './wings.js'
import { visitLight } from './visit-light.js'
import { antenna, root, tip } from './scent.js'
import { combine, dynamicTube, ellipsoid, instance, instances, mesh, surface, tube } from './geometry.js'

const { sin, cos, PI, abs, sqrt } = Math
const shade = (hex) => new T.Color(hex)
const umber = new T.MeshStandardMaterial({ color: 0x442817, roughness: 0.63 })
const beige = new T.MeshStandardMaterial({ color: 0xd3a165, roughness: 0.62 })
const chitin = new T.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.54,
  side: T.DoubleSide,
  emissive: 0x130903,
})

// Each section has a continuous shell and short, swept three-dimensional scales.
function velvet(parent, head, rng, fur, fine, exchange) {
  const hairs = []
  const abdomen = new T.Group()
  abdomen.name = 'Abdomen'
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
  const plates = [0, 0.131, 0.273, 0.423, 0.572, 0.708, 0.83, 0.93, 1]
  function section(index, u, a) {
    const c = cos(a),
      s = sin(a)
    let x, y, z, n, col
    if (index < 2) {
      const thorax = index === 1
      const collar = thorax ? smooth(-0.27, -0.72, u) * smooth(-1, -0.78, u) * smooth(-0.4, 0.35, c) : 0
      const r = sqrt(Math.max(0, 1 - u * u)) * (1 + 0.118 * collar)
      const stripe = abs(c + 0.18 * u + 0.11 * u * u + 0.019 * sin(17 * u + 4 * a))
      x = thorax ? u * 0.952 : -1.02 + u * 0.563
      y = thorax ? 0.72 * r * c : 0.052 + 0.476 * r * c
      z = (thorax ? 0.705 : 0.491) * r * s
      n = V(u * 0.76, c * r, s * r).normalize()
      col = brown.clone().lerp(dark, 0.63)
      if (thorax) {
        const streak = smooth(0.07, 0.02, abs(stripe - 0.72)) + 0.6 * smooth(0.09, 0.02, abs(stripe - 0.28))
        col.lerp(cream, clamp(streak + 0.48 * collar + 0.12 * smooth(-0.4, -0.89, u)))
        if (c < -0.2) col.lerp(cream, smooth(-0.15, -0.91, c) * 0.88)
      } else col.lerp(cream, 0.28 + 0.48 * smooth(0.2, -0.65, c))
    } else {
      const v = (u + 1) * 0.5
      const arc = v - (0.024 * c + 0.005 * sin(3 * a + v * 7)) * sin(PI * v)
      let plate = 0
      while (plate < 7 && arc > plates[plate + 1]) plate++
      const rib = (arc - plates[plate]) / (plates[plate + 1] - plates[plate])
      // Each tergite overlaps the flexible membrane below its rear edge.
      const groove = smooth(0.78, 1, rib) + smooth(0.2, 0, rib)
      const r =
        (0.574 + 0.127 * sin(v * 3.92)) * (1 - v ** 1.79) ** 0.56 * (0.99 - 0.054 * groove + 0.025 * sin(PI * rib))
      x = 0.54 + v * 3.18
      y = r * c - 0.055 - 0.32 * v - 0.32 * v * v
      z = r * (0.874 + 0.027 * cos(3 * a)) * s
      n = V(0.08 + 0.35 * v - 0.42 * sin(TAU * rib) * groove, c, s).normalize()
      const bar = smooth(0.275, 0.08, abs(rib - 0.57 - 0.149 * c)) * (0.58 + 0.21 * cos(3.8 * plate))
      col = brown.clone().lerp(dark, 0.58 + 0.33 * cos(6.28 * rib))
      col.lerp(cream, bar * smooth(0.93, 0.38, c))
      col.lerp(cream, 0.82 * smooth(-0.17, -0.85, c))
      if (abs(c - 0.11) < 0.29 && rib < 0.35) col.lerp(shade(0xef9461), 0.57 * smooth(7, 3, plate))
      col.lerp(cream, 0.57 * smooth(0.14, 0.035, abs(c - 0.57 - 0.086 * sin(6.1 * v))))
      col.lerp(dark, clamp(0.36 * groove + 0.7 * smooth(0.86, 0.974, v)))
    }
    return { p: V(x, y, z), n, col }
  }
  for (let i = 0; i < 3; i++) {
    const owner = i === 2 ? abdomen : i === 0 ? head : parent
    const positions = [],
      normals = [],
      colors = []
    const tint = []
    const headUV = []
    const shell = surface(48, i === 2 ? 144 : 60, (x, y) => {
      const { p, col } = section(i, x * 2 - 1, y * TAU)
      tint.push(col.r, col.g, col.b)
      if (!i) headUV.push(0.5 + 0.69 * p.z + 0.19 * (p.x + 1), 0.46 + 0.83 * p.y)
      return p
    })
    if (!i) shell.setAttribute('uv', new T.Float32BufferAttribute(headUV, 2))
    shell.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
    mesh(owner, shell, skinMat)
    const nScales = [5400, 16300, 11300][i]
    for (let k = 0; k < nScales; k++) {
      const a = rng() * TAU
      const { p, n, col } = section(i, rng() * 1.997 - 0.998, a)
      const length = rng()
      const tail = i === 2 ? smooth(3.22, 3.64, p.x) : 0
      const size = (0.051 + 0.097 * length) * (i === 1 ? 1.16 : i === 2 ? 0.79 + tail * 1.52 : 0.84)
      // The ventral scales share their density and envelope with the contact model.
      const chest = i === 1 ? smooth(-0.39, -0.61, p.y) : 0
      const density = chest ? fibers(p) : 0
      const dir = V(
        i === 0 ? 0.54 : 0.92,
        0.32 * (rng() - 0.5) - 0.16 * tail,
        0.33 * (rng() - 0.5) + tail * 0.52 * sin(a)
      )
        .addScaledVector(n, i === 0 ? 0.89 : 0.69 - 0.55 * tail)
        .normalize()
      const reach = fiberHeight(density) * (0.29 + 0.71 * length)
      // Swept scales lie flatter than the longest free tips.
      const scale = mix(size, Math.min(size, reach / Math.max(0.66, dir.dot(n))), chest)
      const lateral = V(0, sin(a), -cos(a)).multiplyScalar(
        (0.0016 + 0.0039 * rng()) * (1 - chest * (1 - density) * 0.48) * (i === 0 ? 0.54 : 1)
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
  // Paired spiracles sit in the pale lateral markings, moving with the
  // abdomen as it pumps. The lighter lip surrounds a recessed dark slit.
  const openings = instances(abdomen, beige, 28, new T.SphereGeometry(1, 12, 8), false)
  openings.name = 'Spiracles'
  for (let j = 0; j < 7; j++)
    for (const side of [-1, 1]) {
      const v = mix(plates[j], plates[j + 1], 0.35)
      const { p, n } = section(2, v * 2 - 1, side * (1.46 + 0.033 * cos(j * 3)))
      const k = 4 * j + (side > 0 ? 2 : 0)
      const r = 0.037 - 0.014 * v
      instance(openings, k, p, r * 1.51, r * 1.1, r * 0.62, n, 0xf5d1a3)
      instance(openings, k + 1, p.addScaledVector(n, r), r, r * 0.34, r * 0.43, n, 0x2d2018)
    }
  fine.push(openings)
  // Down grows in small tufts between the longer guard hairs. Give each
  // its own sweep but leave the original follicles responsible for pickup.
  const down = random(1284)
  const guards = hairs.length
  for (let i = 0; i < guards; i++) {
    const { root, tip, n, width, col } = hairs[i]
    const curl = sin(31 * root.x + 18 * root.z)
    const count = Math.floor(0.92 + 0.48 * curl + 0.93 * down())
    for (let j = 0; j < count; j++) {
      const fork = width.clone().projectOnPlane(n).normalize()
      const sign = j ? -1 : 1
      const foot = root.clone().addScaledVector(fork, sign * (0.0007 + 0.002 * down()))
      const end = root
        .clone()
        .lerp(tip, 0.59 + 0.28 * down())
        .addScaledVector(fork, sign * (0.005 + 0.014 * down()) + 0.008 * curl)
      hairs.push({
        root: foot,
        guard: i,
        n,
        tip: end,
        col: col.clone().multiplyScalar(0.75 + 0.49 * down()),
        width: width
          .clone()
          .multiplyScalar(0.22 + 0.32 * down())
          .applyAxisAngle(n, down() - 0.5),
        down: true,
      })
    }
  }
  exchange?.warm(skinMat)
  exchange?.warm(scaleMat)
  const bend = coat(parent, hairs, scaleMat, exchange)
  return (p, w) => {
    const feed = p.moth.support * p.moth.reach
    const pump = feed * (0.012 + 0.021 * sin(p.t * 6.75 + 0.38 * sin(p.t * 2.75)))
    abdomen.scale.set(1 - 0.48 * pump, 1 + pump, 1 + 0.86 * pump)
    const load = p.moth.balance
    abdomen.rotation.set(0.019 * load, -0.039 * load, 0.063 * load + 0.028 * p.moth.reach)
    // Keep the first plate seated at the thorax during counter-rotation.
    abdomen.position.set(-0.54 * abdomen.scale.x, 0, 0).applyQuaternion(abdomen.quaternion)
    abdomen.position.x += 0.54
    abdomen.position.y += 0.24 * pump
    exchange?.shade.tail.value
      .set(3.13, -0.52, 0)
      .multiply(abdomen.scale)
      .applyQuaternion(abdomen.quaternion)
      .add(abdomen.position)
    bend(p, w)
  }
}

function feelers(group) {
  const antennae = []
  const palps = []
  for (const s of [-1, 1]) {
    const pivot = new T.Group()
    pivot.name = s < 0 ? 'Left antenna' : 'Right antenna'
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
    const stem = [tube(points, (u) => 0.014 + 0.027 * sin(u * PI) + 0.029 * smooth(0.16, 0.06, u), 44, 9)]
    const scape = axis.getPoint(0.074)
    ellipsoid(pivot, umber, scape, V(0.093, 0.056, 0.059), [0, s * 0.34, -0.61])
    ellipsoid(pivot, beige, axis.getPoint(0.116), V(0.022, 0.049, 0.044), [0, s * 0.34, -0.61])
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
  return (t, moth) => {
    for (const { pivot, s } of antennae) {
      const { yaw, pitch } = antenna(t, s, moth)
      pivot.rotation.set(0, yaw, pitch, 'YXZ')
    }
  }
}

function legs(group, flowers, fine, shadow) {
  const parts = []
  const hook = tube(
    [V(), V(0.019, 0.022, 0), V(0.015, 0.048, 0), V(-0.003, 0.057, 0)],
    (u) => 0.008 * (1 - u) + 0.001,
    7,
    5
  )
  const claws = instances(group, umber, 12, hook, false)
  claws.name = 'Tarsal claws'
  const spurs = instances(group, beige, 6 * 8, new T.ConeGeometry(1, 1, 5), false)
  spurs.name = 'Tibial spurs'
  for (const batch of [claws, spurs]) {
    batch.frustumCulled = false
    batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
    fine.push(batch)
  }
  // Each joint lands on a ring of the dynamic tube. Broader femora give
  // way to narrow tibiae and a flexible, banded tarsus.
  const widths = [
    0.039, 0.044, 0.046, 0.044, 0.043, 0.039, 0.032, 0.036, 0.023, 0.024, 0.024, 0.025, 0.026, 0.03, 0.029, 0.018,
    0.017, 0.015, 0.014, 0.012, 0.011, 0.009,
  ]
  const pigment = []
  for (let k = 0; k <= 21; k++)
    for (let i = 0; i <= 8; i++) {
      const stripe = k === 6 || k === 8 || k === 13 || k === 16 || k === 19
      const col = shade(stripe ? 0xc19159 : k < 7 ? 0x785138 : 0x472b1a).multiplyScalar(
        0.71 + 0.29 * cos((i * PI) / 4)
      )
      pigment.push(col.r, col.g, col.b)
    }
  const rings = new T.Float32BufferAttribute(pigment, 3)
  for (const s of [-1, 1]) {
    for (let j = 0; j < 3; j++) {
      const root = V(-0.59 + j * 0.42, -0.29, 0.29 * s)
      const knee = V(-0.97 + j * 0.92 + (j === 1 ? 0.16 : 0), -0.69, 0.69 * s)
      const flying = j === 0 ? V(-0.95, -0.84, 0.5 * s) : V(-0.57 + j * 1.095, -1.23 + 0.14 * j, 0.67 * s)
      const update = dynamicTube(group, 21, (u) => widths[Math.round(u * 21)], chitin, 8)
      update.mesh.castShadow = true
      update.mesh.geometry.setAttribute('color', rings)
      const cap = ellipsoid(group, umber, knee, V(0.042, 0.049, 0.042))
      parts.push({ root, knee, flying, side: s, update, cap })
    }
  }
  const points = widths.map(() => V()),
    dir = V(),
    axis = V(),
    across = V(),
    normal = V(),
    origin = V()
  const basis = new T.Matrix4(),
    turn = new T.Quaternion()
  return (p, index) => {
    const m = p.moth
    const inv = m.q.clone().invert()
    const f = p.flowers[index]
    const holds = flowers[index].holds
    parts.forEach(({ root, knee, flying, side, update, cap }, i) => {
      const paw = flying.clone()
      const plant = footReach(m.support, i)
      if (m.support > 0 && holds[i]) {
        const hold = inFlower(f, holds[i]).sub(m.pos).applyQuaternion(inv)
        paw.lerp(hold, plant)
        const arc = plant * (1 - plant) * 4
        paw.y += 0.16 * arc
        paw.z += side * 0.054 * arc
      }
      const joint = knee.clone().lerp(paw, 0.225 * plant)
      joint.z += side * 0.16 * plant
      const tarsus = paw
        .clone()
        .lerp(joint, 0.24)
        .add(V(-0.075, -0.08, 0.045 * side))
      // Fold the joints in sequence as weight shifts. Keep the last
      // segment of each gripping foot planted on its own filament.
      const load = plant * m.reach
      joint.y += 0.045 * f.canopy.feet[i].load * (1 + 0.19 * m.balance)
      const step = load * smooth(0.52, 1, sin(p.t * 3.72 + i * 2.43))
      joint.y += step * 0.036
      joint.x -= step * 0.019
      tarsus.z += side * step * 0.022
      shadow?.joint.value[i].copy(joint)
      shadow?.foot.value[i].copy(paw)
      for (let j = 0; j <= 7; j++) {
        const u = j / 7,
          bow = sin(PI * u)
        points[j].lerpVectors(root, joint, u).y += 0.023 * bow
        points[7 + j].lerpVectors(joint, tarsus, u).z += side * 0.018 * bow
        points[14 + j].lerpVectors(tarsus, paw, u).y += bow * (0.026 * step - 0.043 + 0.052 * load)
      }
      update(points)
      cap.position.copy(joint)
      axis.subVectors(tarsus, joint).normalize()
      across.set(0.21, 0, side).projectOnPlane(axis).normalize()
      for (let k = 0; k < 8; k++) {
        const last = k >= 6
        dir
          .copy(axis)
          .addScaledVector(across, k % 2 ? 1.18 : -1.18)
          .normalize()
        const length = last ? 0.092 : 0.048
        origin.copy(points[8 + Math.min(k, 6)]).addScaledVector(dir, 0.5 * length)
        const width = last ? 0.009 : 0.004
        instance(spurs, i * 8 + k, origin, width, length, width, dir)
      }
      axis.subVectors(paw, points[20]).normalize()
      across.set(0.24, 0, side).projectOnPlane(axis).normalize()
      for (let k = 0; k < 2; k++) {
        const s = k ? 1 : -1
        dir.copy(across).multiplyScalar(s)
        normal.crossVectors(dir, axis)
        turn.setFromRotationMatrix(basis.makeBasis(dir, axis, normal))
        origin
          .copy(paw)
          .addScaledVector(axis, -0.027)
          .addScaledVector(dir, 0.006 + 0.004 * load)
        instance(claws, i * 2 + k, origin, 1 - 0.24 * load, 1, 1, turn)
      }
    })
    spurs.instanceMatrix.needsUpdate = claws.instanceMatrix.needsUpdate = true
  }
}

function tongue(group, fine) {
  const wax = new T.MeshStandardMaterial({ color: 0x845338, roughness: 0.39, emissive: 0x170903 })
  wax.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec2 tubeUV;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n tubeUV=uv;')
    shader.fragmentShader =
      'varying vec2 tubeUV;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        /* glsl */ `
      #include <color_fragment>
      float seam=abs(sin(tubeUV.x*6.283185));
      float arc=tubeUV.y*192.+.26*sin(tubeUV.x*12.566);
      float rings=(1.-smoothstep(.17,.64,fwidth(arc)))*cos(arc*6.283185);
      diffuseColor.rgb*= (.43+.57*smoothstep(.022,.24,seam))*(.85+.17*rings);
      diffuseColor.rgb*=mix(vec3(1.47,1.26,1.),vec3(.72),smoothstep(.0,.14,tubeUV.y));
    `
      )
  }
  const segments = 128
  const sweep = dynamicTube(group, segments, proboscisRadius, wax, 12)
  sweep.mesh.name = 'Proboscis'
  const path = Array.from({ length: segments + 1 }, () => V())
  const brushes = []
  for (let i = 0; i < 19; i++) {
    const a = i * 2.4,
      y = -i * 0.005
    const start = V(0.013 * cos(a), y, 0.013 * sin(a))
    const end = V(0.029 * cos(a), y + 0.018 + 0.009 * sin(a * 5), 0.029 * sin(a))
    brushes.push(tube([start, end], (u) => 0.0024 - 0.00196 * u, 2, 4))
  }
  const brush = combine(group, brushes, beige, false)
  brush.name = 'Sensilla'
  fine.push(brush)
  const up = V(0, 1, 0),
    dir = V()
  return (m) => {
    for (let i = 0; i <= segments; i++) proboscisPoint(m.tube, i / segments, path[i])
    sweep(path)
    brush.position.copy(path[segments])
    brush.quaternion.setFromUnitVectors(up, dir.subVectors(path[segments], path[segments - 1]).normalize())
  }
}

export function createMoth(scene, maps, seed, flowers) {
  const group = new T.Group()
  group.userData.subject = 'moth'
  scene.add(group)
  const fine = []
  const head = new T.Group()
  head.name = 'Head'
  group.add(head)
  const exchange = maps.field && visitLight(flowers, maps.field)
  const breathe = velvet(group, head, random(seed + 49), maps.fur, fine, exchange)
  const reflect = eyes(head, maps.field, fine)
  const sweep = feelers(head)
  const flap = wings(group, maps.wings, fine, exchange?.shade)
  const grip = legs(group, flowers, fine, exchange?.shade)
  const feed = tongue(group, fine)
  return {
    group,
    detail(camera) {
      const nearby = camera.position.distanceTo(group.position) < 26 * camera.zoom
      for (const part of fine) part.visible = nearby
    },
    update(p, w, rate = 0) {
      const m = p.moth
      group.position.copy(m.pos)
      group.quaternion.copy(m.q)
      exchange?.update(p)
      head.quaternion.copy(m.head)
      head.position.copy(NECK).applyQuaternion(m.head).negate().add(NECK)
      feed(m)
      breathe(p, w)
      reflect(p)
      sweep(p.t, m)
      flap(p.t, m, p.env, rate)
      grip(p, m.supportTarget ?? w.target)
    },
  }
}

// All grains have persistent identities. The marked grain occupies the exact contact site.
export function createPollen(scene, seed, dew) {
  const group = new T.Group()
  scene.add(group)
  group.userData.subject = 'pollen'
  const { grain, others, material, colors, detail, select, touch } = exine(group, GRAINS, seed)
  const bind = pollenkitt(group)
  const release = liquidThreads(group, dew)
  const sites = new Array(GRAINS)
  const rot = new T.Quaternion()
  function orientation(p, g, slot) {
    pollenOrientation(p, g, rot)
    touch(slot, p.grips?.[g.id - 1], rot, sites[g.id - 1], g.radius)
    return rot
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
      select(selected, order)
    }
    const marked = w.pollen[selected]
    for (let i = 0; i < GRAINS; i++) sites[i] = pollenPoint(p, w.pollen[i])
    grain.position.copy(sites[selected])
    grain.scale.setScalar(marked.radius)
    grain.quaternion.copy(orientation(p, marked, 0))
    const near = detail(camera)
    bind(w.pollen, sites, near)
    release(p, w.pollen, sites, near)
    for (let k = 0; k < order.length; k++) {
      const g = w.pollen[order[k]]
      instance(others, k, sites[order[k]], g.radius, g.radius, g.radius, orientation(p, g, k + 1))
    }
    others.boundingSphere = null
    others.instanceMatrix.needsUpdate = true
  }
}
