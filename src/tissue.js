import * as T from 'three'
import { clamp, mix, random, smooth } from './anatomy.js'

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

// One independent vascular tree per blade. Each layer stores only the raised
// rib profile; the denser capillaries and cells above can share a mip chain.
export function ribs(petals) {
  const w = 160,
    h = 352
  const data = new Uint8Array(w * h * petals.length)
  for (const [id, p] of petals.entries()) {
    const rng = random(p.phase * 1e7)
    function stem(x, first, end, last, width, level) {
      const bend = (rng() - 0.5) * (level ? 9 : 4)
      const phase = rng() * 6.28
      let branch = first + 14 + Math.floor(34 * rng())
      for (let y = first; y < last; y++) {
        const t = (y - first) / (last - first)
        const offset = Math.sin(t * Math.PI) * (bend + 0.95 * Math.sin(y * 0.072 + phase))
        const u = mix(x, end, t * (1.35 - t * 0.35)) + offset
        const r = width * (1 - 0.45 * t)
        const power = 244 * Math.min(width, 1) * (1 - smooth(0.58, 1, t))
        const row = (id * h + y) * w
        for (let i = Math.max(0, Math.floor(u - 2 * r)); i <= Math.min(w - 1, u + 2 * r); i++) {
          const s = (i - u) / r
          data[row + i] = Math.max(data[row + i], power * Math.exp(-1.15 * s * s))
        }
        if (level && y === branch && y < last - 12) {
          const side = rng() < 0.5 ? -1 : 1
          stem(
            u,
            y,
            u + side * (5 + 17 * rng()),
            Math.min(last, y + 38 + Math.floor(92 * rng())),
            r * 0.59,
            level - 1
          )
          branch += 32 + Math.floor(rng() * 51)
        }
      }
    }
    const n = p.j ? 3 + Math.floor(rng() * 3) : 2
    for (let j = -n; j <= n; j++) {
      const u = (j + 0.46 * (rng() - 0.5)) / (n + 0.45)
      stem(
        w * (0.5 + 0.37 * u),
        0,
        w * (0.5 + 0.54 * u),
        Math.floor(h * (1 - Math.abs(u) * rng() * 0.34)),
        j ? 0.78 + 0.72 * rng() : 2.02,
        2
      )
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

// Read lighting after the renderer evaluates the shadow for each source.
// Thus a stamen between a backlight and a petal leaves a silhouette on it.
const lightThrough = T.ShaderChunk.lights_fragment_begin.replaceAll(
  'RE_Direct( directLight,',
  `through += directLight.color * pow(max(0., .24 - .76 * dot(bedNormal,directLight.direction)), 1.45);
   scatter += directLight.color * max(0.,.53 + .47 * dot(bedNormal,directLight.direction));
   RE_Direct( directLight,`
)

export function petalMaterial(silk, dew, petals, exchange) {
  const vascular = ribs(petals)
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
    shader.uniforms.ribs = { value: vascular }
    shader.uniforms.neighbours = { value: exchange }
    shader.vertexShader =
      'uniform sampler2D neighbours; attribute vec4 tissue, epidermis; varying vec4 vTissue, vSkin, vExchange;\n' +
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
        vTissue.y=max(tissue.y,texture2D(neighbours,coord+vec2(0.,.5)).r);
      `
      )
    shader.fragmentShader =
      'uniform highp sampler2DArray ribs; uniform sampler2D anatomy; uniform float brightness, lamp, sunset; varying vec4 vTissue, vSkin, vExchange;\n' +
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
          diffuseColor.rgb*=mix(vec3(.81,.795,.772),fibre,.46);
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
        float heart = 1.-smoothstep(.06,.57,v);
        float rib = texture(ribs,vec3(vSkin.w,v,vSkin.x)).r;
        vec2 veinUv=vec2(skinUV.x*(1.15+.23*sin(phase)),v*.87+.12*cos(phase));
        veinUv.x += .009*sin(v*10.+phase)+.009*sin(v*23.+9.*vMapUv.x+phase);
        vec2 vein = texture2D(anatomy,veinUv).rg;
        vec2 cellUv = vec2(veinUv.x*(3.12+.37*cos(phase)), v*(6.1+.64*sin(phase))) + vec2(.21,.43)*phase;
        vec2 cell = texture2D(anatomy,cellUv).ba;
        float wet = clamp(vSkin.y+.19*vein.g+.12*rib+.16*(cell.y-.5)-.08*tension*lip,0.,1.);
        float dry = smoothstep(.54,.97,lip)*(1.-smoothstep(.04,.47,wet));
        float relief = bumpScale*fibre.r+.168*rib+.095*vein.g+.045*vein.r
          + (.074+.03*dry)*cell.x + (1.-tension)*.056*vein.g;
        vec3 bedNormal=normal;
        normal = perturbNormalArb(-vViewPosition,normal,vec2(dFdx(relief),dFdy(relief)),faceDirection);
        float wall = vSkin.z * (.92 + .87*base - .41*lip + .38*rib + .21*vein.r + .11*cell.x)
          / (1.+.38*tension);
        vec3 filterColor = exp(-wall * vec3(.68,.78,1.01));
        float blemish = smoothstep(.85,.98,cell.y) * smoothstep(.28,1.,vTissue.x);
        diffuseColor.rgb *= 1. + .123*(cell.y-.5)+.09*(cell.x-.56);
        diffuseColor.rgb *= 1.+.105*vein.g-vec3(.153,.17,.19)*vein.r
          -vec3(.106,.082,.14)*rib-vec3(.052,.139,.24)*(blemish+.79*dry);
        roughnessFactor=clamp(.73-.285*wet+.12*(cell.y-.5)-.058*rib,.33,.82);
        vec3 through = vec3(0.);
        vec3 scatter = vec3(0.);
      `
        )
        .replace('#include <lights_fragment_begin>', lightThrough)
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        float edge = pow(1.-min(1.,abs(dot(normal,normalize(vViewPosition)))),2.4);
        // A second sheet preferentially absorbs blue. Broad diffuse return
        // draws its colour from the neighbours and responds to all lights.
        vec3 pass = exp(-vExchange.w * vec3(.49,.64,.88));
        vec3 returned = vExchange.rgb / (1. + .77*vExchange.w);
        vec3 ambient = reflectedLight.indirectDiffuse;
        vec3 received = ambient*.81 + diffuseColor.rgb*(.038*scatter+.056*through);
        vec3 bleed = returned*received*(.88+.32*wet)*(.67+.33*filterColor);
        vec3 filtered = diffuseColor.rgb * filterColor * through * pass;
        vec3 transmission = filtered * (.188+.113*lip+.055*edge)*(.78+.31*wet);
        // Broad green return from the foliage below, warm interreflection
        // inside the floral tube, cooler sky at the free translucent edges.
        float down = max(0.,-(normal * mat3(viewMatrix)).y);
        vec3 leaf = down*down*diffuseColor.rgb*vec3(.048,.113,.069)*(.4+brightness);
        vec3 bounce = heart*diffuseColor.rgb*vec3(.58,.242,.053)*(.48+.82*lamp+.53*sunset);
        vec3 milk = diffuseColor.rgb*scatter*(.021+.049*(1.-filterColor))*(.79+.31*wet);
        vec3 sheen = edge*ambient*(.17+.39*wet)+(.044+.082*wet)*lip*through*filterColor;
        vec3 lit = outgoingLight*vec3(1.03,1.06,1.115) + transmission + milk + sheen + leaf;
        lit *= .72+.28*pass;
        outgoingLight = lit*(1.-press*vec3(.32,.31,.27)) + (bounce+bleed)*(1.-.26*press);
        // Roll over the white shoulder in luminance so fine veins retain
        // their contrast even when a pale petal is lit from both sides.
        float y = dot(outgoingLight,vec3(.2126,.7152,.0722));
        float excess = max(0.,y-.43);
        outgoingLight *= (1. + .43*excess)/(1. + .84*excess);
        diffuseColor.a = 1. - clamp(.125*filterColor.g*(.28+.64*lip+.27*length(through)),.009,.155)*(1.-press);
        #include <opaque_fragment>
      `
        )
    dew.shade(shader)
  }
  return material
}
