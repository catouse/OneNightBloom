import * as T from 'three'
import { skyTone } from './courtyard.js'
import { dewPass } from './droplets.js'
import { MICRO_CASTERS } from './geometry.js'
import { lens, prefilter, iris } from './lens.js'
import { smooth, V } from './simulation.js'

const quadVertex = /* glsl */ `
varying vec2 st;
void main() {
  st = uv;
  gl_Position = vec4(position.xy, 1., 1.);
}
`
function quad(uniforms, fragmentShader) {
  const obj = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms,
      vertexShader: quadVertex,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    })
  )
  obj.frustumCulled = false
  return obj
}

export function lighting(scene, field, canopy) {
  const sky = quad(
    {
      ...field,
      aspect: { value: 1 },
      shift: { value: new T.Vector2() },
    },
    skyTone +
      /* glsl */ `
    uniform float aspect;
    uniform vec2 shift;
    varying vec2 st;
    void main() {
      vec2 coords = (st - .5) * min(vec2(1.), vec2(aspect/1.777,1.777/aspect));
      vec3 rgb = texture2D(garden, coords * .91 + .5 + shift).rgb;
      gl_FragColor = vec4(yard(rgb,st.y), 1.);
    }
  `
  )
  sky.renderOrder = -100
  scene.add(sky)
  // A distant, wide projector lets the same overhead leaf shadows cross
  // flowers, moth and garden. Move its footprint, keeping its direction fixed.
  const key = new T.SpotLight(0xfff5e1, 2.1, 0, Math.atan(28 / 104), 0.17, 0)
  key.map = canopy
  key.castShadow = true
  const shadow = key.shadow
  shadow.mapSize.set(2048, 2048)
  Object.assign(shadow.camera, { near: 55, far: 155 })
  shadow.camera.updateProjectionMatrix()
  shadow.normalBias = 0.031
  shadow.bias = -0.00029
  shadow.radius = 6.5
  shadow.intensity = 0.89
  const rim = new T.DirectionalLight(0x99dcff, 2.82)
  // A second light-space depth map lets the backlight pass between filaments.
  rim.target.position.set(2, -1, -5)
  rim.position.copy(rim.target.position).addScaledVector(field.rimDir.value, 39)
  rim.castShadow = true
  rim.shadow.mapSize.set(1536, 1536)
  Object.assign(rim.shadow.camera, { left: -23, right: 23, top: 19, bottom: -19, near: 8, far: 76 })
  rim.shadow.camera.updateProjectionMatrix()
  rim.shadow.normalBias = 0.023
  rim.shadow.bias = -0.00032
  rim.shadow.radius = 4.9
  rim.shadow.intensity = 0.78
  // Project one centimetre of separation into each light's depth map.
  // The spot's perspective divide is evaluated per receiver in the shader.
  const { near, far } = shadow.camera
  field.shadowDepth.value.set((near * far) / (far - near), 1 / (rim.shadow.camera.far - rim.shadow.camera.near))
  const fill = new T.HemisphereLight(0xadcfff, 0x8aa882, 0.84)
  const reflector = new T.DirectionalLight(0xffbd81, 0.45)
  reflector.position.copy(field.lampDir.value)
  scene.add(rim, rim.target, key, key.target, fill, reflector)
  const cool = new T.Color(0xc9e2ff),
    warm = new T.Color(0xffc78d)
  const blue = new T.Color(0xaacdff),
    amber = new T.Color(0xffe0b4)
  const chlorophyll = new T.Color(0x93c58a),
    gold = new T.Color(0xffad52)
  const forward = V()
  return (camera, env, t) => {
    const uniforms = sky.material.uniforms
    camera.getWorldDirection(forward)
    uniforms.shift.value.set(forward.x * 0.056, forward.y * 0.046)
    uniforms.aspect.value = camera.aspect
    field.brightness.value = env.brightness
    field.sunset.value = env.sunset
    field.lamp.value = env.lamp
    const drift =
      0.74 * Math.sin(0.26 * t) + 0.37 * Math.sin(0.54 * t) + 2.04 * env.wind + 0.62 * (env.idle?.sway ?? 0)
    key.target.position.set(-1.8 + drift, 0.43 * Math.cos(0.57 * t), -3.5 + 0.63 * drift + 0.82 * env.gust)
    key.position.copy(key.target.position).addScaledVector(field.moonDir.value, 104)
    key.color.copy(cool).lerp(warm, env.sunset)
    key.intensity = 1.78 + 3.9 * env.brightness
    reflector.intensity = 0.08 + 1.46 * env.lamp
    fill.color.copy(blue).lerp(amber, env.sunset)
    fill.intensity = 0.4 + env.brightness * 0.64
    rim.color.copy(blue).lerp(warm, env.sunset * 0.66)
    rim.intensity = 2.58 - 0.98 * env.sunset
    field.moon.value.copy(key.color).multiplyScalar(key.intensity)
    field.rimGlow.value.copy(rim.color).multiplyScalar(rim.intensity)
    field.lantern.value.copy(reflector.color).multiplyScalar(reflector.intensity)
    field.foliage.value
      .copy(field.moon.value)
      .add(field.lantern.value)
      .lerp(field.rimGlow.value, 0.27)
      .multiply(chlorophyll)
      .multiplyScalar(0.093)
    field.throat.value
      .copy(field.moon.value)
      .lerp(field.lantern.value, 0.68)
      .lerp(field.rimGlow.value, 0.15)
      .multiply(gold)
      .multiplyScalar(0.7)
    fill.groundColor.copy(field.foliage.value).multiplyScalar(2.2)
  }
}

