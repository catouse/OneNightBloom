import * as T from 'three'
import { FPS, GRAINS, LOBE, STIGMA, STIGMA_OFFSET, V, TAU, flowers, random, onMoth, smooth } from './anatomy.js'
import { tube, combine, instance, instances, surface, MICRO_CASTERS, Y } from './geometry.js'
import { residue } from './pollenkitt.js'
import { wetFraction } from './pollen.js'
import { mantle } from './mucilage.js'

const { cos, sin } = Math
const lobe = STIGMA.clone().sub(STIGMA_OFFSET)

// A thin meniscus climbs the lower spines of a deposited grain. Its skirt
// sinks into the papillae; the broken upper edge turns back into the wall.
function menisci(core, dew) {
  const profile = [
    [1.24, -0.22],
    [1.18, -0.035],
    [1.05, 0.048],
    [0.97, 0.2],
    [0.98, 0.34],
    [1.043, 0.436],
    [0.994, 0.491],
    [0.84, 0.54],
  ]
  const tint = []
  const sides = 52
  const shape = surface(profile.length - 1, sides, (u, v) => {
    const a = u * TAU
    const [r, h] = profile[Math.round(v * (profile.length - 1))]
    const edge = 0.12 * sin(3 * a + 1.5 * v) + 0.062 * cos(7 * a) + 0.04 * sin(11 * a - v)
    const w = r + (1 - 0.71 * v) * edge
    tint.push(1, 0.89 + edge * 0.5, 0.72, smooth(0, 0.52, v) * (0.72 + 1.3 * edge))
    return V(w * cos(a), h + edge * (0.3 + v * 0.53), -w * sin(a))
  })
  shape.setAttribute('color', new T.Float32BufferAttribute(tint, 4))
  const fluid = new T.MeshStandardMaterial({
    vertexColors: true,
    color: 0xffdf89,
    roughness: 0.082,
    transparent: true,
    opacity: 0.65,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
  })
  fluid.onBeforeCompile = (shader) => {
    dew.wet(shader)
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      // The curved wet edge catches the rim light above the shadow of
      // the grain. Leave the underlying papillae visible at normal incidence.
      outgoingLight += .41*glints(reflected,56.) + (.09+.42*grazing)*gardenReflection(reflected,1.9);
      diffuseColor.a = min(.87, diffuseColor.a*(.81+1.78*grazing));
      #include <opaque_fragment>
    `
    )
  }
  const film = instances(core, fluid, GRAINS, shape, false)
  film.name = 'Wetting fronts'
  film.instanceMatrix.setUsage(T.DynamicDrawUsage)
  film.count = 0
  film.boundingSphere = new T.Sphere(STIGMA.clone(), 0.45)
  const fragments = residue(core, GRAINS * 3)
  fragments.name = 'Trapped powder'
  fragments.boundingSphere = film.boundingSphere
  fragments.layers.enable(MICRO_CASTERS)
  const contact = V()
  const transform = new T.Matrix4()
  const axis = V(),
    seat = V()
  const pose = new T.Quaternion(),
    twist = new T.Quaternion()
  return (contacts) => {
    film.count = fragments.count = 0
    for (const g of contacts) {
      if (!g.wet) continue
      axis.subVectors(g.local, lobe).divide(LOBE).divide(LOBE).normalize()
      seat.copy(g.local).addScaledVector(axis, -0.91 * g.r)
      pose.setFromUnitVectors(Y, axis).multiply(twist.setFromAxisAngle(Y, TAU * g.patch))
      const width = g.r * (0.38 + 0.62 * g.wet)
      const height = g.r * (0.08 + 0.92 * g.wet)
      instance(film, film.count++, seat, width, height, width, pose)
      // As the guard hairs let go, a few chips are caught on the liquid
      // skirt. Carry them on the very same vertices as the film spreads.
      film.getMatrixAt(film.count - 1, transform)
      const count = 1 + Math.floor(3 * g.patch)
      for (let j = 0; j < count; j++) {
        const col = Math.floor(sides * ((g.patch * 7 + j * 0.382) % 1))
        const k = (sides + 1) * (2 + j) + col
        contact.fromBufferAttribute(shape.attributes.position, k).applyMatrix4(transform)
        const size = g.r * (0.074 + 0.048 * g.patch) * smooth(0, 0.11, g.wet) / (1 + 0.32 * j)
        if (size > 0.0001) instance(fragments, fragments.count++, contact, size, size, size, pose)
      }
    }
    film.instanceMatrix.needsUpdate = true
    fragments.instanceMatrix.needsUpdate = true
  }
}

// Capillary necks end inside both wet surfaces. Use a fixed neighbour list
// in the unloaded lobe, then update just the endpoints as the papillae flex.
function secretionFilm(core, tips, dew) {
  const wetting = menisci(core, dew)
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
  const cover = mantle(film, tips, dew)
  const axis = V(),
    mid = V(),
    point = V()
  function bridge(a, b, r) {
    axis.subVectors(b, a)
    const span = axis.length()
    if (span < 0.002 || r < 0.00035) return
    instance(film, film.count++, mid.lerpVectors(a, b, 0.5), r, 0.5 * span, r, axis.normalize())
  }
  function spread(contacts, changed) {
    if (changed) cover()
    wetting(contacts)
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
      bridge(b.cap, point, neck * b.r * (0.69 + 0.45 * g.wet))
    }
    film.instanceMatrix.needsUpdate = true
  }
  spread([], true)
  return { film, spread }
}

function secretion(silk, dew, cells) {
  const material = new T.MeshStandardMaterial({
    vertexColors: cells,
    color: cells ? 0xffe8a0 : 0xffedae,
    roughness: cells ? 0.23 : 0.44,
    emissive: cells ? 0x724717 : 0x463314,
    map: silk,
    bumpMap: silk,
    bumpScale: cells ? 0.00034 : 0.00075,
  })
  material.onBeforeCompile = (shader) => {
    if (cells) {
      shader.vertexShader =
        'attribute vec2 hydration; varying vec2 vWater;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWater=hydration;')
      const direct = T.ShaderChunk.lights_fragment_begin.replaceAll(
        'RE_Direct( directLight,',
        /* glsl */ `{
          float through=max(0.,-dot(directLight.direction,normal));
          float rim=max(0.,-dot(directLight.direction,geometryViewDir));
          sap+=directLight.color*through*(.089+.19*rim*rim);
        }
        RE_Direct( directLight,`
      )
      shader.fragmentShader =
        '#define PAPILLA\nvarying vec2 vWater;\n' +
        shader.fragmentShader
          .replace('#include <lights_fragment_begin>', 'vec3 sap=vec3(0.);\n' + direct)
          .replace(
            '#include <opaque_fragment>',
            /* glsl */ `
            // Shorter light paths through swollen, translucent crowns.
            outgoingLight+=sap*sqrt(diffuseColor.rgb)*moist*(.34+.62*vWater.x+.29*vWater.y);
            #include <opaque_fragment>
          `
          )
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      /* glsl */ `
      #include <normal_fragment_maps>
      float film=texture2D(map,vMapUv*vec2(.65,1.3)).g;
      roughnessFactor=clamp(roughnessFactor+.41*(.53-film),.13,.58);
      #ifdef PAPILLA
        // The base shares the matte cuticle of the branch. The receptive
        // shoulder, where liquid bridges form, holds a smooth wet film.
        float moist=smoothstep(.32,.88,vMapUv.y+.13*(film-.5)+.21*vWater.x+.19*vWater.y);
        roughnessFactor=mix(.56,roughnessFactor*(1.05-.43*vWater.x-.19*vWater.y),moist);
        diffuseColor.rgb*=mix(vec3(.85,.74,.54),vec3(1.07,1.11,1.19),vWater.x);
        totalEmissiveRadiance*=.34+moist*(.42+.45*vWater.x);
      #endif
      float grazingAngle=1.-abs(dot(normal,normalize(vViewPosition)));
      diffuseColor.rgb *= mix(vec3(.9,.93,.73),vec3(1.27,1.09,1.14),film);
      totalEmissiveRadiance *= .78+1.65*grazingAngle;
    `
    )
    dew.wet(shader)
  }
  return material
}

// Flared feet overlap beneath the secretion. The stem narrows and the
// crown turns away from the axis before ending in a slightly dented dome.
function papillaShape(close) {
  const profile = [
    [-1.08, 0.78],
    [-0.71, 1.19],
    [-0.49, 1.07],
    [-0.13, 0.72],
    [0.23, 0.69],
    [0.52, 0.86],
    [0.74, 0.8],
    [0.92, 0.56],
    [1, 0.27],
    [0.973, 0],
  ]
  const tint = []
  const shape = surface(profile.length - 1, close ? 13 : 7, (u, v) => {
    const [y, r] = profile[Math.round(v * (profile.length - 1))]
    const a = TAU * u
    const lip = r * (0.073 * sin(3 * a + 3 * v) + 0.039 * cos(5 * a - 4 * v))
    const width = r + lip
    const crown = smooth(0.05, 0.78, v)
    tint.push(0.65 + 0.47 * crown + lip, 0.78 + 0.26 * crown, 0.68 + 0.43 * crown)
    return V(width * cos(a) + 0.19 * (1 - y * y) * y, y + lip * 0.69, -width * sin(a))
  })
  shape.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
  return shape
}

// A shallow receptive furrow runs between fleshy margins. Sweep a
// flattened, twisting cross section along each individual branch, with
// its two lips flaring and recurling at different rates.
function branch(start, end, angle, phase, receptive) {
  const outward = V(cos(angle), sin(angle), 0)
  const side = V(-outward.y, outward.x, 0)
  const neck = start
    .clone()
    .addScaledVector(outward, 0.24)
    .addScaledVector(side, 0.085 * sin(phase))
  neck.z += 0.16 + 0.074 * cos(phase)
  const shoulder = start
    .clone()
    .lerp(end, 0.71)
    .addScaledVector(side, 0.116 * sin(phase * 2))
  shoulder.z += 0.092 + 0.16 * sin(phase)
  const path = new T.CatmullRomCurve3([start, neck, shoulder, end])
  const radius = V(),
    orient = new T.Quaternion()
  const direction = V(),
    wide = V(),
    top = V(),
    center = V()
  const stalk = surface(24, 16, (u, v) => {
    if (!u) {
      path.getPointAt(v, center)
      path.getTangentAt(v, direction)
      wide
        .copy(side)
        .projectOnPlane(direction)
        .normalize()
        .applyAxisAngle(direction, 0.5 * sin(v * 4.6 + phase) * v)
      top.crossVectors(direction, wide)
    }
    const a = TAU * u
    const crown = smooth(0.18, 0.84, v)
    const taper = 1 - (0.49 + 0.16 * cos(phase)) * smooth(0.76, 1, v)
    const half = (0.085 - 0.026 * sin(Math.PI * v) + crown * (0.039 + 0.031 * sin(phase))) * taper
    const depth = (0.082 - 0.028 * v + 0.012 * cos(8 * v + phase)) * (0.49 + 0.51 * taper)
    const spread = cos(a)
    const furrow = (spread * spread - 0.36) * crown * 0.047 * taper
    const ridge = 0.008 * sin(a * 3 + phase + 0.92 * v)
    const point = center
      .clone()
      .addScaledVector(wide, (half + ridge) * spread)
      .addScaledVector(top, depth * sin(a) + furrow)
    if (v === 1 && !u && !receptive) {
      radius.set(half + 0.003, 0.083 + 0.018 * sin(phase), depth + 0.005)
      orient.setFromRotationMatrix(new T.Matrix4().makeBasis(wide, direction, top.clone().negate()))
    }
    return point
  })
  if (receptive) radius.copy(LOBE)
  return { stalk, radius, orient }
}

export function stigma(core, rng, second, silk, dew) {
  const material = secretion(silk, dew, false)
  const style = [V(0.12, 0, 0), V(0.06, -0.57, 3), V(-0.39, -0.14, 5.16), V(-0.64, 0.96, 6.76)]
  const lobes = [tube(style, (u) => 0.132 - 0.054 * u + 0.073 * smooth(0.89, 1, u), 28, 14)]
  const ends = instances(core, material, 12, new T.SphereGeometry(1, 36, 24))
  const fine = random(second ? 36 : 91)
  const active = second ? 492 : 0
  const shape = papillaShape(second)
  const hairs = instances(core, secretion(silk, dew, true), 12 * 117 + active, shape, false)
  const hydration = new T.InstancedBufferAttribute(new Float32Array(hairs.count * 2), 2)
  shape.setAttribute('hydration', hydration.setUsage(T.DynamicDrawUsage))
  hairs.name = 'Stigma papillae'
  hairs.layers.enable(MICRO_CASTERS)
  const tips = []
  const tint = new T.Color()
  const pose = new T.Quaternion(),
    twist = new T.Quaternion()
  function place(i, pos, r, h, depth, normal, angle, color) {
    pose.setFromUnitVectors(Y, normal).multiply(twist.setFromAxisAngle(Y, angle))
    instance(hairs, i, pos, r, h, depth, pose, color)
  }
  let k = 0
  function papilla(root, axis, receptive) {
    // Neighbouring cells share the direction and vigour of a patch of
    // growing tissue. Smaller variations remain individual to the cell.
    const a = 31 * root.x - 18 * root.y + 11 * root.z
    const b = 32 * root.z + 21 * root.y + sin(a)
    const patch = 0.63 * sin(a) * cos(b) + 0.37 * cos(a * 1.51 - b * 0.42)
    const sap = smooth(-0.82, 0.76, patch + 0.21 * sin(2 * a + b))
    const r = (0.0077 + fine() * 0.006) * (receptive ? 1 : 0.75) * (0.84 + 0.38 * sap)
    const h = (0.0076 + 0.0067 * fine()) * (receptive ? 1.21 : 0.8) * (1 + 0.37 * patch)
    const depth = r * (0.89 + 0.22 * sin(2 * a + b) + 0.07 * patch)
    const normal = axis
      .clone()
      .addScaledVector(V(cos(a), sin(b), sin(a + b)).projectOnPlane(axis), 0.41)
      .add(V(fine() - 0.5, fine() - 0.5, fine() - 0.5).multiplyScalar(0.31))
      .normalize()
    const pos = root.clone().addScaledVector(normal, h * 0.66)
    const angle = a + b + 0.44 * sin(2.17 * k)
    tint.setRGB(0.93 + 0.28 * fine() + 0.12 * patch, 0.78 + 0.25 * fine(), 0.48 + 0.39 * fine() - 0.11 * patch)
    hydration.setX(k, sap)
    place(k++, pos, r, h, depth, normal, angle, tint)
    if (receptive)
      tips.push({
        root,
        normal,
        r,
        h,
        depth,
        angle,
        sap,
        free: pos.addScaledVector(normal, h),
        cap: root.clone().addScaledVector(normal, 1.02 * h),
        bend: 0,
        wet: 0,
      })
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + (fine() - 0.5) * 0.32
    const start = style[3].clone().add(V(0, 0, -0.072 + 0.063 * sin(3 * a))),
      len = 0.57 + rng() * 0.67
    const end = i
      ? V(-0.64 + len * cos(a), 0.96 + len * sin(a) - 0.13 * cos(3 * a), 6.92 + 0.67 * rng())
      : STIGMA.clone().sub(STIGMA_OFFSET)
    const receptive = !i && second
    const phase = TAU * fine() + 0.53 * fine()
    const { stalk, radius, orient } = branch(start, end, a, phase, receptive)
    lobes.push(stalk)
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
      const drift = V(sin(6 * dir.z + 3 * y), cos(7 * dir.x - 4 * dir.z), sin(5 * y + 4 * dir.x))
      dir.addScaledVector(drift, 0.095).normalize()
      const root = dir.clone().multiply(radius).applyQuaternion(orient).add(end)
      papilla(root, dir.divide(radius).applyQuaternion(orient).normalize(), receptive)
    }
    const { position, normal } = stalk.attributes
    for (let j = 0; j < 48; j++) {
      // Follow the upper groove with a sparse, uneven transition from
      // the style to the dense papillae at its tip.
      const t = fine()
      const ix = (6 + Math.floor(17 * Math.sqrt((j + t) / 48))) * 17 + 1 + ((5 * j) % 7)
      const interp = (attr) =>
        V()
          .fromBufferAttribute(attr, ix)
          .lerp(V().fromBufferAttribute(attr, ix + 1), t)
      papilla(interp(position), interp(normal).normalize(), false)
    }
  }
  hairs.count = k
  combine(core, lobes, material).name = 'Stigmatic branches'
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
      if (g.place === 'stigma') {
        const elapsed = f.age + flowers[1].lag - g.deposited / FPS
        const wet = wetFraction(g, elapsed)
        contacts.push({ local: g.local, r: g.radius / f.scale, wet, patch: g.patch })
      }
      if (v && g.place === 'coat') {
        const local = onMoth(v, g.local)
          .sub(f.pos)
          .applyQuaternion(inverse)
          .divideScalar(f.scale * f.core)
        if (local.distanceToSquared(STIGMA) < 0.13) contacts.push({ local, r: g.radius / f.scale, wet: 0 })
      }
    }
    if (!contacts.length && !touched) return
    touched = !!contacts.length
    let changed = false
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
      const wet = b.contact?.wet ?? 0
      if (!bend) axis.copy(b.normal)
      const pressure = bend * (1 - 0.18 * b.sap)
      const h = b.h * (1 - 0.58 * pressure)
      delta.copy(b.root).addScaledVector(axis, h * 1.02)
      if (b.bend === bend && b.wet === wet && b.cap.equals(delta)) continue
      b.bend = bend
      b.wet = wet
      b.cap.copy(delta)
      changed = true
      const swell = 1 + 0.18 * pressure
      point.copy(b.root).addScaledVector(axis, h * 0.66)
      place(i, point, b.r * swell, h, b.depth * swell, axis, b.angle)
      hydration.setY(i, bend * (0.57 + 0.43 * wet))
    }
    if (changed) hydration.needsUpdate = hairs.instanceMatrix.needsUpdate = true
    film.spread(contacts, changed)
  }
  return { hairs, press, film: film?.film }
}
