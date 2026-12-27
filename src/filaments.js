import * as T from 'three'
import {
  ANTHER,
  ANTHER_OFFSET,
  GRAINS,
  lip,
  STIGMA,
  COAT,
  V,
  TAU,
  mix,
  smooth,
  random,
  flowers,
  landing,
  poseRotation,
  onMoth,
} from './anatomy.js'
import { tube, combine, instance, instances } from './geometry.js'
import { antherContacts, chambers, loosePowder, pollenBed, sac } from './anthers.js'
import { powderLayer } from './powder.js'

const { cos, sin } = Math
const color = (v) => new T.Color(v)
const gold = new T.MeshStandardMaterial({ color: 0xffbd40, roughness: 0.68, emissive: 0x442507 })

// Light crosses the sides of a translucent filament, grazing its fibres.
// Sample the light after shadowing so a petal can still shade the whole stem.
const filamentLight = T.ShaderChunk.lights_fragment_begin.replaceAll(
  'RE_Direct( directLight,',
  'scatter += directLight.color * max(0., .26-.72*dot(normal,directLight.direction)); RE_Direct( directLight,'
)

function threads(ivory) {
  const material = ivory.clone()
  material.vertexColors = true
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec2 strandUV;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n strandUV=uv;')
    shader.fragmentShader =
      'varying vec2 strandUV;\n' +
      shader.fragmentShader
        .replace('#include <lights_fragment_begin>', 'vec3 scatter=vec3(0.);\n' + filamentLight)
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        float a = strandUV.y*6.283185 + .13*sin(strandUV.x*16.);
        float rib = (.13*sin(a*7.)+.065*cos(a*13.))*(1.-smoothstep(.01,.069,fwidth(strandUV.y)));
        float through = 1.-abs(dot(normal, normalize(vViewPosition)));
        outgoingLight += scatter * diffuseColor.rgb * (.052+.133*through);
        // The tightly packed, ochre bases share a narrow pool of skylight.
        outgoingLight *= (1.+rib)*mix(vec3(.32,.23,.15),vec3(1.),smoothstep(.012,.56,strandUV.x));
        #include <opaque_fragment>
      `
        )
  }
  return material
}

// Inner faces in cylindrical coordinates. A strand can slide along its own
// side of the throat even when a blade opposite it is still folded shut.
// Minimise a smooth distance in height and azimuth around each sample.
export function throat(petals, cols, xyz) {
  const sectors = 16,
    levels = 32
  const limits = new Float32Array(sectors * levels)
  const samples = []
  for (const blade of petals) {
    if (blade.j < 2) continue
    for (const { k } of blade.skin) for (let x = 0; x <= cols; x += 2) samples.push(3 * (k + x))
  }
  function measure(scale) {
    limits.fill(7)
    for (let j = 0; j < samples.length; j++) {
      const k = samples[j]
      const z = (xyz[k + 2] * 4) / scale
      if (z < -2 || z > levels + 2) continue
      const x = xyz[k],
        y = xyz[k + 1]
      const r = Math.sqrt(x * x + y * y) / scale
      if (r > 6) continue
      const a = (Math.atan2(y, x) / TAU + 1) * sectors
      for (let i = (a | 0) - 1; i <= (a | 0) + 2; i++) {
        const base = (i % sectors) * levels
        const radial = r * (1 + 0.054 * (i - a) ** 2)
        for (let l = Math.max(0, (z | 0) - 3); l <= Math.min(levels - 1, (z | 0) + 4); l++) {
          const d = radial + 0.064 * (l - z) ** 2
          if (d < limits[base + l]) limits[base + l] = d
        }
      }
    }
  }
  function radius(p) {
    const a = (Math.atan2(p.y, p.x) / TAU + 1) * sectors
    const z = Math.min(levels - 1.001, Math.max(0, p.z * 4))
    const i = ((a | 0) % sectors) * levels + (z | 0),
      j = (i + levels) % limits.length
    const v = z - (z | 0)
    return mix(mix(limits[i], limits[i + 1], v), mix(limits[j], limits[j + 1], v), a - (a | 0))
  }
  return { measure, radius }
}

// A compliant band ahead of the wall distributes a hard contact over
// several cross sections. The free end spends some of its length sliding up.
function contact(d) {
  return d < -0.18 ? 0 : d > 0.18 ? d : (d + 0.18) ** 2 / 0.72
}

function yieldToWall(p, wall, clearance, glide) {
  const r = Math.sqrt(p.x * p.x + p.y * p.y)
  if (r < 0.001) return 0
  let hit = contact(r + clearance - wall.radius(p))
  if (hit && glide) {
    p.z += glide * hit
    hit = contact(r + clearance - wall.radius(p))
  }
  if (hit) {
    const take = Math.min(0.9, hit / r)
    p.x *= 1 - take
    p.y *= 1 - take
  }
  return hit
}

// Find six reachable, distinct anthers in the fully open, unloaded flower.
// This rest frame doesn't depend on which frame the viewer renders first.
function footholds(strands, index, rotation, up) {
  const { scale } = flowers[index]
  const pose = rotation.multiply(poseRotation(landing[index], 0.12, -0.08))
  const holds = []
  for (const side of [-1, 1])
    for (let j = 0; j < 3; j++) {
      const foot = V(-1.23 + 1.16 * j, -1.43 + 0.09 * j, 0.87 * side)
        .sub(COAT)
        .applyQuaternion(pose)
        .divideScalar(scale)
        .add(index ? STIGMA : ANTHER)
      let chosen,
        distance = Infinity
      for (let i = 1; i < strands.length; i++) {
        const s = strands[i]
        if (s.hold) continue
        const d = s.rest.distanceToSquared(foot)
        if (d < distance) {
          chosen = s
          distance = d
        }
      }
      const a = chosen.axis.dot(up)
      const radius = 1 / Math.sqrt((1 - a * a) / chosen.r ** 2 + (a * a) / chosen.h ** 2)
      const offset = up.clone().multiplyScalar(0.92 * radius)
      chosen.hold = {
        index: holds.length,
        offset,
        point: chosen.rest.clone().add(offset),
        bend: up
          .clone()
          .multiplyScalar(-(0.151 + 0.028 * j) / scale)
          .add(V(0.034 * side, 0, -0.022)),
      }
      holds.push(chosen.hold.point)
    }
  return holds
}

export function filamentBed(core, rng, second, pollen, ivory) {
  const contacts = Array.from({ length: GRAINS }, () => new T.Vector4())
  const countNear = { value: 0 }
  const yellow = new T.MeshStandardMaterial({
    color: 0xfff4b4,
    map: pollen,
    bumpMap: pollen,
    bumpScale: 0.018,
    emissiveMap: pollen,
    emissive: 0xffac32,
    emissiveIntensity: 0.078,
    roughness: 0.55,
  })
  yellow.onBeforeCompile = (shader) => {
    shader.uniforms.grainSites = { value: contacts }
    shader.uniforms.siteCount = countNear
    shader.uniforms.imprints = { value: powder?.marks ?? contacts }
    shader.uniforms.brushing = { value: powder?.spans ?? new Float32Array(GRAINS * 3) }
    shader.uniforms.lifted = powder?.lifted ?? { value: 0 }
    shader.uniforms.ridgeAxis = { value: lip.axis }
    shader.vertexShader =
      'varying vec4 vAnther; varying float vCleft;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
      vAnther=vec4((instanceMatrix*vec4(position,1.)).xyz,float(gl_InstanceID));
      vCleft=1.-smoothstep(.0,.34,abs(position.x)/max(.001,length(position.xz)));`
      )
    shader.fragmentShader =
      `uniform vec4 grainSites[${GRAINS}], imprints[${GRAINS}]; uniform vec3 brushing[${GRAINS}],ridgeAxis; uniform int siteCount, lifted; varying vec4 vAnther; varying float vCleft;\n` +
      shader.fragmentShader
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
      vec3 unbroken = normal;
      #include <normal_fragment_maps>
      float bare=0.;
      if (vAnther.w<.5 && lifted>0){
        // A departing grain exposes smoother amber tissue. The streak
        // follows the brush and ends in a ragged crescent of loose dust.
        float worn=0., rim=0.;
        float fleck=texture2D(map,vMapUv*vec2(1.53,1.17)).g;
        for(int i=0;i<lifted;i++){
          vec4 hollow=imprints[i];
          vec3 d=(vAnther.xyz-hollow.xyz)/hollow.w;
          vec3 span=brushing[i];
          d-=ridgeAxis*clamp(dot(d,ridgeAxis),-span.x,span.y);
          float edge=dot(d,d)+.42*(fleck-.5);
          worn=max(worn,span.z*(1.-smoothstep(.19,1.14,edge)));
          rim=max(rim,span.z*(1.-smoothstep(.0,.72,abs(edge-1.21))));
        }
        bare=worn*(1.-.43*fleck);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.36,.123,.032),bare);
        normal=normalize(mix(normal,unbroken,.72*bare));
        totalEmissiveRadiance*=1.-.94*bare;
        roughnessFactor-=bare*.119;
        diffuseColor.rgb+=vec3(.38,.21,.044)*rim*fleck;
      }
    `
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `
      // The pigment correction is for dry powder. Keep the wet glint
      // neutral and preserve the amber colour of the tissue beneath it.
      outgoingLight-=reflectedLight.directSpecular*bare*vec3(.42,.66,.71);
      outgoingLight *= vec3(1.26,1.78,1.84);
      outgoingLight *= 1.-vCleft*vec3(.62,.75,.88);
      // Local loss of diffuse sky below each grain, including the side
      // facing the camera when its cast shadow falls behind the lip.
      if(vAnther.w<.5 && siteCount>0){
        float blocked=0.;
        for(int i=0;i<siteCount;i++){
          vec4 site=grainSites[i];
          vec3 d=vAnther.xyz-site.xyz;
          float r2=dot(d,d)/(site.w*site.w);
          blocked+=1.-smoothstep(.63,4.,r2);
        }
        outgoingLight*=1.-vec3(.64,.71,.73)*min(1.,blocked);
      }
      #include <opaque_fragment>
    `
      )
  }
  const count = second ? 106 : 145
  const segments = second ? 12 : 17
  const girths = new Float32Array(count * (segments + 1))
  const strands = [],
    filaments = [],
    tips = []
  // A taller cluster along the lip provides reachable support for the middle and hind legs.
  const ledge = second
    ? [V(1.44, 0.41, 5.8), V(-0.71, -0.14, 5.83)]
    : [V(1.41, -1.39, 5.55), V(2.14, -1.66, 6.28), V(2.98, -1.86, 5.83), V(3.24, -1.06, 5.58)]
  const anthers = instances(core, yellow, count, pollenBed())
  anthers.name = 'Pollen sacs'
  const dustCount = second ? 10 : 17
  const dust = instances(
    core,
    gold,
    (second ? count : count - 1) * dustCount,
    new T.IcosahedronGeometry(1, 1),
    false
  )
  const dustSites = new Float32Array(3 * dust.count)
  const sacPose = new T.Matrix4()
  const pollenStart = second ? 0 : 1
  const { yaw, tilt } = flowers[Number(second)]
  const rotation = new T.Quaternion().setFromEuler(new T.Euler(-tilt, yaw, 0, 'YXZ')).invert()
  const up = V(0, 1, 0).applyQuaternion(rotation)
  for (let i = 0; i < count; i++) {
    const angle = (i * 2.399963 + rng() * 0.13) % TAU
    // Filaments from the same pocket lean towards each other. Independent
    // curvature and height within the bundle leave some strands crossing.
    const branch = random(angle * 1e8)
    const a = angle + 0.104 * sin(8 * angle) + 0.057 * sin(3 * angle) + 0.16 * (branch() - 0.5)
    const lean = 0.41 * sin(a * 5) + 0.78 * (branch() - 0.5)
    const sag = 0.47 + 0.73 * branch()
    const r = 0.67 + 2.57 * Math.sqrt((i + rng()) / count)
    const h = 5.55 + (rng() - 0.5) * 1.72 - r * 0.39 + 0.36 * cos(5 * a)
    const tilt = 0.16 + 0.64 * rng() + sag * 0.24
    const tip = i ? V(r * cos(a), r * sin(a) - tilt, h + 0.38 * sin(a)) : ANTHER.clone().sub(ANTHER_OFFSET)
    if (ledge[i - 1]) tip.copy(ledge[i - 1])
    const pocket = angle + 0.09 * sin(8 * angle + 0.57) + 0.021 * cos(3 * angle)
    const seat = 0.35 + 0.135 * (i / count) + 0.034 * sin(7 * a)
    const root = V(seat * cos(pocket), seat * sin(pocket), 0.13 + 0.064 * cos(8 * angle))
    const mid = root
      .clone()
      .lerp(tip, 0.12)
      .add(V(-0.34 * lean * sin(a), -0.125 * sag + 0.34 * lean * cos(a), 1.28 + 0.21 * sin(4 * a)))
    const shoulder = root
      .clone()
      .lerp(tip, 0.58)
      .add(V(0.14 * cos(a) - lean * 0.61 * sin(a), -sag * 0.43 + lean * 0.61 * cos(a), 0.83 + 0.39 * branch()))
    const girth = 0.018 + 0.018 * rng()
    const curve = new T.CubicBezierCurve3(root, mid, shoulder, tip)
    const strand = tube(
      curve.getPoints(7),
      (u) => {
        const r =
          girth *
          (1.38 - 0.82 * u + 0.24 * smooth(0.84, 1, u) + 0.086 * sin(u * 10 + a * 6) + 0.038 * cos(23 * u + lean))
        girths[i * (segments + 1) + Math.round(u * segments)] = r
        return r
      },
      segments,
      5
    )
    const tintAt = new T.BufferAttribute(new Float32Array(strand.attributes.position.array.length), 3)
    const pale = 0.88 + 0.16 * cos(6.5 * a)
    for (let k = 0; k < tintAt.count; k++) {
      const u = strand.attributes.uv.getX(k),
        v = strand.attributes.uv.getY(k)
      const wet = smooth(0.16, 0.92, u)
      const fibre = pale * (0.93 + 0.087 * sin(a + TAU * v + 0.61 * sin(u * 12)))
      tintAt.setXYZ(k, fibre * (0.59 + 0.52 * wet), fibre * (0.72 + 0.39 * wet), fibre * (0.63 + 0.53 * wet))
    }
    strand.setAttribute('color', tintAt)
    filaments.push(strand)
    strands.push({
      rest: tip.clone(),
      folded: i ? V(-tip.x * 0.64, -(tip.y + 0.31) * 0.61, 0.29 - 0.57 * branch()) : V(),
      bow: V(-0.43 * lean, 0.22 + 0.27 * sag, -0.37 * branch()),
      delay: 4.2 * sin(a * 4) + 4 * (branch() - 0.5),
      tangent: strand.tangents,
      spine: strand.parameters.path.getSpacedPoints(segments),
      glide: 0.46 + 0.29 * sag,
      lastTip: V(),
      lastTilt: new T.Quaternion(),
      closed: -1,
    })
    const direction = i ? V(-sin(a + lean), cos(a + lean), (rng() - 0.5) * 1.9).normalize() : lip.axis
    // Orient one chamber towards the landing surface. The donor's seam
    // brackets the whole arc used by pollenPatch.
    const exposed = (i ? up.clone() : V(0, 1, 0))
      .projectOnPlane(direction)
      .normalize()
      .applyAxisAngle(direction, i ? 1.14 * sin(angle * 41) : 0.65)
    const q = new T.Quaternion().setFromRotationMatrix(
      new T.Matrix4().makeBasis(exposed, direction, V().crossVectors(exposed, direction))
    )
    const length = i ? 0.13 + 0.135 * rng() : lip.length
    const radius = i ? 0.061 + 0.038 * rng() : lip.radius
    Object.assign(strands[i], { axis: direction, q, r: radius, h: length, load: 0 })
    const tint = color(0xffbd79).lerp(color(0xffffee), rng())
    instance(anthers, i, tip, radius, length, radius, q, tint)
    tips.push(tip)
    anthers.getMatrixAt(i, sacPose)
    for (let j = 0; j < dustCount; j++) {
      const y = 2 * rng() - 1,
        a = TAU * rng()
      const w = 0.98 * Math.sqrt(1 - y * y)
      const size = 0.009 + 0.012 * rng()
      // The donor has its own much finer, contact-dependent layer.
      if (i < pollenStart) continue
      const k = (i - pollenStart) * dustCount + j
      const site = sac(cos(a) * w, y, sin(a) * w)
      site.toArray(dustSites, 3 * k)
      instance(dust, k, site.applyMatrix4(sacPose), size)
    }
  }
  const holds = footholds(strands, Number(second), rotation, up)
  const separate = antherContacts(strands, tips, anthers)
  const powderMarks = !second && loosePowder(core, anthers)
  const powder = second ? null : powderLayer(core, anthers)
  const open = chambers(core, anthers, strands, second)
  const stem = combine(core, filaments, threads(ivory))
  stem.name = 'Filaments'
  const geometry = stem.geometry
  const { position, normal } = geometry.attributes
  const normals = normal.array.slice()
  geometry.boundingSphere = new T.Sphere(V(0, 0, 3), 6)
  const shift = V(),
    offset = V(),
    tangent = V(),
    n = V()
  const spine = Array.from({ length: segments + 1 }, () => V())
  const turn = new T.Quaternion()
  const weights = Array.from({ length: segments + 1 }, (_, j) => {
    const u = j / segments
    return {
      bend: 0.5 * u * u * (3 - u),
      arc: sin(Math.PI * u),
      gap: 0.076 + 0.062 * smooth(0.7, 1, u),
    }
  })
  for (const attr of [position, normal, anthers.instanceMatrix, dust.instanceMatrix])
    attr.setUsage(T.DynamicDrawUsage)

  // Walk the deformed spine before rotating the cross sections. Neither
  // the bend nor the anther's orientation depends on the previous frame.
  function unfurl(f, wall, changed) {
    countNear.value = 0
    if (powder) {
      powderMarks(f.pollen)
      powder.update(f)
    }
    if (!second && f.core > 0.94) {
      const inverse = f.visitor && f.q.clone().invert()
      for (const g of f.pollen) {
        let local = g.local
        if (g.place === 'coat' && f.visitor) {
          local = onMoth(f.visitor, g.local)
            .sub(f.pos)
            .applyQuaternion(inverse)
            .divideScalar(f.core * f.scale)
          if (local.distanceToSquared(ANTHER) > 0.33) continue
        } else if (g.place !== 'anther') continue
        contacts[countNear.value++].set(local.x, local.y, local.z, g.radius)
      }
    }
    let moved = false
    for (let i = 0; i < strands.length; i++) {
      const s = strands[i]
      const closed = 1 - smooth(24 + s.delay, 55 + s.delay, f.age)
      const load = s.hold ? f.canopy.feet[s.hold.index].load : 0
      s.steady = s.closed === closed && load === s.load
      if (!changed && s.steady) continue
      s.load = load
      s.closed = closed
      shift.copy(s.folded).multiplyScalar(closed)
      if (s.hold) shift.addScaledVector(s.hold.bend, load)
      const tip = offset.copy(s.rest).add(shift)
      const pressure = i ? yieldToWall(tip, wall, 0.1 + s.h, s.glide) : 0
      moved ||= !s.steady || !tip.equals(s.free) || pressure !== s.pressure
      s.pressure = pressure
      s.free.copy(tip)
    }
    if (moved) {
      for (const s of strands) {
        s.tilt.identity()
        if (s.pressure) {
          tangent.set(-s.free.y, s.free.x, 0).normalize()
          s.tilt.setFromAxisAngle(tangent, (-0.72 * s.pressure) / (0.4 + s.pressure))
        }
        if (s.hold) s.tilt.premultiply(turn.setFromAxisAngle(s.tangent[segments], 0.29 * s.load))
      }
      separate(wall)
    }
    if (!moved && !changed) return open(f.age, false)
    let bent = false
    for (let i = 0; i < strands.length; i++) {
      const s = strands[i]
      const { tip, closed, tilt: tiltSac } = s
      shift.subVectors(tip, s.rest)
      let touching = false
      for (let j = 0; j < segments; j++) {
        const w = weights[j]
        const p = spine[j]
          .copy(s.spine[j])
          .addScaledVector(shift, w.bend)
          .addScaledVector(s.bow, w.arc * closed)
        if (j && yieldToWall(p, wall, w.gap, 0)) touching = true
      }
      // Petals still flutter after a filament has cleared the throat.
      // Update its mesh once on release, then leave the free strand alone.
      if (s.steady && !touching && !s.touching && s.lastTip.equals(tip) && s.lastTilt.equals(tiltSac)) continue
      s.touching = touching
      s.lastTip.copy(tip)
      s.lastTilt.copy(tiltSac)
      bent = true
      if (s.hold) {
        s.hold.point.copy(s.hold.offset).applyQuaternion(tiltSac).add(tip)
      }
      instance(anthers, i, tip, s.r, s.h, s.r, turn.multiplyQuaternions(tiltSac, s.q))
      if (i >= pollenStart) {
        const start = (i - pollenStart) * dustCount
        anthers.getMatrixAt(i, sacPose)
        for (let j = start; j < start + dustCount; j++)
          offset.fromArray(dustSites, j * 3).applyMatrix4(sacPose).toArray(dust.instanceMatrix.array, j * 16 + 12)
      }
      spine[segments].copy(tip)
      for (let j = 0; j <= segments; j++) {
        tangent.subVectors(spine[Math.min(segments, j + 1)], spine[Math.max(0, j - 1)]).normalize()
        turn.setFromUnitVectors(s.tangent[j], tangent)
        const row = (i * (segments + 1) + j) * 6
        for (let k = row; k < row + 6; k++) {
          const ix = k * 3
          n.fromArray(normals, ix).applyQuaternion(turn).toArray(normal.array, ix)
          n.multiplyScalar(girths[row / 6])
            .add(spine[j])
            .toArray(position.array, ix)
        }
      }
    }
    if (bent) position.needsUpdate = normal.needsUpdate = true
    if (moved) {
      anthers.instanceMatrix.needsUpdate = dust.instanceMatrix.needsUpdate = true
      anthers.boundingSphere = dust.boundingSphere = geometry.boundingSphere
    }
    open(f.age, moved)
  }
  return { tips, holds, dust, unfurl, powder: powder?.bed }
}