// The garden shadow bias alone is larger than a grain. Restrict this
// second projection to the focal volume and the moving micro-geometry.
export function contactShadows(field) {
  const size = 768
  const target = new T.WebGLRenderTarget(size, size, {
    depthTexture: new T.DepthTexture(size, size),
    format: T.RedFormat,
  })
  const depthOnly = new T.MeshBasicMaterial({ colorWrite: false, side: T.DoubleSide })
  const light = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 1.01)
  light.layers.set(MICRO_CASTERS)
  const center = V()
  const uniforms = {
    nearShadow: { value: target.depthTexture },
    toLight: { value: new T.Matrix4() },
    shadowSpan: { value: 1 },
    shadowWeight: { value: 0 },
  }
  function draw(renderer, scene, camera, focus) {
    const scale = focus / camera.zoom
    uniforms.shadowWeight.value = smooth(2.55, 1.18, scale)
    if (!uniforms.shadowWeight.value) return
    const span = Math.max(0.36, scale * 1.14)
    uniforms.shadowSpan.value = span
    center.set(0, 0, -focus).applyMatrix4(camera.matrixWorld)
    // Reject the back of a hovering thorax before resolving the fine
    // hairs below it. Its much broader shadow is already in the key map.
    light.position.copy(center).addScaledVector(field.moonDir.value, 0.124)
    light.lookAt(center)
    light.zoom = 2 / span
    light.updateProjectionMatrix()
    light.updateMatrixWorld()
    uniforms.toLight.value
      .multiplyMatrices(light.projectionMatrix, light.matrixWorldInverse)
      .multiply(camera.matrixWorld)
      .multiply(camera.projectionMatrixInverse)
    const previous = scene.overrideMaterial
    const shadows = renderer.shadowMap.enabled
    scene.overrideMaterial = depthOnly
    renderer.shadowMap.enabled = false
    try {
      renderer.setRenderTarget(target)
      renderer.clearDepth()
      renderer.render(scene, light)
    } finally {
      renderer.shadowMap.enabled = shadows
      scene.overrideMaterial = previous
    }
  }
  return { uniforms, draw }
}

// Downsample highlights first. The mip chain supplies a broad, soft photographic halo.
const highlights = /* glsl */ `
uniform sampler2D beauty;
uniform vec2 viewport;
varying vec2 st;
void main(){
  vec2 e=1.22/viewport;
  vec3 c=(texture2D(beauty,st+e).rgb+texture2D(beauty,st-e).rgb
        +texture2D(beauty,st+vec2(e.x,-e.y)).rgb+texture2D(beauty,st+vec2(-e.x,e.y)).rgb)*.25;
  float power=smoothstep(.28,1.21,max(c.r,max(c.b,c.g)));
  gl_FragColor=vec4(c*power,1.);
}
`

