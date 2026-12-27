import * as T from 'three'
import { FPS, clamp, mix, random, smooth } from './anatomy.js'
import { TRACK } from './dew.js'

// Sample a short-lived film along the travelled portion of the midrib. Its
// clock is the simulation's, so scrubbing, pausing and slow motion agree.
export function wetTrack(blade) {
  const data = new Uint8Array(TRACK)
  const map = new T.DataTexture(data, TRACK, 1, T.RedFormat)
  map.minFilter = map.magFilter = T.LinearFilter
  map.needsUpdate = true
  const active = { value: -1 }
  function update(track, time) {
    let wet = false
    for (let k = 0; k < TRACK; k++) {
      const age = time - track[k] / FPS
      data[k] = track[k] < 0 || age < 0 ? 0 : Math.round(255 * smooth(5.4, 0.06, age))
      if (data[k]) wet = true
    }
    // A rounded advancing edge under the crown rather than a cut at a
    // texture row. Use the newest passage when two contact patches meet.
    if (wet) {
      for (let i = 1; i < TRACK; i++) data[i] = Math.max(data[i], data[i - 1] - 32)
      for (let i = TRACK - 2; i >= 0; i--) data[i] = Math.max(data[i], data[i + 1] - 32)
    }
    active.value = wet ? blade : -1
    if (wet) map.needsUpdate = true
  }
  return { map, active, update }
}

