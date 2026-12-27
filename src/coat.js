import * as T from 'three'
import {
  ANTHER,
  ANTHER_OFFSET,
  STIGMA,
  STIGMA_OFFSET,
  V,
  FPS,
  GRAINS,
  inFlower,
  onMoth,
  smooth,
  random,
} from './anatomy.js'
import { instance, mesh, MICRO_CASTERS } from './geometry.js'
import { resistance } from './pollen.js'
import { residue } from './pollenkitt.js'

const organs = [ANTHER.clone().sub(ANTHER_OFFSET), STIGMA.clone().sub(STIGMA_OFFSET)]
// Put most of the arc length samples where a loaded hair curls round the
// exine. Each cross section is an ellipse with two independent terminal tips.
const lengths = [0, 0.137, 0.275, 0.49, 0.605, 0.672, 0.728, 0.78, 0.865, 0.94, 1]
export const shaftVertices = (lengths.length - 1) * 4 + 2
const weights = lengths.map((t) => t ** 1.43)
// A wet guard sweeps neighbouring fibrils into a narrower bundle. The
// last section is coated too, but the two true tips must still meet the wall.
const sheaths = lengths.map((t) => (t === 1 ? 0 : (1 - t ** 1.86) ** -0.63 - 1))

// Bind to real guard hairs on opposite sides of the pickup spot. Sorting
// by contact time makes the same follicles carry a grain after a seek.
function follicles(hairs) {
  const bound = Array(hairs.length).fill(null)
  const guards = hairs.flatMap((h, i) => (h.down ? [] : [i]))
  const scores = new Float32Array(4),
    best = new Int32Array(4)
  const delta = V()
  return (grains, approaching) => {
    bound.fill(null)
    const taken = grains.filter((g) => g.socket).sort((a, b) => a.picked - b.picked)
    taken.push(...approaching)
    for (const grain of taken) {
      scores.fill(Infinity)
      best.fill(-1)
      for (const i of guards) {
        if (bound[i]) continue
        const h = hairs[i]
        delta.subVectors(h.tip, grain.socket)
        const d = delta.lengthSq()
        if (d > 0.017) continue
        const quadrant = (delta.x > 0 ? 1 : 0) + (delta.z > 0 ? 2 : 0)
        const reach = h.root.distanceToSquared(grain.socket)
        const slack = h.root.distanceToSquared(h.tip)
        const score = d + 1.9 * Math.max(0, reach - slack)
        if (score >= scores[quadrant]) continue
        scores[quadrant] = score
        best[quadrant] = i
      }
      for (const i of best) if (i >= 0) bound[i] = grain
    }
    return bound
  }
}

// Light scattered through the distal part of a fibre depends on the
// obscured source and the viewing angle. Keep the roots dark and matte.
function silkLight(shader, sensor) {
  shader.uniforms.sensor = sensor
  const varyings = 'varying float vFine, vGrip; varying vec3 vSection;\n'
  shader.vertexShader =
    'uniform vec4 sensor; attribute vec3 fibre; attribute vec4 shaftAxis;\n' +
    varyings +
    shader.vertexShader.replace(
      '#include <project_vertex>',
      /* glsl */ `
      #include <project_vertex>
      vFine=fibre.x;
      vGrip=fibre.z;
      float z=max(.001,abs(mvPosition.z));
      float pixel=2.*z/max(1.,sensor.x*projectionMatrix[1][1]);
      // Integrate the four-sided section across the projected shaft,
      // not along the hair. Its wide and narrow axes twist independently
      // of the camera. Allow for the part of the pupil below half resolution.
      vec3 across=cross(normalMatrix*shaftAxis.xyz,mvPosition.xyz);
      across*=inversesqrt(max(1.e-10,dot(across,across)));
      float side=dot(normalize(transformedNormal),across);
      float other=shaftAxis.w>0. ? .62 : 1./.62;
      float halfWidth=fibre.y/pixel*max(abs(side),other*sqrt(max(0.,1.-side*side)));
      float coc=sensor.w*max(0.,abs(z-sensor.y)-sensor.z)/max(z,.35*sensor.y);
      float near=1.-smoothstep(2.,4.4,z);
      float filterWidth=near*(.8+min(1.65,.33*coc));
      float edge=fibre.y*side/pixel;
      float pad=filterWidth*edge/max(.001,halfWidth);
      gl_Position.xy+=pixel*pad*across.xy*vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
      vSection=vec3(edge+pad,halfWidth,filterWidth);
    `
    )
  const direct = T.ShaderChunk.lights_fragment_begin.replaceAll(
    'RE_Direct( directLight,',
    /* glsl */ `{
      float back=max(0., -dot(geometryViewDir,directLight.direction));
      float through=max(0., -dot(normal,directLight.direction));
      glow+=directLight.color*(.089*through+.23*back*back*back);
    }
    RE_Direct( directLight,`
  )
  shader.fragmentShader =
    varyings +
    shader.fragmentShader
      .replace(
        '#include <clipping_planes_fragment>',
        /* glsl */ `
        #include <clipping_planes_fragment>
        // Intersect the pixel footprint with [-radius, +radius]. A taper
        // narrower than a pixel loses energy continuously down to zero.
        float width=max(.001,vSection.z);
        float reach=min(2.*vSection.y,vSection.y+width-abs(vSection.x));
        float cover=mix(1.,clamp(reach/(2.*width),0.,1.),smoothstep(0.,.24,width));
        if(cover<.025) discard;
      `
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor=mix(roughnessFactor,.258,vGrip*vGrip);`
      )
      .replace('#include <lights_fragment_begin>', 'vec3 glow=vec3(0.);\n' + direct)
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
      float edge=1.-abs(dot(normal,normalize(vViewPosition)));
      outgoingLight*=1.-vec3(.16,.26,.4)*vGrip;
      outgoingLight+=glow*sqrt(diffuseColor.rgb)*vFine*(.4+.6*edge+.68*vGrip);
      outgoingLight+=vGrip*vec3(1.,.77,.41)*(.023+.046*edge+reflectedLight.directSpecular);
      diffuseColor.a*=cover;
      #include <opaque_fragment>
    `
      )
}