const optical =
  lens +
  /* glsl */ `
uniform sampler2D glare, defocused;
uniform float frame;
vec3 rolloff(vec3 x) {
  vec3 bright = max(x-.62,0.);
  return min(x,vec3(.62)) + .395 * (1. - exp(-bright*2.53));
}
void main() {
  float z = distanceAt(st);
  vec2 texel = 1. / viewport;
  float farBack = step(clipping.y * .995, z);
  float r = radius * abs(circle(z));
  float noise = random(gl_FragCoord.xy);
  // Compare neighbours to the local tangent plane. A sloping sheet in
  // focus otherwise darkens itself in the pattern of the sampling kernel.
  vec2 gradient=vec2(dFdx(z),dFdy(z));
  gradient*=1.-smoothstep(.002,.009,length(gradient)/z);
  vec3 color = radiance(st,z);
  vec2 field = st-.5;
  vec2 shift = texel*field*dot(field,field)*1.91;
  // Fractional-pixel lateral dispersion is smallest near the optical axis.
  if(r<2.8 && dot(field,field)>.02) {
    color.r = radiance(st+shift,z).r;
    color.b = radiance(st-shift,z).b;
  }
  if (r < 2.8 && farBack < .5) {
    float angle = noise*6.283;
    mat2 rotation = mat2(-.73737, .67549, -.67549, -.73737);
    vec2 offset = vec2(cos(angle),sin(angle));
    color *= microShadow(st,z,angle);
    float occlusion = 0.;
    // Only micro-shadows within the focal plane; avoid dark halos at silhouettes.
    float unit = z * .03;
    float along = .9;
    for(int i=0;i<10;i++) {
      vec2 stepPx=offset*along*viewport.y/850.;
      float delta = (z+dot(gradient,stepPx)-distanceAt(st+stepPx*texel))/unit;
      occlusion += smoothstep(.015, .18, delta) * (1. - smoothstep(.22,1.15,delta));
      offset = rotation * offset;
      along += 1.08;
    }
    color *= 1. - .069 * occlusion;
  }
  // A small tent filter joins neighbouring aperture samples without
  // downsampling fine detail in the plane of focus.
  vec4 blur = texture2D(defocused,st);
  if(r>.57 || blur.a>.009){
    vec2 k = texel * 1.28;
    blur = .4*blur + .15*(texture2D(defocused,st+k)+texture2D(defocused,st-k)
                + texture2D(defocused,st+vec2(k.x,-k.y))+texture2D(defocused,st+vec2(-k.x,k.y)));
    color = mix(color,blur.rgb,max(smoothstep(.57,2.8,r),smoothstep(.014,.29,blur.a)));
  }
  float vignette = smoothstep(.18,.78,length(field));
  color *= 1. - .57*vignette;
  float value = dot(color,vec3(.22,.7,.08));
  color = mix(vec3(value),color,1.1);
  color = max(color, vec3(0.));
  color *= mix(vec3(.8,1.035,1.04),vec3(1.065,1.04,1.),smoothstep(.005,.56,value));
  vec3 halo = textureLod(glare,st,1.03).rgb*.061 + textureLod(glare,st,2.52).rgb*.048
            + textureLod(glare,st,3.92).rgb*vec3(.029,.019,.014);
  color = rolloff(color + halo);
  color = max(vec3(.0004,.0015,.002),color*1.024-.0028);
  gl_FragColor = vec4(color, 1.);
  #include <colorspace_fragment>
  // Fine luminance grain, stable at rest and on an exact replay.
  vec2 site = gl_FragCoord.xy + vec2(37.,-19.)*mod(frame,97.);
  float emulsion = random(site) + random(site.yx*1.634+13.2) - 1.;
  gl_FragColor.rgb += emulsion*mix(.015,.007,smoothstep(.01,.67,value));
}
`