// The first pair of channels describes fine capillaries. The other two tile at
// microscopic scale. All four are linear data and share one mip chain.
let atlas
export function tissueMap() {
  if (atlas) return atlas
  const width = 512,
    height = 1024
  const data = new Uint8Array(width * height * 4)
  const rng = random(1737)

  // A strand grows out of its parent, tapers and forks. The soft shoulder
  // drives relief, the narrower core filters transmitted light.
  function vein(x0, y0, x1, y1, radius, order, joins = false) {
    const path = []
    const phase = rng() * 6.28
    const bow = (rng() - 0.5) * Math.min(21, (y1 - y0) * 0.24)
    for (let y = y0; y <= y1; y++) {
      const t = (y - y0) / (y1 - y0)
      const drift =
        Math.sin(Math.PI * t) * (bow + Math.sin(y * 0.032 + phase) * 2.7 + Math.sin(y * 0.13 - phase) * 0.61)
      const x = mix(x0, x1, joins ? t * t * (3 - 2 * t) : t * (1.65 - 0.65 * t)) + drift
      path.push(x)
      const w = radius * (joins ? 1 - 0.23 * Math.sin(Math.PI * t) : 1 - 0.59 * t)
      const fade = joins ? 1 : (order === 2 ? smooth(0, 0.07, t) : 1) * (1 - smooth(0.57, 1, t))
      for (let i = Math.max(0, Math.floor(x - 3 * w)); i <= Math.min(width - 1, x + 3 * w); i++) {
        const z = ((i - x) / w) ** 2
        const k = 4 * (y * width + i)
        const value = fade * Math.min(1, radius * 0.47)
        data[k] = Math.max(data[k], 255 * value * Math.exp(-1.6 * z))
        data[k + 1] = Math.max(data[k + 1], 255 * value * Math.exp(-0.39 * z))
      }
    }
    if (!order) return path
    for (let y = y0 + 17; y < y1 - 25; y += Math.floor(27 + rng() * 71)) {
      const j = Math.min(y1, y + Math.floor((y1 - y0) * (0.13 + 0.31 * rng())))
      const side = rng() < 0.5 ? -1 : 1
      vein(path[y - y0], y, path[j - y0] + side * (6 + rng() * 13) * order, j, radius * 0.59, order - 1)
    }
    return path
  }
  let neighbour
  for (let i = -6; i <= 6; i++) {
    const start = width / 2 + i * 29 + (rng() - 0.5) * 16
    const end = width / 2 + i * 40 + (rng() - 0.5) * 21
    const trunk = vein(
      start,
      0,
      end,
      Math.floor(height * (0.98 - 0.038 * Math.abs(i) - 0.03 * rng())),
      i ? 1.7 + rng() * 1.2 : 4.1,
      2
    )
    // Some branches rejoin a neighbouring strand. Both ends meet its
    // actual winding centreline. Other branches taper out in the tissue.
    if (neighbour) {
      const last = Math.min(trunk.length, neighbour.length) - 1
      for (let y = Math.floor(85 + 118 * rng()); y < last - 72; y += Math.floor(60 + 138 * rng())) {
        const end = Math.min(last, y + Math.floor(42 + 119 * rng()))
        const [a, b] = rng() > 0.5 ? [trunk, neighbour] : [neighbour, trunk]
        vein(a[y], y, b[end], end, 0.93 + 0.64 * rng(), 1, true)
      }
    }
    neighbour = trunk
  }

  // Periodic, elongated epidermal cells. Use a jittered set of nuclei and
  // the two closest distances for the soft dome and the seam between cells.
  const cols = 24,
    rows = 30
  const cells = Array.from({ length: cols * rows }, () => [0.06 + rng() * 0.88, 0.06 + rng() * 0.88, rng()])
  for (let y = 0; y < height / 2; y++) {
    const row = (2 * y * rows) / height
    const bend = 0.38 * Math.sin((Math.PI * row) / 5) + 0.08 * Math.sin(Math.PI * row)
    for (let x = 0; x < width / 2; x++) {
      const u = (2 * x * cols) / width + bend
      const v = row + 0.24 * Math.cos((Math.PI * u) / 3) + 0.08 * Math.sin(Math.PI * u + 3.14159 * row)
      let d1 = 10,
        d2 = 10,
        tint = 0
      for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
        for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
          const cell = cells[((j + rows) % rows) * cols + ((i + cols) % cols)]
          const d = (u - i - cell[0]) ** 2 + (v - j - cell[1]) ** 2
          if (d < d1) {
            d2 = d1
            d1 = d
            tint = cell[2]
          } else if (d < d2) d2 = d
        }
      }
      const k = 4 * (y * width + x)
      const dome = (1 - (0.64 + 0.36 * tint) * d1) * (0.58 + 0.42 * smooth(0, 0.34, d2 - d1))
      data[k + 2] = 255 * clamp(dome * (0.86 + 0.23 * tint))
      data[k + 3] = 255 * (0.84 * tint + 0.16 * rng())
      for (let copy = 1; copy <= 3; copy++) {
        const dest = k + (copy % 2) * width * 2 + (copy > 1 ? width * height * 2 : 0)
        data[dest + 2] = data[k + 2]
        data[dest + 3] = data[k + 3]
      }
    }
  }
  atlas = new T.DataTexture(data, width, height, T.RGBAFormat)
  atlas.wrapS = atlas.wrapT = T.RepeatWrapping
  atlas.minFilter = T.LinearMipmapLinearFilter
  atlas.magFilter = T.LinearFilter
  atlas.generateMipmaps = true
  atlas.anisotropy = 4
  atlas.needsUpdate = true
  return atlas
}