// Only the ventral patch needs flexible shafts. The root never moves on the
// thorax, and pressure bends the distal part more than the anchored base.
export function coat(parent, hairs, material, exchange) {
  const geometry = new T.BufferGeometry()
  const rest = new Float32Array(hairs.length * shaftVertices * 3)
  const normals = new Float32Array(rest.length)
  const colors = new Float32Array(rest.length)
  const fibre = new T.BufferAttribute(new Float32Array(rest.length), 3).setUsage(T.DynamicDrawUsage)
  const axes = new T.BufferAttribute(new Int8Array((rest.length / 3) * 4), 4, true).setUsage(T.DynamicDrawUsage)
  const indices = []
  const rng = random(517)
  const point = V(),
    tangent = V(),
    wide = V(),
    narrow = V()
  hairs.forEach(({ root, n, tip, width, col, down }, i) => {
    // A swept guard hair has its own twist and a slightly chipped or split
    // margin. The long tine always ends at the simulated point of contact.
    tangent.subVectors(tip, root).normalize()
    wide.copy(width).projectOnPlane(tangent).normalize()
    narrow.crossVectors(tangent, wide)
    const base = i * shaftVertices
    const split = rng() < 0.32 && !down
    const twist = (rng() - 0.5) * (down ? 2.3 : 1.4)
    // Short underfur seen end-on used to curl back on itself. Bound its
    // transverse excursion by the free length, including on the shortest tufts.
    const free = root.distanceTo(tip)
    const bow = (rng() - 0.5) * Math.min(down ? 0.013 : 0.016, free * 0.145)
    const lift = Math.min(0.002 + rng() * 0.009, free * 0.073)
    const worn = 0.67 + 0.47 * rng()
    const fork = base + shaftVertices - 2
    const end = fork + 1
    lengths.forEach((t, j) => {
      const k = base + 4 * j
      const fine = (down ? 0.37 : 0.12) + t * 0.83
      if (t === 1) {
        tip.toArray(rest, end * 3)
        point.copy(tip)
        if (split) {
          point.lerp(root, 0.004 + 0.019 * rng()).addScaledVector(narrow, (0.38 + 0.74 * rng()) * width.length())
          indices.push(k - 4, k - 2, fork, k - 2, k - 4, end)
        }
        point.toArray(rest, fork * 3)
        for (const dest of [fork, end]) {
          fibre.setXY(dest, fine, 0)
          axes.setXYZW(dest, tangent.x, tangent.y, tangent.z, 1)
          point
            .copy(tangent)
            .addScaledVector(n, 0.29)
            .normalize()
            .toArray(normals, 3 * dest)
          col
            .clone()
            .multiplyScalar(dest === fork ? worn : 1.13)
            .toArray(colors, 3 * dest)
        }
        return
      }
      wide.applyAxisAngle(tangent, j ? twist * (t - lengths[j - 1]) : 0)
      narrow.crossVectors(tangent, wide)
      const center = root
        .clone()
        .lerp(tip, t)
        .addScaledVector(n, lift * Math.sin(t * Math.PI))
        .addScaledVector(wide, bow * Math.sin(t * Math.PI) * (1.4 - t))
      const radius = width.length() * (0.73 + 0.34 * (worn - 0.8)) * (1 - t ** 1.86) ** 1.12
      for (let side = 0; side < 4; side++) {
        fibre.setXY(k + side, fine, radius * (side % 2 ? 0.62 : 1))
        axes.setXYZW(k + side, tangent.x, tangent.y, tangent.z, side % 2 ? -1 : 1)
        const axis = side % 2 ? narrow : wide
        const sign = side < 2 ? 1 : -1
        const offset = (k + side) * 3
        point
          .copy(center)
          .addScaledVector(axis, sign * radius * (side % 2 ? 0.62 : 1))
          .toArray(rest, offset)
        point.copy(axis).multiplyScalar(sign).toArray(normals, offset)
        const tint = 0.58 + 0.53 * t
        colors[offset] = tint * col.r
        colors[offset + 1] = tint * col.g
        colors[offset + 2] = tint * col.b
        const next = k + ((side + 1) % 4)
        if (j === lengths.length - 2) indices.push(k + side, next, split && side < 2 ? fork : end)
        else indices.push(k + side, next, k + side + 4, next, next + 4, k + side + 4)
      }
    })
  })
  const position = new T.BufferAttribute(rest.slice(), 3).setUsage(T.DynamicDrawUsage)
  geometry.setIndex(indices)
  geometry.setAttribute('position', position)
  const normal = new T.BufferAttribute(normals.slice(), 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('normal', normal)
  const tint = new T.BufferAttribute(colors.slice(), 3).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('color', tint)
  geometry.setAttribute('fibre', fibre)
  geometry.setAttribute('shaftAxis', axes)
  const restAxes = axes.array.slice()
  const widths = fibre.array.slice()
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += 0.16
  const shaft = material.clone()
  shaft.side = T.FrontSide
  shaft.roughness = 0.71
  shaft.emissive.set(0x2e2013)
  const sensor = exchange?.sensor ?? { value: new T.Vector4() }
  shaft.transparent = true
  shaft.onBeforeCompile = (shader) => silkLight(shader, sensor)
  exchange?.warm(shaft)
  const tuft = mesh(parent, geometry, shaft, false)
  tuft.name = 'Guard hairs'
  tuft.layers.enable(MICRO_CASTERS)
  const dust = residue(parent, GRAINS * 4)
  const grit = residue(parent, GRAINS * 4)
  grit.name = 'Carried powder'
  grit.layers.enable(MICRO_CASTERS)
  const delta = V(),
    bent = V(),
    local = V(),
    splay = V(),
    grip = V(),
    radial = V(),
    hook = V()
  const bind = follicles(hairs)
  const stained = new Uint8Array(hairs.length)
  const curled = new Uint8Array(hairs.length)
  const deflected = new Uint8Array(hairs.length)
  const patch = new T.Box3()
  const rotation = new T.Quaternion()
  const turn = new T.Quaternion()
  const curve = lengths.map(() => V())
  const baseLine = lengths.map(() => V())
  const last = lengths.length - 1
  // The same taper feeds the real contact shadow and the sensor footprint.
  function wet(h, load) {
    const base = h * shaftVertices
    if (fibre.getZ(base + shaftVertices - 1) === load) return
    for (let k = 4; k < shaftVertices; k++) {
      const j = k >> 2
      fibre.setY(base + k, widths[3 * (base + k) + 1] * (1 + load * sheaths[j]))
      fibre.setZ(base + k, load * smooth(0.37, 0.95, lengths[j]))
    }
    fibre.needsUpdate = true
  }
  const approach = new T.CubicBezierCurve3()
  // Carry the local cross section (including its split tip) through the
  // bend. Only the handful of load-bearing hairs need new surface normals.
  function wrap(h, center, radius, arc, load) {
    const { n, root, tip } = hairs[h]
    const base = h * shaftVertices
    // Join the shaft to a short spiral with matching position and tangent.
    // The spiral tightens until its final point lies on the grain itself.
    const join = 0.78,
      sweep = 0.83 + 0.073 * Math.sin(3.71 * h)
    const angle = arc - sweep
    approach.v0.copy(root)
    approach.v1.lerpVectors(root, tip, 0.34)
    hook.copy(radial).multiplyScalar(Math.sin(angle)).addScaledVector(n, -Math.cos(angle))
    approach.v3.copy(center).addScaledVector(hook, radius * 1.22)
    tangent.copy(radial).multiplyScalar(Math.cos(angle)).addScaledVector(n, Math.sin(angle))
    tangent.multiplyScalar(sweep * 1.22).addScaledVector(hook, -0.22)
    approach.v2.copy(approach.v3).addScaledVector(tangent, (-radius * join) / (3 * (1 - join)))
    for (let j = 0; j <= last; j++) {
      const i = 3 * (base + 4 * j)
      const restSite = baseLine[j]
      if (j === last) restSite.copy(tip)
      else restSite.fromArray(rest, i).lerp(point.fromArray(rest, i + 6), 0.5)
      const t = lengths[j]
      const site = curve[j].copy(restSite).addScaledVector(delta, weights[j])
      if (!j) continue
      if (j === last) {
        site.lerp(grip, load)
        continue
      }
      if (t <= join) approach.getPoint(t / join, hook)
      else {
        const u = (1 - t) / (1 - join)
        const a = arc - sweep * u
        const r = radius * (1 + 0.22 * u)
        hook
          .copy(center)
          .addScaledVector(radial, r * Math.sin(a))
          .addScaledVector(n, -r * Math.cos(a))
      }
      site.lerp(hook, load)
      hook.subVectors(site, center)
      const gap = hook.length()
      const r = radius * (1 + 0.92 * (1 - t))
      if (gap < r) site.addScaledVector(hook, load * (r / Math.max(1e-6, gap) - 1))
    }
    wet(h, load)
    for (let j = 1; j <= last; j++) {
      const to = Math.min(last, j + 1)
      tangent.subVectors(baseLine[to], baseLine[j - 1]).normalize()
      wide.subVectors(curve[to], curve[j - 1]).normalize()
      turn.setFromUnitVectors(tangent, wide)
      for (let s = 0; s < (j === last ? 2 : 4); s++) {
        const offset = 3 * (base + j * 4 + s)
        axes.setXYZ(offset / 3, wide.x, wide.y, wide.z)
        point
          .fromArray(rest, offset)
          .sub(baseLine[j])
          .multiplyScalar(1 + load * sheaths[j])
          .applyQuaternion(turn)
          .add(curve[j])
          .toArray(position.array, offset)
        point.fromArray(normals, offset).applyQuaternion(turn).toArray(normal.array, offset)
      }
    }
    curled[h] = 1
  }
  let deformed = false
  return (p, w) => {
    // Only this sample needs the actual points where the guard hairs turn
    // around each grain. Never feed the render pose back into the simulation.
    const grips = (p.grips = [])
    const m = p.moth,
      i = m.supportTarget ?? w.target,
      f = p.flowers[i]
    const inv = rotation.copy(m.q).invert()
    const organ = inFlower(f, organs[i]).sub(m.pos).applyQuaternion(inv)
    const touching = organ.y > -1.09 && m.support > 0.03
    const attached = [],
      approaching = []
    for (const g of w.pollen) {
      if (g.place === 'coat') attached.push(g)
      else if (touching && g.place === (i ? 'stigma' : 'anther')) {
        const local = inFlower(f, g.local).sub(m.pos).applyQuaternion(inv)
        attached.push({ local, radius: g.radius })
        if (!i && w.state === 'sip' && g.dose) {
          const load = smooth(0.62, 1, g.dose / resistance(g, false))
          if (load) approaching.push({ id: g.id, local, socket: local, radius: g.radius, load })
        }
      }
    }
    const loaded = w.pollen.some((g) => g.socket)
    if (!touching && !attached.length && !deformed && !loaded) return
    deformed = touching || attached.length > 0 || loaded
    const bindings = bind(w.pollen, approaching)
    // Most of the down lies outside the loaded patch. Only test those
    // tips close enough to meet a grain, including the lateral splay.
    patch.makeEmpty()
    for (const g of attached) {
      const reach = g.radius * 2.9 + 0.041
      patch.expandByPoint(point.copy(g.local).addScalar(reach))
      patch.expandByPoint(point.copy(g.local).addScalar(-reach))
    }
    dust.count = grit.count = 0
    const align = f.q.clone().invert().multiply(m.q)
    const scale = f.scale * f.core
    if (!i) align.premultiply(antherBasis)
    let changedNormals = false,
      changedPositions = false
    for (let h = 0; h < hairs.length; h++) {
      const { root, tip, n, guard } = hairs[h]
      bent.copy(tip)
      if (touching) {
        local.subVectors(tip, organ).applyQuaternion(align)
        const d = i
          ? Math.hypot(local.x / 0.228, local.y / 0.161, local.z / 0.151)
          : Math.hypot(local.x / 0.31, local.y / 0.174, local.z / 0.174)
        const pressure = (1 - smooth(0.63, 1.32, d / scale)) * m.support
        bent.addScaledVector(n, -0.058 * pressure)
        bent.x += 0.029 * pressure
      }
      // A captured grain parts the soft hairs even after leaving the flower.
      // The same geometry relaxes as the grain rolls away or changes host.
      let compression = 0
      splay.set(0, 0, 0)
      if (patch.containsPoint(bent))
        for (const g of attached) {
          delta.subVectors(bent, g.local)
          const r = g.radius,
            reach = r * 2.9 + 0.041,
            d2 = delta.lengthSq()
          if (d2 >= reach * reach) continue
          // Use the inward hemisphere as a stop. Adjacent fibres deflect
          // together, spreading the load over a wider patch than the grain.
          const height = delta.dot(n)
          const lateral = Math.max(0, d2 - height * height)
          const cap = Math.sqrt(Math.max(0, r * r - lateral))
          const force =
            smooth(reach * reach, 2.15 * r * r, lateral) * smooth(reach * reach, 0.47 * reach * reach, d2)
          compression = Math.max(compression, (height + cap) * force)
          if (lateral > 1e-8)
            splay.addScaledVector(delta.addScaledVector(n, -height), (0.46 * r * force) / Math.sqrt(lateral))
        }
      bent.addScaledVector(n, -compression).add(splay.clampLength(0, 0.025))
      // The shorter undercoat stops a compressed shaft from folding back
      // through its own root when the thorax presses into the flower.
      const rise = delta.subVectors(tip, root).dot(n)
      const crushed = delta.subVectors(tip, bent).dot(n)
      if (crushed > 0.66 * rise) bent.addScaledVector(n, crushed - 0.66 * rise)
      // A guard carries the grain. Finer hairs sharing its follicle trail
      // behind and open to either side of a deeply seated grain. They do
      // not create extra anchors or take over the guard's contact shadow.
      const down = guard !== undefined
      const grain = bindings[guard ?? h]
      const wetTip = !down && grain?.toShell && p.t - grain.deposited / FPS < 1.6
      let load = 0,
        arc = 0,
        reach = 0
      if (grain) {
        const place = grain.shed ?? grain.local
        const free = grain.deposited ?? grain.released
        const depth = grain.burial ?? 0
        const elapsed = grain.shed ? p.t - free / FPS : 0
        const release = 0.23 + 0.15 * depth + 0.035 * Math.sin(3.71 * (guard ?? h))
        const gather = grain.recovery ? smooth(0, 0.76, grain.recovery) : 0
        const share = down ? gather * smooth(0.09, 0.81, depth) * (0.74 + 0.22 * Math.sin(5.74 * h)) : 1
        load = share * (grain.load ?? (1 - smooth(0, release, elapsed)))
        if (share && elapsed > release && elapsed < release + 0.29) {
          // Elastic overshoot after the wet tips separate. Use the instant
          // of release, so jumping straight to a late frame gives the same bend.
          const u = (elapsed - release) / 0.29
          const recoil = share * 0.13 * Math.sin(Math.PI * 2 * u) * (1 - u) ** 2
          bent.addScaledVector(delta.subVectors(tip, grain.shed), recoil)
        }
        if (load > 0 || wetTip) {
          // The side of the socket is fixed even as the grain rolls. The
          // tines reach different heights on the flanks of the same grain.
          radial.subVectors(tip, grain.socket).projectOnPlane(n)
          if (radial.lengthSq() < 1e-10) radial.copy(hairs[h].width).projectOnPlane(n)
          radial.normalize()
          if (down) radial.applyAxisAngle(n, 0.54 * Math.sin(h * 2.18))
          arc = 1.48 + 0.28 * Math.sin(h * 2.39) + gather * (0.54 * depth - 0.27)
          reach = grain.radius * (down ? 1.31 : 1)
          grip
            .copy(place)
            .addScaledVector(radial, Math.sin(arc) * reach)
            .addScaledVector(n, -Math.cos(arc) * reach)
        }
      }
      // A fine ochre trace on a brushed scale belongs to that scale. It is
      // never a second grain and disappears on a rewind before contact.
      const stain = Number(!!grain?.shed && (!down || grain.burial > 0.61))
      if (stained[h] !== stain) {
        stained[h] = stain
        for (let j = 12; j < shaftVertices; j++) {
          const k = shaftVertices * h + j,
            amount =
              stain *
              (down ? 0.39 : 1) *
              (0.82 + 0.18 * Math.cos(h * 2.1 + j)) *
              (j === shaftVertices - 1 ? 0.86 : lengths[j >> 2] > 0.84 ? 0.64 : 0.18)
          tint.setXYZ(
            k,
            colors[3 * k] + amount * 0.8,
            colors[3 * k + 1] * (1 - 0.42 * amount),
            colors[3 * k + 2] * (1 - 0.84 * amount)
          )
        }
        tint.needsUpdate = true
      }
      delta.subVectors(bent, tip)
      const moved = load > 0 || delta.lengthSq() > 0
      if (!down && (load || grain?.shed)) {
        const bundle = (grips[grain.id - 1] ??= { stem: V(), sites: [], pressure: [], load: 0 })
        bundle.load = Math.max(bundle.load, load)
        // Keep the unloaded socket direction for the slower camera return.
        bundle.stem.add(point.subVectors(grain.shed ?? grain.local, root).normalize())
        if (wetTip) {
          const marks = (bundle.marks ??= [])
          marks.push({
            pole: grip.clone().sub(grain.shed).applyQuaternion(grain.toShell).normalize(),
            tip: onMoth(m, point.lerpVectors(bent, grip, load)),
          })
        }
      }
      if (load) {
        wrap(h, grain.shed ?? grain.local, reach, arc, load)
        if (!down) {
          grips[grain.id - 1].sites.push(onMoth(m, curve[last]))
          grips[grain.id - 1].pressure.push(load)
        }
        changedNormals = true
      } else if (moved || deflected[h]) {
        const offset = h * shaftVertices * 3
        if (curled[h]) {
          wet(h, 0)
          normal.array.set(normals.subarray(offset, offset + shaftVertices * 3), offset)
          const first = h * shaftVertices * 4
          axes.array.set(restAxes.subarray(first, first + shaftVertices * 4), first)
          curled[h] = 0
          changedNormals = true
        }
        for (let j = 4; j < shaftVertices; j++) {
          const k = offset + j * 3,
            amount = weights[j >> 2]
          position.array[k] = rest[k] + delta.x * amount
          position.array[k + 1] = rest[k + 1] + delta.y * amount
          position.array[k + 2] = rest[k + 2] + delta.z * amount
        }
      }
      if (moved || deflected[h]) changedPositions = true
      deflected[h] = Number(moved)
      if (!down && grain?.picked != null && load > 0) {
        // As the pocket clears, a few fragments lodge against the moving
        // shaft. Its actual penultimate ring supports them during flight.
        const pickup = smooth(0, 0.22, p.t - grain.picked / FPS)
        const r =
          grain.radius * (0.092 + 0.082 * grain.patch) * pickup * load * (0.79 + 0.41 * Math.cos(h * 7.1))
        if (r > 0.0001) {
          const index = shaftVertices * h + 4 * (last - 1 - (h % 2)) + ((h + 1) % 4)
          point.fromBufferAttribute(position, index)
          narrow.fromBufferAttribute(normal, index)
          instance(grit, grit.count++, point, r, r * 0.87, r, narrow)
        }
      }
      if (stain && !down) {
        // Attach flakes to a vertex of the recovering shaft, not the
        // empty socket in which the grain used to sit.
        const index = shaftVertices * h + 4 * (last - 1 - (h % 3)) + (h % 4)
        point.fromBufferAttribute(position, index)
        narrow.fromBufferAttribute(normal, index)
        const r = grain.radius * (0.09 + 0.035 * Math.cos(h))
        instance(dust, dust.count++, point, r, r, r, narrow)
      }
    }
    for (const motes of [dust, grit]) {
      motes.instanceMatrix.needsUpdate = true
      motes.boundingSphere = null
    }
    if (changedPositions) position.needsUpdate = true
    if (changedNormals) axes.needsUpdate = normal.needsUpdate = true
  }
}

const antherBasis = new T.Quaternion().setFromUnitVectors(V(1, -0.04, -0.22).normalize(), V(1, 0, 0))