export function createOptics(canvas, field) {
  const renderer = new T.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.autoClear = false
  const type = renderer.extensions.has('EXT_color_buffer_float') ? T.HalfFloatType : T.UnsignedByteType
  const rt = new T.WebGLRenderTarget(2, 2, { type, depthTexture: new T.DepthTexture(2, 2) })
  const haze = new T.WebGLRenderTarget(2, 2, {
    type,
    depthBuffer: false,
    minFilter: T.LinearMipmapLinearFilter,
    generateMipmaps: true,
  })
  const half = new T.WebGLRenderTarget(2, 2, { type, depthBuffer: false, count: 3 })
  const [, nearLayer, disks] = half.textures
  disks.type = T.UnsignedByteType
  disks.format = T.RGFormat
  const bokeh = new T.WebGLRenderTarget(2, 2, { type, depthBuffer: false })
  const viewport = new T.Vector2()
  const dew = dewPass(field)
  const contacts = contactShadows(field)
  const uniforms = {
    ...contacts.uniforms,
    viewport: { value: viewport },
    glare: { value: haze.texture },
    beauty: { value: rt.texture },
    depth: { value: rt.depthTexture },
    clipping: { value: new T.Vector2() },
    focus: { value: 46 },
    inFocus: { value: 5 },
    aperture: { value: 3.6 },
    frame: { value: 0 },
    radius: { value: 14 },
    defocused: { value: bokeh.texture },
  }
  const bright = quad({ viewport: uniforms.viewport, beauty: uniforms.beauty }, highlights)
  const reduce = quad(uniforms, prefilter)
  const blur = quad(
    {
      viewport: uniforms.viewport,
      radius: uniforms.radius,
      aperture: uniforms.aperture,
      prepared: { value: half.texture },
      nearLayer: { value: nearLayer },
      disks: { value: disks },
    },
    iris
  )
  const post = quad(uniforms, optical)
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const capture = dew.drops.material.uniforms.previous
  function prepare(scene, camera, trails) {
    // Queue the close-up variants together, with the same linear target
    // as the beauty pass. Three defers uniform reflection until first use,
    // which otherwise stalls the move past the wing fringe and papillae.
    renderer.setRenderTarget(rt)
    renderer.compile(scene, camera)
    renderer.compile(trails, camera)
    for (const program of renderer.info.programs) program.getUniforms()
    renderer.setRenderTarget(null)
  }
  function resize(w, h, budget = 2400000) {
    const pixelRatio = Math.min(Math.max(1.2, window.devicePixelRatio), 2, Math.sqrt(budget / (w * h)))
    viewport.set(Math.round(w * pixelRatio), Math.round(h * pixelRatio))
    renderer.setSize(viewport.x, viewport.y, false)
    rt.setSize(viewport.x, viewport.y)
    half.setSize(Math.ceil(viewport.x / 2), Math.ceil(viewport.y / 2))
    // Only the defocused image can be sampled more coarsely on dense
    // displays. Keep both source layers and the sharp plane at full fidelity.
    const pitch = Math.max(2, Math.min(3, Math.min(viewport.x, viewport.y) / 416))
    bokeh.setSize(Math.ceil(viewport.x / pitch), Math.ceil(viewport.y / pitch))
    haze.setSize(Math.max(2, Math.ceil(viewport.x / 5)), Math.max(2, Math.ceil(viewport.y / 5)))
    capture.value?.dispose()
    capture.value = new T.FramebufferTexture(viewport.x, viewport.y)
    capture.value.type = type
    capture.value.minFilter = capture.value.magFilter = T.LinearFilter
  }
  function draw(scene, camera, focus, spread, t, trails) {
    uniforms.clipping.value.set(camera.near, camera.far)
    uniforms.focus.value = focus
    uniforms.inFocus.value = spread
    uniforms.frame.value = Math.floor(t * 24)
    const macro = smooth(31, 2, focus / Math.max(1, camera.zoom))
    const scale = Math.min(viewport.x, viewport.y)
    uniforms.radius.value = Math.max(4, scale * (0.0104 + macro * 0.013) * Math.sqrt(Math.max(1, camera.zoom)))
    uniforms.aperture.value = 2.12 + macro * (1.45 + 0.88 * smooth(1.13, 2.05, camera.zoom))
    // Use this exposure's pixel pitch and defocus for fine strands before
    // reducing the image. The shadow and picking passes keep their true size.
    field.sensor.value.set(viewport.y, focus, 0.47 * spread, uniforms.radius.value * uniforms.aperture.value)
    contacts.draw(renderer, scene, camera, focus)
    renderer.setRenderTarget(rt)
    renderer.clear()
    renderer.render(scene, camera)
    if (dew.drops.count || trails) {
      renderer.copyFramebufferToTexture(capture.value)
      if (trails) renderer.render(trails, camera)
      if (dew.drops.count) {
        dew.drops.instanceMatrix.needsUpdate = true
        renderer.render(dew.drops, camera)
      }
    }
    renderer.setRenderTarget(haze)
    renderer.render(bright, flat)
    renderer.setRenderTarget(half)
    renderer.render(reduce, flat)
    renderer.setRenderTarget(bokeh)
    renderer.render(blur, flat)
    renderer.setRenderTarget(null)
    renderer.render(post, flat)
  }
  return { renderer, draw, prepare, resize, dew, capture }
}