// One independent vascular tree per blade. Each layer stores only the raised
// rib profile; the denser capillaries and cells above can share a mip chain.
export function ribs(petals) {
  const w = 160,
    h = 352
  const data = new Uint8Array(w * h * petals.length)
  for (const [id, p] of petals.entries()) {
    const rng = random(p.phase * 1e7)
    function stem(x, first, end, last, width, level, join = false) {
      const bend = (rng() - 0.5) * (level ? 14 : 5)
      const phase = rng() * 6.28
      const path = level === 2 ? new Float32Array(last) : null
      let branch = first + 14 + Math.floor(34 * rng())
      for (let y = first; y < last; y++) {
        const t = (y - first) / (last - first - 1)
        const offset = Math.sin(t * Math.PI) * (bend + 1.44 * Math.sin(y * 0.072 + phase))
        const u = mix(x, end, join ? smooth(0, 1, t) : t * (1.35 - t * 0.35)) + offset
        if (path) path[y] = u
        const r = width * (join ? 1 - 0.19 * Math.sin(Math.PI * t) : 1 - 0.45 * t)
        const power = 244 * Math.min(width, 1) * (join ? 1 : 1 - smooth(0.58, 1, t))
        const row = (id * h + y) * w
        for (let i = Math.max(0, Math.floor(u - 2 * r)); i <= Math.min(w - 1, u + 2 * r); i++) {
          const s = (i - u) / r
          data[row + i] = Math.max(data[row + i], power * Math.exp(-1.15 * s * s))
        }
        if (level && y === branch && y < last - 12) {
          const side = rng() < 0.5 ? -1 : 1
          const to = Math.min(last, y + 38 + Math.floor(92 * rng()))
          stem(u, y, u + side * (6 + 17 * rng()), to, r * 0.59, level - 1)
          branch += 32 + Math.floor(rng() * 51)
        }
      }
      return path
    }
    const n = p.j ? 3 + Math.floor(rng() * 3) : 2
    let prev
    for (let j = -n; j <= n; j++) {
      const u = (j + 0.46 * (rng() - 0.5)) / (n + 0.45)
      const trunk = stem(
        w * (0.5 + 0.37 * u),
        0,
        w * (0.5 + 0.54 * u),
        Math.floor(h * (1 - Math.abs(u) * rng() * 0.34)),
        j ? 0.7 + 0.64 * rng() : 1.64,
        2
      )
      if (prev) {
        const last = Math.floor(0.8 * Math.min(trunk.length, prev.length))
        for (let y = Math.floor(54 + 67 * rng()); y < last - 38; y += Math.floor(57 + rng() * 65)) {
          const end = Math.min(y + Math.floor(32 + 53 * rng()), last)
          const [a, b] = rng() < 0.5 ? [prev, trunk] : [trunk, prev]
          stem(a[y], y, b[end], end + 1, 0.6 + 0.4 * rng(), 0, true)
        }
      }
      prev = trunk
    }
  }
  const tex = new T.DataArrayTexture(data, w, h, petals.length)
  tex.format = T.RedFormat
  tex.generateMipmaps = true
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.magFilter = T.LinearFilter
  tex.needsUpdate = true
  return tex
}

// The raised vascular bundles carry the load while the softer tissue on
// either side gathers. Integrate the actual branching map over a mesh cell
// once, before animation. The two shoulders displace as much as the ridge.
export function veinFolds({ image: { width, height, data } }) {
  const kernel = Float32Array.from({ length: 33 }, (_, i) => {
    const x = (i - 16) / 5
    return ((1 - x * x) * Math.exp(-0.5 * x * x)) / 255
  })
  return (id, u, v) => {
    const x = Math.round(u * (width - 1)),
      y = Math.round(v * (height - 1))
    let relief = 0
    for (let j = -2; j <= 2; j++) {
      const row = width * (id * height + clamp(y + 3 * j, 0, height - 1))
      let sum = 0
      for (let i = Math.max(0, x - 16); i <= Math.min(width - 1, x + 16); i++)
        sum += data[row + i] * kernel[16 + i - x]
      relief += (3 - Math.abs(j)) * sum
    }
    // Keep the water-bearing midrib and its two slope samples intact.
    return Math.tanh(relief / 16) * smooth(0.051, 0.16, Math.abs(u - 0.5)) * smooth(0.11, 0.36, v)
  }
}

