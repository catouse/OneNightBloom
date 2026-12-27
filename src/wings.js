import * as T from 'three'
import { mesh, surface } from './geometry.js'
import { V, mix, smooth, wingPhase, random, clamp } from './anatomy.js'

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
  vec4 margin=texture2D(wingBorder,vec2(vMapUv.x,.5));
  float remaining=dot(margin.rg,vec2(1.,1./255.))-(1.-vMapUv.y);
  float thin=margin.b*(1.-smoothstep(.0,.034+.043*margin.a,remaining));
  float edgeAA=max(.00055,fwidth(remaining));
  diffuseColor.a*=smoothstep(-edgeAA,edgeAA,remaining);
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
  // Local loss of scales reveals the translucent membrane between rows.
  float bare=thin*mix(.44,1.-smoothstep(.16,.72,dye),detail);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.22,.157,.087),.68*bare);
  diffuseColor.a*=1.-.44*bare;
  float luster=max(0.,dot(normalize(vViewPosition),normal));
  float glint=pow(1.-luster,2.)*detail*(.36+.64*dye);
  diffuseColor.rgb+=glint*vec3(.093,.139,.155);
  roughnessFactor=clamp(.72-detail*(.14*dye+.19*crest),.36,.86);
`

function wingMaterial(atlas, border) {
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
    shader.uniforms.wingBorder = { value: border }
    const varying = 'varying vec3 vClip; varying vec2 vShift;\n'
    shader.vertexShader =
      varying +
      'attribute vec3 previous;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + motion)
    shader.fragmentShader =
      'uniform sampler2D wingBorder;\n' +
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
const boundary = (tx) => 0.486 + smooth(0.24, 0.54, tx) * 0.049

// Read the real trailing edge in atlas space, then remove small groups
// of scales. The fringe, picking and shading share the worn contour.
function margin(mask, fore, sign) {
  const count = 1024
  const line = new Uint8Array(count * 4)
  const edge = new Float32Array(count).fill(1)
  const border = new T.DataTexture(line, count, 1)
  border.magFilter = border.minFilter = T.LinearFilter
  border.needsUpdate = true
  const roots = []
  if (!mask) {
    for (let i = 0; i < count; i++) line[4 * i] = 255
    return { border, edge, roots }
  }
  const { width, height, data } = mask
  const rng = random((fore ? 672 : 116) + sign * 37)
  const extent = fore ? 1 : 0.61
  const trailing = new Float32Array(width)
  for (let x = 0; x < width; x++) {
    const split = Math.floor(boundary((x + 0.5) / width) * height)
    for (let y = fore ? split - 1 : height - 1; y >= (fore ? 0 : split); y--) {
      const offset = 4 * (x + y * width) + 3
      if (data[offset] < 115) continue
      const next = data[offset + width * 4] ?? 0
      const boundaryOffset = next < 115 ? (data[offset] - 115) / (data[offset] - next) : 0.5
      trailing[x] = (y + 0.5 + boundaryOffset) / height
      break
    }
  }
  const tears = Array.from({ length: fore ? 11 : 7 }, () => ({
    x: (0.23 + 0.73 * rng()) * extent,
    width: 0.003 + 0.012 * rng(),
    depth: 0.004 + 0.017 * rng() ** 2,
  }))
  for (let i = 0; i < count; i++) {
    const tx = (i + 0.5) / count
    const at = tx * width - 0.5
    const j = Math.floor(at)
    let end = 1,
      wear = 0
    const mottling = rng()
    if (tx < extent && trailing[j] && trailing[j + 1]) {
      const natural = mix(trailing[j], trailing[j + 1], at - j)
      let missing = 0
      for (const tear of tears) {
        const distance = Math.abs(tx - tear.x) / tear.width
        missing = Math.max(missing, tear.depth * smooth(1, 0.27, distance))
        wear = Math.max(wear, smooth(2.4, 0.25, distance))
      }
      end = clamp(natural + 0.002 - missing * (0.66 + 0.55 * mottling))
      if (tx > 0.058 && rng() < 0.92 - 0.51 * wear && end > (fore ? 0 : boundary(tx)) + 0.004) {
        roots.push({
          tx,
          ty: end - 0.0036,
          size: (0.027 + 0.056 * rng()) * (1 - 0.64 * wear),
          drift: rng() - 0.36,
          tint: rng(),
        })
      }
    }
    edge[i] = end
    line[4 * i] = Math.floor(end * 255)
    line[4 * i + 1] = Math.round((end * 255 - line[4 * i]) * 255)
    line[4 * i + 2] = 255 * wear
    line[4 * i + 3] = 255 * mottling
  }
  return { border, edge, roots }
}

// Bind each tuft to a triangle. Only the camber changes during the beat,
// so the three base weights and the lateral offsets stay fixed.
function fringe(pivot, wing, roots, fore, sign, fine) {
  if (!roots.length) return
  const g = new T.BufferGeometry()
  const coords = [],
    colors = [],
    normals = []
  const membrane = wing.attributes.position
  for (const root of roots) {
    const { tx, ty, size, tint, drift } = root
    const split = boundary(tx)
    const x = (tx * cols) / (fore ? 1 : 0.61),
      y = rows * clamp(fore ? ty / split : (ty - split) / (1 - split))
    const i = Math.min(cols - 1, Math.floor(x)),
      j = Math.min(rows - 1, Math.floor(y))
    const left = i + j * (cols + 1),
      u = x - i,
      v = y - j
    const a = u + v <= 1 ? left : left + cols + 2
    const b = left + 1,
      c = left + cols + 1
    const wb = u + v <= 1 ? u : 1 - v,
      wc = u + v <= 1 ? v : 1 - u
    const p = V()
      .fromBufferAttribute(membrane, a)
      .multiplyScalar(1 - wb - wc)
      .addScaledVector(V().fromBufferAttribute(membrane, b), wb)
      .addScaledVector(V().fromBufferAttribute(membrane, c), wc)
    Object.assign(root, { a, b, c, wb, wc })
    const w = 0.0011 + 0.0018 * tint
    coords.push(
      p.x,
      p.y,
      p.z - w,
      p.x,
      p.y,
      p.z + w,
      p.x + size,
      p.y + drift * 0.014,
      p.z + sign * size * (0.34 + tx * 0.47 + drift)
    )
    const tone = new T.Color(0x6b4427).lerp(new T.Color(0xffe9b9), tint)
    for (const k of [0.57, 0.57, 1.38]) {
      colors.push(tone.r * k, tone.g * k, tone.b * k)
      normals.push(0.24, 0.93, sign * 0.12)
    }
  }
  const positions = new T.Float32BufferAttribute(coords, 3).setUsage(T.DynamicDrawUsage)
  g.setAttribute('position', positions)
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  g.boundingSphere = wing.boundingSphere
  const model = mesh(
    pivot,
    g,
    new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.84,
      transparent: true,
      forceSinglePass: true,
      side: T.DoubleSide,
    }),
    false
  )
  model.name = 'Wing fringe'
  fine.push(model)
  return (rate) => {
    model.material.opacity = mix(0.93, 0.45, smooth(0, 1, rate))
    let k = 0
    for (const { a, b, c, wb, wc, drift } of roots) {
      const h = membrane.getY(a) * (1 - wb - wc) + membrane.getY(b) * wb + membrane.getY(c) * wc
      positions.setY(k++, h)
      positions.setY(k++, h)
      positions.setY(k++, h + drift * 0.014)
    }
    positions.needsUpdate = true
  }
}

function membrane(sign, fore) {
  const uv = []
  const geometry = surface(rows, cols, (u, v) => {
    const tx = u * (fore ? 1 : 0.61)
    const split = boundary(tx)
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

export function wings(group, atlas, fine = [], shade) {
  const frames = []
  for (const sign of [-1, 1]) {
    for (const fore of [false, true]) {
      const pivot = new T.Group()
      pivot.position.set(fore ? -0.27 : 0.066, 0.34, sign * 0.33)
      group.add(pivot)
      const wing = membrane(sign, fore)
      const { edge, border, roots } = margin(atlas.userData.mask, fore, sign)
      mesh(pivot, wing, wingMaterial(atlas, border)).userData.trailing = edge
      const sweep = fringe(pivot, wing, roots, fore, sign, fine)
      frames.push({ pivot, wing, sign, fore, sweep, rest: wing.attributes.position.array.slice() })
    }
  }
  const pastRotation = new T.Euler(),
    delta = new T.Quaternion(),
    inv = new T.Quaternion(),
    point = V()
  return (t, moth, env, rate) => {
    const offset = env.idle?.stroke ?? 0
    const phase = wingPhase(t) + offset
    const earlier = wingPhase(t - Math.min(0.013, 0.0057 * rate)) + offset
    for (const [index, { pivot, wing, sign, fore, sweep, rest }] of frames.entries()) {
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
      if (shade) {
        // Project the real flexed spar, including its incidence to the
        // soft sky source. Average over the same shutter as the wing.
        const spar = (pointOnWing, column) => {
          const k = (fore ? 9 : 7) * (cols + 1) + column
          pointOnWing
            .fromBufferAttribute(position, k)
            .lerp(point.fromBufferAttribute(previous, k), 0.5)
            .applyQuaternion(pivot.quaternion)
            .add(pivot.position)
        }
        spar(shade.wingRoot.value[index], 5)
        spar(shade.wingTip.value[index], fore ? 29 : 26)
        point
          .fromBufferAttribute(wing.attributes.normal, 9 * (cols + 1) + 17)
          .applyQuaternion(pivot.quaternion)
        const facing = Math.abs(point.dot(shade.skyAxis.value))
        shade.wingWidth.value[index] = (fore ? 0.88 : 0.72) * (0.18 + 0.82 * facing)
      }
      sweep?.(rate)
    }
  }
}
