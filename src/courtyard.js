import * as T from 'three'
import { random, V, TAU } from './anatomy.js'

// One light field in world space. A change of subject or magnification must
// not move the moon or change the colour of a reflection.
export function courtyard(plate) {
  return {
    garden: { value: plate },
    sunset: { value: 0 },
    brightness: { value: 0 },
    lamp: { value: 0 },
    moonDir: { value: V(-20, 27, 16).normalize() },
    rimDir: { value: V(15, 20, -30).normalize() },
    lampDir: { value: V(9, 2.1, 5).normalize() },
    moon: { value: new T.Color() },
    rimGlow: { value: new T.Color() },
    lantern: { value: new T.Color() },
    foliage: { value: new T.Color() },
    throat: { value: new T.Color() },
    shadowDepth: { value: new T.Vector2() },
    sensor: { value: new T.Vector4() },
  }
}

// Project soft clusters cut from the actual leaf through the key light.
// Preblur the canopy once rather than drawing another layer of shadow casters.
export function overhang(leaf) {
  const canvas = (size) => {
    const c = document.createElement('canvas')
    c.width = c.height = size
    return c.getContext('2d')
  }
  const blade = canvas(192)
  blade.drawImage(leaf.image, 0, 0, 192, 192)
  blade.globalCompositeOperation = 'source-in'
  blade.fillStyle = '#294337'
  blade.fillRect(0, 0, 192, 192)
  const mask = canvas(768)
  mask.fillStyle = '#fff'
  mask.fillRect(0, 0, 768, 768)
  const rng = random(2276)
  for (let i = 0; i < 34; i++) {
    const x = 768 * rng(),
      y = 768 * rng(),
      a = rng() * TAU
    for (let j = -3; j <= 3; j++) {
      mask.save()
      mask.translate(x, y)
      mask.rotate(a + j * 0.41 + 0.27 * rng())
      const width = 37 + 43 * rng(),
        length = 80 + 104 * rng()
      mask.globalAlpha = 0.43 + 0.28 * rng()
      mask.drawImage(blade.canvas, -width / 2, -length, width, length)
      mask.restore()
    }
  }
  const projection = canvas(768)
  projection.fillStyle = '#fff'
  projection.fillRect(0, 0, 768, 768)
  projection.filter = 'blur(6px)'
  projection.drawImage(mask.canvas, 0, 0)
  return new T.CanvasTexture(projection.canvas)
}

export const skyTone = /* glsl */ `
  uniform sampler2D garden;
  uniform float sunset, brightness, lamp;
  vec3 yard(vec3 rgb, float y){
    float haze = smoothstep(.22,.93,y)*.26 + .014;
    vec3 dusk=rgb*vec3(2.,1.05,.55)+haze*vec3(.245,.079,.017);
    vec3 night=rgb*vec3(.73,.89,1.01);
    return mix(night,dusk,sunset*sunset)*(.51+1.07*brightness);
  }
`

export const reflectedGarden =
  skyTone +
  /* glsl */ `
  uniform vec3 moonDir, rimDir, lampDir, moon, rimGlow, lantern;
  vec3 gardenReflection(vec3 dir, float lod){
    vec2 coords = .5 + dir.xy*vec2(-.477,.483);
    vec3 trees=yard(textureLod(garden,coords,lod).rgb,coords.y);
    float sky=smoothstep(-.12,.94,dir.y);
    vec3 lower=mix(vec3(.014,.039,.019), vec3(.052,.102,.158),sky);
    return trees*(1.17+1.63*sky)+lower*(.5+1.74*brightness);
  }
  vec3 glints(vec3 dir,float sharpness){
    // Two radii: the bright core of the source and the much wider
    // skylight around it. Wet leaves and water see the same highlight.
    float key=pow(max(0.,dot(dir,moonDir)),sharpness*.27);
    float rim=pow(max(0.,dot(dir,rimDir)),sharpness*.16);
    float light=pow(max(0.,dot(dir,lampDir)),sharpness*1.37);
    return moon*key*(.11+.78*key*key*key) + rimGlow*rim*(.086+.52*rim*rim*rim) + lantern*light*1.92;
  }
`

export function wetSurface(shader, field) {
  Object.assign(shader.uniforms, field)
  shader.fragmentShader =
    reflectedGarden +
    shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      vec3 sight=normalize(vViewPosition);
      vec3 reflected=reflect(-sight,normal)*mat3(viewMatrix);
      float grazing=pow(1.-clamp(dot(sight,normal),0.,1.),4.);
      float wetness=1.-smoothstep(.21,.56,roughnessFactor);
      outgoingLight+=wetness*((.056+.55*grazing)*gardenReflection(reflected,2.6)
        + (.082+.15*grazing)*glints(reflected,92.));
      #include <opaque_fragment>
    `
    )
}