// Water pools in small, ragged islands. A single byte represents dry scars
// below neutral and water-filled patches above it. Generate once in material
// coordinates, independently of the pixel density of a particular shot.
export function cuticle(petals) {
  const width = 112,
    height = 240
  const data = new Uint8Array(width * height * petals.length).fill(128)
  for (const [id, blade] of petals.entries()) {
    const dice = random(blade.phase * 1e9 + 19)
    function spot(u, v, rx, ry, power) {
      const x = u * width,
        y = v * height
      for (let j = Math.max(0, Math.floor(y - ry)); j <= Math.min(height - 1, y + ry); j++) {
        for (let i = Math.max(0, Math.floor(x - rx)); i <= Math.min(width - 1, x + rx); i++) {
          const d = ((i - x) / rx) ** 2 + ((j - y) / ry) ** 2
          if (d >= 1) continue
          const k = (id * height + j) * width + i
          data[k] = clamp(data[k] + power * smooth(1, 0.08, d), 0, 255)
        }
      }
    }
    for (let p = 0; p < 16; p++) {
      const u = dice(),
        v = 0.18 + 0.82 * dice(),
        r = 2 + 8 * dice(),
        water = 18 + 54 * dice()
      spot(u, v, r * 1.6, r * 2.1, water * 0.46)
      for (let j = 0; j < 12; j++) {
        const du = (dice() - 0.5) * r
        spot(
          u + du / width,
          v + ((dice() - 0.5) * 1.8 * r + du * 0.35) / height,
          1 + dice() * r * 0.68,
          1.4 + dice() * r * 0.79,
          water
        )
      }
    }
    const side = blade.flank === 1 ? 0 : 1
    for (const v of [blade.notch, blade.split])
      if (v > 0) {
        spot(side, v, 8, 9, -48)
        spot(side, v, 4, 5, -112)
      }
    for (let p = 0; p < 13; p++) {
      const inset = dice() ** 3 * 0.24
      spot(
        dice() < 0.5 ? inset : 1 - inset,
        0.39 + 0.59 * dice(),
        1 + 2 * dice(),
        0.8 + 3 * dice(),
        -28 - 91 * dice()
      )
    }
  }
  const texture = new T.DataArrayTexture(data, width, height, petals.length)
  texture.format = T.RedFormat
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

// Integrate an extended source. For each ray, split the light path into
// a short contact interval and a wider cone beyond it. A difference of
// two hardware depth comparisons isolates the first interval, even on
// drivers that cannot fetch raw depth from a comparison sampler.
const petalShadow = /* glsl */ `
#include <shadowmap_pars_fragment>
#if defined(USE_SHADOWMAP) && defined(SHADOWMAP_TYPE_PCF)
uniform vec2 shadowDepth;
float sheetShadow(sampler2DShadow source, vec2 size, float strength, float bias, float radius, vec4 projected) {
  vec3 q=projected.xyz/projected.w;
  vec3 plane=cross(dFdx(q),dFdy(q));
  vec2 slope=-plane.xy*sign(plane.z)/max(abs(plane.z),1.e-14);
  if (q.x<0. || q.y<0. || q.x>1. || q.y>1. || q.z>1.) return 1.;
  // Interleave neighbouring pixel patterns, keeping them fixed at rest.
  float phase=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005838))));
  float rotation=PI2*phase;
  float dz=projected.w>1.5 ? shadowDepth.x/(projected.w*projected.w) : shadowDepth.y;
  float sum=0.;
  for(int i=0;i<6;i++) {
    vec2 ray=vogelDiskSample(i,6,rotation)*radius/size;
    // Stagger the split depths (cm) to avoid a ring when an opening
    // petal moves out of contact. Both footprints follow its tangent.
    float u=fract(float(i)*.618034+.23+.154*phase);
    float split=dz*(.16+2.25*u*u);
    vec2 inner=ray*(.23+.34*u);
    vec2 outer=ray*(1.42+1.18*u);
    float z=q.z+bias+clamp(dot(inner,slope),-.008,.008);
    float contact=texture(source,vec3(q.xy+inner,z-split))-texture(source,vec3(q.xy+inner,z));
    float farZ=q.z+bias+clamp(dot(outer,slope),-.018,.018)-split;
    sum+=texture(source,vec3(q.xy+outer,farZ))*(1.-contact);
  }
  return mix(1.,sum/6.,strength);
}
#else
#define sheetShadow getShadow
#endif
`

// Read lighting after the renderer evaluates the shadow for each source.
// Thus a stamen between a backlight and a petal leaves a silhouette on it.
const lightThrough = T.ShaderChunk.lights_fragment_begin.replaceAll('getShadow(', 'sheetShadow(').replaceAll(
  'RE_Direct( directLight,',
  `{
     float incidence=dot(bedNormal,directLight.direction);
     float depth=mix(vPath.x,vPath.y,smoothstep(-.42,.42,incidence*faceDirection));
     vec3 filteredBeam=directLight.color*exp(-depth*vec3(.48,.67,.93));
     through += filteredBeam * pow(max(0., .29 - .71 * incidence), 1.32);
     scatter += filteredBeam * max(0.,.56 + .44 * incidence);
   }
   RE_Direct( directLight,`
)

export function petalMaterial(silk, dew, petals, exchange, trail, vascular) {
  const moisture = cuticle(petals)
  const material = new T.MeshStandardMaterial({
    map: silk,
    bumpMap: silk,
    bumpScale: 0.012,
    roughness: 0.45,
    side: T.DoubleSide,
    vertexColors: true,
    transparent: true,
    forceSinglePass: true,
    depthWrite: true,
  })
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, dew.field)
    shader.uniforms.anatomy = { value: tissueMap() }
    shader.uniforms.ribs = { value: vascular }
    shader.uniforms.cuticle = { value: moisture }
    shader.uniforms.neighbours = { value: exchange }
    shader.uniforms.filmStrip = { value: trail.map }
    shader.uniforms.wetBlade = trail.active
    shader.vertexShader =
      'uniform sampler2D neighbours; attribute vec4 tissue, epidermis; varying vec4 vTissue, vSkin, vExchange; varying vec3 vPath;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vTissue=tissue;
        vSkin=epidermis;
        vec2 dims=vec2(textureSize(neighbours,0));
        float h=dims.y/(2.*${petals.length}.);
        vec2 coord=(vec2(epidermis.w*(dims.x-1.),epidermis.x*h+uv.y*(h-1.))+.5)/dims;
        vExchange=texture2D(neighbours,coord)*(255./64.);
        coord.y+=.5;
        vec4 path=texture2D(neighbours,coord);
        vTissue.y=max(tissue.y,path.r);
        // Light travels farther along the veins. Clamp the filter to this
        // blade so a curled tip never borrows the next blade's exposure.
        vec2 dx=vec2(.67/dims.x,0.);
        float dy=1.36/dims.y;
        float start=.5+(.5+epidermis.x*h)/dims.y;
        vec2 along=clamp(coord.yy+vec2(-dy,dy),start,start+(h-1.)/dims.y);
        float soft=.32*path.a+.13*(texture2D(neighbours,coord-dx).a+texture2D(neighbours,coord+dx).a)
          +.21*(texture2D(neighbours,vec2(coord.x,along.x)).a+texture2D(neighbours,vec2(coord.x,along.y)).a);
        vPath=vec3(path.gb*(255./64.),soft);
      `
      )
    shader.fragmentShader =
      'uniform highp sampler2DArray ribs,cuticle; uniform sampler2D anatomy,filmStrip; uniform float wetBlade; uniform vec3 foliage, throat, moon, rimGlow, lantern; varying vec4 vTissue, vSkin, vExchange; varying vec3 vPath;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          float phase=vTissue.z;
          // Keep the photographed fibre detail at low contrast. A warped crop
          // separates the coarse albedo grain from the paths of the vessels.
          vec2 skinUV=vec2(.5+(vMapUv.x-.5)*(.74+.12*sin(phase))+.085*cos(phase),
            vMapUv.y*.86+.066*(1.+sin(phase*2.)));
          skinUV.x+=.023*sin(7.*vMapUv.y+phase+vMapUv.x*4.);
          vec3 fibre = texture2D(map,skinUV).rgb;
          diffuseColor.rgb*=mix(vec3(.83,.815,.8),fibre,.075);
        `
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
        float v = vMapUv.y;
        float tension = vTissue.w;
        float lip = smoothstep(.3,1.,vTissue.x);
        float press = vTissue.y * (.84 + .16*vTissue.x);
        float base = 1.-smoothstep(.0,.47,v);
        float heart = 1.-smoothstep(.05,.68,v);
        float rib = texture(ribs,vec3(vSkin.w,v,vSkin.x)).r;
        vec2 veinUv=vec2(skinUV.x*(1.07+.16*sin(phase)),v*.84+.08+.06*cos(phase));
        veinUv.x += .015*sin(v*10.+phase)+.012*sin(v*23.+9.*vMapUv.x+phase);
        vec2 vein = texture2D(anatomy,veinUv).rg;
        vec2 cellUv = vec2(veinUv.x*(4.45+.62*cos(phase)), v*(6.2+.87*sin(phase))) + vec2(.21,.43)*phase;
        cellUv += .016*sin(vec2(47.,38.)*veinUv.yx+19.*veinUv+phase)+.006*cos(vec2(97.,78.)*veinUv.xy-41.*veinUv.yx);
        cellUv += .0015*sin(225.*cellUv.yx+126.*cellUv.xy);
        vec2 cell = texture2D(anatomy,cellUv).ba;
        // Resolve cell walls only while they cover several pixels. Their
        // position is fixed to the skin, including the part under a drop.
        float detail = 1.-smoothstep(.18,.76,length(fwidth(cellUv)*vec2(48.,60.)));
        vec2 surfaceUv=vec2(vSkin.w,v)+vec2(.013,.006)*(cell-.5);
        float pocket = texture(cuticle,vec3(surfaceUv,vSkin.x)).r*2.-1.;
        float water = smoothstep(.09,.92,pocket+.23*(cell.y-.5));
        float film=0.;
        if(abs(vSkin.x-wetBlade)<.25 && gl_FrontFacing){
          float lastWet=textureLod(filmStrip,vec2((v*${TRACK - 1}.+.5)/${TRACK}.,.5),0.).r;
          float across=(vSkin.w-.5)*(.23+.77*sin(PI*v));
          float bank=abs(across+.003*sin(97.*v)+.004*sin(41.*v+phase));
          float edge=.042*sqrt(lastWet)+.011*vein.g+.016*(cell.y-.5)+.004*sin(235.*v);
          film=lastWet*(1.-smoothstep(edge*.42,max(edge+.008,.009),bank));
        }
        float bruise = smoothstep(.14,.9,-pocket);
        float border = min(vSkin.w,1.-vSkin.w)*sqrt(max(.01,sin(3.14159*v)));
        // A curled lip exposes little windows of thin tissue between bundles.
        float pane = smoothstep(.18,.85,vSkin.y+.36*pocket-.53*rib+.27*(cell.y-.5));
        float membrane = (1.-smoothstep(.001,.012+.048*pane+.008*cell.y,border))*smoothstep(.1,.52,v);
        float wet = clamp(vSkin.y*.83+.11*vein.g+.07*rib+.21*(cell.y-.5)+.48*water-.43*bruise-.06*tension*lip+.52*film,0.,1.);
        float dry = smoothstep(.54,.97,lip)*(1.-smoothstep(.04,.46,wet));
        float relief = bumpScale*.42*fibre.r+(.047+.031*(1.-tension))*rib+.043*vein.g+.018*vein.r
          + (.009+.014*dry)*(1.-.53*film)*cell.x + (1.-tension)*.022*vein.g+.012*pocket+.009*film;
        vec3 bedNormal=normal;
        normal = perturbNormalArb(-vViewPosition,normal,vec2(dFdx(relief),dFdy(relief)),faceDirection);
        float wall = vSkin.z * (.9 + .87*base - .35*lip + .38*rib + .32*vein.r + .12*cell.x)
          * (1.-(.29+.45*pane)*membrane)*(1.-.39*water)*(1.-.27*film) / (1.+.38*tension);
        vec3 filterColor = exp(-wall * vec3(.68,.78,1.01));
        float blemish = smoothstep(.85,.98,cell.y) * smoothstep(.28,1.,vTissue.x);
        diffuseColor.rgb *= 1. + (.078+.094*detail)*(cell.y-.5)+(.057+.135*detail)*(cell.x-.65)-.124*water;
        diffuseColor.rgb *= 1.+.175*vein.g-vec3(.235,.233,.28)*vein.r
          -vec3(.13,.106,.16)*rib-vec3(.052,.139,.24)*(blemish+.68*dry)-vec3(.128,.27,.37)*bruise;
        roughnessFactor=clamp(.77-.24*wet+.19*(cell.y-.5)-.051*rib-.25*water+.075*dry-.34*film,.17,.86);
        vec3 through = vec3(0.);
        vec3 scatter = vec3(0.);
      `
        )
        .replace('#include <shadowmap_pars_fragment>', petalShadow)
        .replace('#include <lights_fragment_begin>', lightThrough)
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        float edge = pow(1.-min(1.,abs(dot(normal,normalize(vViewPosition)))),2.4);
        // A second sheet preferentially absorbs blue. Broad diffuse return
        // draws its colour from the neighbours and responds to all lights.
        vec3 pass = exp(-(vPath.x+vPath.y) * vec3(.42,.56,.81));
        vec3 returned = vExchange.rgb / (1. + .77*vExchange.w);
        vec3 ambient = reflectedLight.indirectDiffuse;
        vec3 received = ambient*.81 + diffuseColor.rgb*(.038*scatter+.056*through);
        vec3 bleed = returned*received*(.88+.32*wet)*(.67+.33*filterColor);
        vec3 filtered = diffuseColor.rgb * filterColor * through;
        vec3 transmission = filtered * (.225+.103*lip+.055*edge+.095*membrane)*(.79+.33*wet);
        // Broad green return from the foliage below, warm interreflection
        // inside the floral tube, cooler sky at the free translucent edges.
        vec3 nWorld=bedNormal*mat3(viewMatrix);
        float down = max(0.,-nWorld.y);
        vec3 leaf = down*down*diffuseColor.rgb*foliage*(.36+.64*vPath.z);
        vec3 bounce = heart*diffuseColor.rgb*throat*(.52+.48*vPath.z);
        vec3 sky=(moon+.75*rimGlow+lantern)*vPath.z;
        vec3 milk = diffuseColor.rgb*(scatter*.65+sky*(.14+.12*wet))*
          (.018+.059*(1.-filterColor))*(.74+.36*wet);
        vec3 sheen = edge*ambient*(.09+.29*wet)+(.023+.078*wet)*lip*through*filterColor;
        vec3 lit = outgoingLight*vec3(1.02,1.035,1.07) + transmission + milk + sheen + leaf;
        lit *= .63+.37*pass;
        outgoingLight = lit*(1.-press*vec3(.34,.34,.3)) + (bounce+bleed)*(1.-.32*press);
        // Roll over the white shoulder in luminance so fine veins retain
        // their contrast even when a pale petal is lit from both sides.
        float y = dot(outgoingLight,vec3(.2126,.7152,.0722));
        float excess = max(0.,y-.43);
        outgoingLight *= (1. + .36*excess)/(1. + .87*excess);
        float channel = vein.r+.28*rib-.42*vein.g;
        outgoingLight *= 1. - detail*channel*vec3(.165,.133,.19);
        // The clear wet film deepens the transmitted colour inside the
        // track. Its broken margins catch the sky when viewed edge-on.
        outgoingLight *= 1.-vec3(.245,.201,.154)*film;
        outgoingLight += sky*(.027+.062*edge)*film*(1.-film)*wet;
        float thin = .125*filterColor.g*(.28+.64*lip+.27*length(through))+
          (.054+.17*pane)*membrane+.117*water+.072*film;
        diffuseColor.a = 1. - clamp(thin,.009,.32)*(1.-clamp(press,0.,1.));
        #include <opaque_fragment>
      `
        )
    dew.shade(shader)
  }
  return material
}
