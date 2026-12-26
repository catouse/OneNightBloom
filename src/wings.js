import * as T from 'three'
import { mesh, surface } from './geometry.js'
import { V, mix, smooth, wingPhase } from './anatomy.js'

const { sin, cos, PI } = Math

// Project a short section of each point's trajectory into texture space.
// A stationary wing or a paused observation uses a single unfiltered exposure.
const motion = /* glsl */ `
  vec4 here=projectionMatrix*modelViewMatrix*vec4(position,1.);
  vec4 past=projectionMatrix*modelViewMatrix*vec4(previous,1.);
  vClip=here.xyw;
  vShift=here.xy/here.w-past.xy/past.w;
`

const exposure = /* glsl */ `
  vec2 pixel=fwidth(vClip.xy/vClip.z);
  vec2 travel=clamp(vShift / max(pixel,vec2(.000001)),vec2(-26.),vec2(26.));
  vec2 dx=dFdx(vMapUv), dy=dFdy(vMapUv);
  vec2 path = dx*travel.x+dy*travel.y;
  path *= min(1.,.064/max(.0001,length(path)));
  float blur=smoothstep(.45,2.4,length(travel));
  vec4 sampleWing = texture2D(map,vMapUv);
  if (blur>0.){
    // Weight pigment by occupancy so the edges do not acquire a black fringe.
    vec4 sum=vec4(0.);
    for(int i=-3; i<=3; ++i){
      vec2 at=vMapUv+path*(float(i)/7.);
      vec4 ink=textureGrad(map,at,dx,dy);
      float weight = float(5-abs(i));
      sum+=vec4(ink.rgb,1.)*(ink.a*weight);
    }
    sampleWing=mix(sampleWing,vec4(sum.rgb/max(sum.a,.0001),sum.a/23.),blur);
  }
  diffuseColor*=sampleWing;
`

// The scale rows follow the wing's span. Stagger adjacent courses and
// expose the preceding scale under the scalloped tip of each shingle.
const relief = /* glsl */ `
  vec2 a=vec2(vMapUv.x,1.-vMapUv.y);
  float base = mix(.245,.625,step(.54,a.y));
  vec2 p=vec2(133.*a.x + 21.*(a.y-base)*(a.y-base),
              187.*(a.y-base)/(1.+a.x*.43) + 2.9*sin(3.8*a.x+5.*a.y));
  float footprint=max(fwidth(p.x),fwidth(p.y));
  float detail=(1.-smoothstep(.28,1.35,footprint))*(1.-blur*.92);
  float row=floor(p.y);
  float across=fract(p.y)-.5;
  float u=p.x+row*.5+.14*sin(row*17.29);
  float lip=.28-.93*across*across+.049*cos(across*18.85);
  float col=floor(u-lip);
  float t=fract(u-lip);
  vec3 h=fract(vec3(row,col,row)*vec3(.1031,.11369,.13787));
  h+=dot(h,h.yzx+19.19);
  float dye=fract((h.x+h.y)*h.z);
  float ridge=sin(across*37.7+1.9*dye)* (1.-smoothstep(.038,.21,footprint));
  float crest=smoothstep(.66,.99,t)*(1.-smoothstep(.26,.5,abs(across)));
  float groove=1.-smoothstep(.0,.16,t);
  float rim=smoothstep(.37,.5,abs(across));
  float height=detail*(.0042*crest-.0028*rim-.0021*groove+.00087*ridge);
  normal=perturbNormalArb(-vViewPosition,normal,vec2(dFdx(height),dFdy(height)),faceDirection);
  float shade=1.+detail*(.285*crest-.31*groove-.19*rim+.59*(dye-.5)+.085*ridge);
  diffuseColor.rgb*=shade;
  float luster=max(0.,dot(normalize(vViewPosition),normal));
  float glint=pow(1.-luster,2.)*detail*(.36+.64*dye);
  diffuseColor.rgb+=glint*vec3(.093,.139,.155);
  roughnessFactor=clamp(.72-detail*(.14*dye+.19*crest),.36,.86);
`

