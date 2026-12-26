import * as T from 'three'
import { clamp, mix, random, smooth } from './anatomy.js'

// The first pair of channels describes the whole petal. The other two tile at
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
  function vein(x0, y0, x1, y1, radius, order) {
    const path = []
    const phase = rng() * 6.28
    for (let y = y0; y <= y1; y++) {
      const t = (y - y0) / (y1 - y0)
      const drift = Math.sin(Math.PI * t) * (Math.sin(y * 0.024 + phase) * 1.4 + Math.sin(y * 0.06 - phase) * 0.45)
      const x = mix(x0, x1, t * (1.65 - 0.65 * t)) + drift
      path.push(x)
      const w = radius * (1 - 0.59 * t)
      const fade = smooth(0, 0.07, t) * (1 - smooth(0.7, 1, t))
      for (let i = Math.max(0, Math.floor(x - 3 * w)); i <= Math.min(width - 1, x + 3 * w); i++) {
        const z = ((i - x) / w) ** 2
        const k = 4 * (y * width + i)
        const value = fade * Math.min(1, radius * 0.47)
        data[k] = Math.max(data[k], 255 * value * Math.exp(-1.6 * z))
        data[k + 1] = Math.max(data[k + 1], 255 * value * Math.exp(-0.39 * z))
      }
    }
    if (!order) return
    for (let y = y0 + 24; y < y1 - 25; y += Math.floor(39 + rng() * 82)) {
      const j = Math.min(y1, y + Math.floor((y1 - y0) * (0.13 + 0.31 * rng())))
      const side = rng() < 0.5 ? -1 : 1
      vein(path[y - y0], y, path[j - y0] + side * (6 + rng() * 13) * order, j, radius * 0.54, order - 1)
    }
  }
  for (let i = -6; i <= 6; i++) {
    const start = width / 2 + i * 29
    const end = width / 2 + i * 42 + (rng() - 0.5) * 21
    vein(
      start,
      0,
      end,
      Math.floor(height * (0.98 - 0.038 * Math.abs(i) - 0.03 * rng())),
      i ? 1.7 + rng() * 1.2 : 4.1,
      2
    )
  }

  // Periodic, elongated epidermal cells. Use a jittered set of nuclei and
  // the two closest distances for the soft dome and the seam between cells.
  const cols = 30,
    rows = 32
  const cells = Array.from({ length: cols * rows }, () => [0.13 + rng() * 0.74, 0.13 + rng() * 0.74, rng()])
  for (let y = 0; y < height / 2; y++) {
    const v = (2 * y * rows) / height
    const bend = 0.24 * Math.sin((Math.PI * v) / 4)
    for (let x = 0; x < width / 2; x++) {
      const u = (2 * x * cols) / width + bend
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
      data[k + 2] = 255 * clamp((1 - 0.69 * d1) * (0.51 + 0.49 * smooth(0, 0.25, d2 - d1)))
      data[k + 3] = 255 * (0.7 * tint + 0.3 * rng())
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

// Read lighting after the renderer evaluates the shadow for each source.
// Thus a stamen between a backlight and a petal leaves a silhouette on it.
const lightThrough = T.ShaderChunk.lights_fragment_begin.replaceAll(
  'RE_Direct( directLight,',
  `through += directLight.color * pow(max(0., .24 - .76 * dot(normal,directLight.direction)), 1.45);
   RE_Direct( directLight,`
)

export function petalMaterial(silk, dew) {
  const material = new T.MeshStandardMaterial({
    map: silk,
    bumpMap: silk,
    bumpScale: 0.041,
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
    shader.vertexShader =
      'attribute vec4 tissue; varying vec4 vTissue;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vTissue=tissue;')
    shader.fragmentShader =
      'uniform sampler2D anatomy; uniform float brightness, lamp, sunset; varying vec4 vTissue;\n' +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
        float v = vMapUv.y;
        float phase = vTissue.z;
        float lip = smoothstep(.3,1.,vTissue.x);
        float press = vTissue.y * (.84 + .16*vTissue.x);
        float base = 1.-smoothstep(.0,.47,v);
        float heart = 1.-smoothstep(.06,.57,v);
        vec2 veinUv = vec2(.5+(vMapUv.x-.5)*(.95+.072*cos(phase)), v);
        veinUv.x += (.009*sin(v*10.+phase)+.003*sin(v*23.+9.*vMapUv.x+phase));
        vec2 vein = texture2D(anatomy,veinUv).rg;
        vec2 cellUv = vec2(veinUv.x*3.32, v*6.17) + vec2(.21,.43)*phase;
        vec2 cell = texture2D(anatomy,cellUv).ba;
        float relief = bumpScale * texture2D(map,vMapUv).r + .23*vein.g + .105*vein.r + .105*cell.x;
        normal = perturbNormalArb(-vViewPosition,normal,vec2(dFdx(relief),dFdy(relief)),faceDirection);
        float wall = vTissue.w * (.78 + .81*base - .43*lip + .30*vein.r + .15*cell.x);
        vec3 filterColor = exp(-wall * vec3(.72,.84,1.09));
        float blemish = smoothstep(.85,.98,cell.y) * smoothstep(.28,1.,vTissue.x);
        diffuseColor.rgb *= (1. + .163*(cell.y-.5)+.126*(cell.x-.56));
        diffuseColor.rgb *= 1.+.155*vein.g-vec3(.298,.337,.38)*vein.r-vec3(.07,.19,.33)*blemish;
        roughnessFactor = clamp(roughnessFactor+.13*(cell.y-.5)-.065*vein.g,.3,.59);
        vec3 through = vec3(0.);
      `
        )
        .replace('#include <lights_fragment_begin>', lightThrough)
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        float edge = pow(1.-min(1.,abs(dot(normal,normalize(vViewPosition)))),2.4);
        vec3 filtered = diffuseColor.rgb * filterColor * through;
        vec3 transmission = filtered * (.193+.161*lip+.112*edge);
        vec3 ambient = reflectedLight.indirectDiffuse;
        // Broad green return from the foliage below, warm interreflection
        // inside the floral tube, cooler sky at the free translucent edges.
        float down = max(0.,-(normal * mat3(viewMatrix)).y);
        vec3 leaf = down*down*diffuseColor.rgb*vec3(.048,.113,.069)*(.4+brightness);
        vec3 bounce = heart*diffuseColor.rgb*vec3(.58,.242,.053)*(.48+.82*lamp+.53*sunset);
        vec3 sheen = (.21*edge+.27*lip)*ambient + vec3(.064,.089,.113)*pow(vTissue.x,5.);
        vec3 lit = outgoingLight*vec3(1.09,1.14,1.21) + transmission + sheen + leaf;
        outgoingLight = lit*(1.-press*vec3(.36,.34,.29)) + bounce*(1.-.26*press);
        // Roll over the white shoulder in luminance so fine veins retain
        // their contrast even when a pale petal is lit from both sides.
        float y = dot(outgoingLight,vec3(.2126,.7152,.0722));
        float excess = max(0.,y-.43);
        outgoingLight *= (1. + .43*excess)/(1. + .84*excess);
        diffuseColor.a = 1. - clamp(.18*filterColor.g*(.52+.51*lip+.27*length(through)),.018,.22)*(1.-press);
        #include <opaque_fragment>
      `
        )
    dew.shade(shader)
  }
  return material
}