function wingMaterial(atlas) {
  const mat = new T.MeshStandardMaterial({
    map: atlas,
    bumpMap: atlas,
    bumpScale: 0.018,
    roughness: 0.72,
    side: T.DoubleSide,
    alphaTest: 0.45,
    transparent: true,
    forceSinglePass: true,
  })
  mat.onBeforeCompile = (shader) => {
    const varying = 'varying vec3 vClip; varying vec2 vShift;\n'
    shader.vertexShader =
      varying +
      'attribute vec3 previous;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + motion)
    shader.fragmentShader =
      varying +
      shader.fragmentShader
        .replace('#include <map_fragment>', exposure)
        .replace('#include <alphatest_fragment>', 'if(diffuseColor.a < mix(alphaTest,.12,blur)) discard;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + relief)
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        float edge = 1.-abs(dot(normal,normalize(vViewPosition)));
        outgoingLight = outgoingLight * vec3(1.2,1.16,1.07) + diffuseColor.rgb * (.32+edge*.38);
        #include <opaque_fragment>
      `
        )
  }
  return mat
}

const rows = 20,
  cols = 34
function membrane(sign, fore) {
  const uv = []
  const geometry = surface(rows, cols, (u, v) => {
    const tx = u * (fore ? 1 : 0.61)
    const split = 0.486 + smooth(0.24, 0.54, tx) * 0.049
    const ty = fore ? split * v : split + (1 - split) * v
    uv.push(tx, 1 - ty)
    const span = (tx - 0.011) * 5.99
    const x = (ty - (fore ? 0.285 : 0.561)) * 4.05 + (fore ? 0.78 : 1.03) * u
    const camber = 0.18 * sin(PI * v) * sin(u * PI) - 0.24 * u * u + 0.018 * sin(48 * v + 12 * u) * u
    return V(x, camber, span * sign)
  })
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  const { position } = geometry.attributes
  const previous = position.clone()
  geometry.setAttribute('previous', previous)
  for (const a of [position, previous, geometry.attributes.normal]) a.setUsage(T.DynamicDrawUsage)
  geometry.boundingSphere = new T.Sphere(V(1, 0, sign * 2.7), 4.2)
  return geometry
}

function stroke(phase, sign, fore, moth, wind, rotation) {
  const k = moth.support
  const beat = phase + (fore ? 0.08 : -0.12) + sign * 0.09
  const bank = moth.bank * sign * (1 - k)
  const angle = mix(0.89 + (0.525 + bank * 0.16) * sin(beat), 0.91 + 0.088 * sin(beat), k)
  const sweep = mix(0.34 + 0.12 * cos(phase), 0.39, k)
  rotation.set(
    -sign * (angle + (fore ? 0.024 : -0.027) + wind * 0.061 * sign),
    sign * (sweep - bank * 0.24),
    0.08 * cos(phase) * (1 - k),
    'YXZ'
  )
  // Compliance increases toward the wing tip and the thin trailing margin.
  const load = (fore ? 1 : 0.68) * (1 - 0.79 * k)
  return {
    bow: -0.44 * load * cos(beat - 0.32),
    twist: -0.38 * load * cos(beat - 0.57),
    ripple: 0.069 * load * sin(2 * beat - 0.7) + 0.031 * wind,
  }
}

export function wings(group, atlas) {
  const mat = wingMaterial(atlas)
  const frames = []
  for (const sign of [-1, 1]) {
    for (const fore of [false, true]) {
      const pivot = new T.Group()
      pivot.position.set(fore ? -0.27 : 0.066, 0.34, sign * 0.33)
      group.add(pivot)
      const wing = membrane(sign, fore)
      mesh(pivot, wing, mat)
      frames.push({ pivot, wing, sign, fore, rest: wing.attributes.position.array.slice() })
    }
  }
  const pastRotation = new T.Euler(),
    delta = new T.Quaternion(),
    inv = new T.Quaternion(),
    point = V()
  return (t, moth, env, rate) => {
    const phase = wingPhase(t)
    const earlier = wingPhase(t - Math.min(0.013, 0.0057 * rate))
    for (const { pivot, wing, sign, fore, rest } of frames) {
      const now = stroke(phase, sign, fore, moth, env.wind, pivot.rotation)
      const past = stroke(earlier, sign, fore, moth, env.wind, pastRotation)
      delta.setFromEuler(pastRotation).premultiply(inv.copy(pivot.quaternion).invert())
      const { position, previous } = wing.attributes
      for (let i = 0; i < position.count; i++) {
        const u = (i % (cols + 1)) / cols,
          v = Math.floor(i / (cols + 1)) / rows
        const bend = u * u,
          twist = (v - 0.29) * u,
          trail = v * v * u
        const x = rest[i * 3],
          y = rest[i * 3 + 1],
          z = rest[i * 3 + 2]
        position.setY(i, y + bend * now.bow + twist * now.twist + trail * now.ripple)
        if (rate) {
          point.set(x, y + bend * past.bow + twist * past.twist + trail * past.ripple, z).applyQuaternion(delta)
          previous.setXYZ(i, point.x, point.y, point.z)
        }
      }
      if (!rate) previous.copyArray(position.array)
      position.needsUpdate = previous.needsUpdate = true
      wing.computeVertexNormals()
    }
  }
}
