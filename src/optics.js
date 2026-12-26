import * as T from 'three'
import { instance } from './geometry.js'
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

export function lighting(scene, garden) {
  const sky = quad(
    {
      image: { value: garden },
      aspect: { value: 1 },
      shift: { value: new T.Vector2() },
      brightness: { value: 0.4 },
      sunset: { value: 0.1 },
    },
    /* glsl */ `
    uniform sampler2D image;
    uniform float aspect, sunset, brightness;
    uniform vec2 shift;
    varying vec2 st;
    void main() {
      vec2 coords = (st - .5) * min(vec2(1.), vec2(aspect/1.777,1.777/aspect));
      vec3 rgb = texture2D(image, coords * .91 + .5 + shift).rgb;
      float haze = smoothstep(.22,.93,st.y) * .26 + .014;
      rgb = mix(rgb * vec3(.76, .89, .97), rgb * vec3(2.,1.05,.55) + haze * vec3(.245,.079,.017), sunset*sunset);
      rgb *= .44 + 1.29*brightness;
      gl_FragColor = vec4(rgb, 1.);
    }
  `
  )
  sky.renderOrder = -100
  scene.add(sky)
  const key = new T.DirectionalLight(0xfff5e1, 2.1)
  key.position.set(-13, 27, 17)
  key.target.position.set(0, 0, -3)
  key.castShadow = true
  const shadow = key.shadow
  shadow.mapSize.set(2048, 2048)
  Object.assign(shadow.camera, { left: -23, right: 23, top: 23, bottom: -23, near: 3, far: 75 })
  shadow.camera.updateProjectionMatrix()
  shadow.normalBias = 0.031
  shadow.bias = -0.00029
  shadow.radius = 4.5
  shadow.intensity = 0.75
  const rim = new T.DirectionalLight(0x99dcff, 2.82)
  // A second light-space depth map lets the backlight pass between filaments.
  rim.target.position.set(2, -1, -5)
  rim.position.set(17, 19, -35)
  rim.castShadow = true
  rim.shadow.mapSize.set(1536, 1536)
  Object.assign(rim.shadow.camera, { left: -23, right: 23, top: 19, bottom: -19, near: 8, far: 76 })
  rim.shadow.camera.updateProjectionMatrix()
  rim.shadow.normalBias = 0.023
  rim.shadow.bias = -0.00032
  rim.shadow.radius = 3.2
  rim.shadow.intensity = 0.74
  const fill = new T.HemisphereLight(0x9acbff, 0xd8c6af, 0.84)
  const reflector = new T.DirectionalLight(0xffe0b3, 0.45)
  reflector.position.set(7, 1, 6)
  const macro = new T.DirectionalLight(0xfff4da, 0)
  scene.add(rim, rim.target, key, key.target, fill, reflector, macro)
  const cool = new T.Color(0xf3f8ff),
    warm = new T.Color(0xffc184)
  const forward = V()
  return (camera, env, focus) => {
    const uniforms = sky.material.uniforms
    camera.getWorldDirection(forward)
    uniforms.shift.value.set(forward.x * 0.056, forward.y * 0.046)
    uniforms.aspect.value = camera.aspect
    uniforms.brightness.value = env.brightness
    uniforms.sunset.value = env.sunset
    macro.position
      .copy(forward)
      .negate()
      .add(V(-0.32, -0.18, 0.12))
    macro.intensity = (1 - smooth(1.4, 13, focus)) * (0.98 + env.brightness * 0.68)
    key.color.copy(cool).lerp(warm, env.sunset)
    key.intensity = 1.01 + 3.63 * env.brightness
    reflector.intensity = 0.24 + env.lamp * 0.52
    fill.intensity = 0.4 + env.brightness * 0.82
    rim.intensity = 2.71 - env.sunset
  }
}

// Each quad bounds a wetting drop. Intersect its ellipsoid per pixel so that a
// millimetre-wide droplet keeps the same smooth contour at macro magnification.
function dewPass(garden) {
  const material = new T.ShaderMaterial({
    uniforms: { previous: { value: null }, garden: { value: garden } },
    vertexShader: /* glsl */ `
      varying vec3 axis, offset, ray;
      varying float radius, shape, flying;
      void main() {
        radius = length(instanceMatrix[0].xyz);
        if (radius <= 0.) { gl_Position=vec4(2.,2.,2.,1.); return; }
        axis = normalize(normalMatrix * instanceMatrix[1].xyz);
        shape = length(instanceMatrix[1].xyz) / radius;
        flying = step(1.5, length(instanceMatrix[2].xyz) / radius);
        offset = position * 1.46;
        ray = (modelViewMatrix * instanceMatrix[3]).xyz + radius * offset;
        gl_Position = projectionMatrix * vec4(ray,1.);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D previous, garden;
      uniform mat4 projectionMatrix;
      varying vec3 axis, offset, ray;
      varying float radius, shape, flying;
      void main() {
        vec3 D=normalize(ray);
        float s=1./(shape*shape)-1.;
        float u=dot(D,axis), v=dot(offset,axis);
        float a=1.+s*u*u, b=dot(offset,D)+s*u*v, c=dot(offset,offset)+s*v*v-1.;
        float det=b*b-a*c;
        float small=smoothstep(.04,.31,length(fwidth(offset.xy)));
        if(det<0.) discard;
        float t=(-b-sqrt(det))/a;
        vec3 surface=ray+D*(t*radius);
        vec4 clip=projectionMatrix*vec4(surface,1.);
        gl_FragDepth=.5+.5*clip.z/clip.w;
        vec3 p=offset+D*t;
        vec3 N=normalize(p+axis*s*dot(p,axis));
        float nd=clamp(dot(-D,N),0.,1.);

        // Refract the ray into water, then reproject its hit on the supporting leaf.
        vec3 inside=refract(D,N,1./1.333);
        float depth=clamp((dot(p,axis)+.43)/max(.18,-dot(inside,axis)),0.,2.2);
        vec3 through = surface + inside * depth * radius;
        if (flying > .5) {
          // A falling bead has two air/water interfaces and inverts the garden.
          vec3 farSide = p - 2.*dot(p,inside)*inside;
          vec3 exitRay = refract(inside, -normalize(farSide), 1.333);
          through = surface + radius * (farSide - p + exitRay*4.);
        }
        vec4 hit=projectionMatrix*vec4(through,1.);
        vec3 base=texture2D(previous,.5+.5*hit.xy/hit.w).rgb;
        vec3 reflection=reflect(D,N)*mat3(viewMatrix);
        vec3 canopy=texture2D(garden,.5+reflection.xy*vec2(-.47,.48)).rgb;
        float fresnel=.023+.91*pow(1.-nd,4.);
        float sun=pow(max(dot(reflection,normalize(vec3(-.55,.74,.46))),0.),mix(155.,14.,small));
        float sky=smoothstep(-.04,.85,reflection.y);
        vec3 reflected=canopy*(1.+sky*2.74)+vec3(.035,.069,.10)*sky*(1.+small*5.);
        float caustic=pow(max(0.,dot(N,normalize(vec3(.38,-.76,.47)))),12.);
        caustic*=.1+exp(-95.*(nd-.47)*(nd-.47));
        vec3 glass=base*vec3(.91,1.035,1.03)*(.14+.92*nd)+reflected*.065;
        float rim = pow(max(dot(reflection,normalize(vec3(.35,.58,-.74))),0.),mix(93.,10.,small));
        float meniscus = smoothstep(-.45,-.04,dot(p,axis));
        glass *= mix(.67,1.,max(meniscus,flying));
        float bevel = pow(max(0., 1.-abs(nd-.36)*3.4),2.);
        glass *= 1.-bevel*.27;
        vec3 color=mix(glass,reflected,fresnel)+vec3(.79,.95,1.)*(sun*3.8+caustic*.63);
        color+=vec3(.48,.72,1.)*rim*1.18 + caustic*base*.33*(1.-flying);
        gl_FragColor = vec4(color,1.);
      }
    `,
  })
  const contacts = [new T.Vector4(0, 0, 0, 0), new T.Vector4(0, 0, 0, 0)]
  const drops = new T.InstancedMesh(new T.PlaneGeometry(2, 2), material, 1000)
  drops.frustumCulled = false
  drops.count = 0
  return {
    drops,
    reserve: () => drops.count++,
    // Shade the receiving surface itself so the footprint follows its relief
    // and never introduces a second silhouette in the depth-of-field pass.
    shade(shader) {
      shader.uniforms.contactDrops = { value: contacts }
      shader.vertexShader =
        'varying vec3 vWetPoint;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vWetPoint = (modelMatrix * vec4(position,1.)).xyz;'
        )
      shader.fragmentShader =
        'uniform vec4 contactDrops[2]; varying vec3 vWetPoint;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        for(int j=0; j<2; ++j) {
          vec4 bead = contactDrops[j];
          if (bead.w<=0.) continue;
          vec3 d = (vWetPoint-bead.xyz)/bead.w;
          vec3 lateral = d+vec3(-.23,.26,.16);
          float footprint = 1. - smoothstep(.65,1.59,length(lateral));
          float caustic = 1. - smoothstep(.0,.26,abs(length(lateral)-1.11));
          outgoingLight *= 1. - vec3(.41,.34,.32) * footprint;
          outgoingLight += vec3(.09,.11,.13) * caustic * max(0.,-d.y) * footprint;
        }
        #include <opaque_fragment>
      `
        )
    },
    put(id, pos, radius, normal, stretch = 0.83, flying = false, index) {
      if (index !== undefined) contacts[index].set(pos.x, pos.y, pos.z, radius)
      const width = stretch === 0.83 ? radius : radius * Math.cbrt(0.83 / stretch)
      instance(drops, id, pos, width, width * stretch, flying ? width * 2 : width, normal)
    },
  }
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
  vec3 color = radiance(st,z);
  if (r < 2.8 && farBack < .5) {
    float angle = noise*6.283;
    mat2 rotation = mat2(-.73737, .67549, -.67549, -.73737);
    vec2 offset = vec2(cos(angle),sin(angle));
    float occlusion = 0.;
    // Only micro-shadows within the focal plane; avoid dark halos at silhouettes.
    float unit = z * .03;
    float along = .9;
    for(int i=0;i<10;i++) {
      float delta = (z - distanceAt(st + offset * texel * along * viewport.y/850.))/unit;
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
  float vignette = smoothstep(.18,.78,length(st - vec2(.5,.5)));
  color *= 1. - .57*vignette;
  float value = dot(color,vec3(.22,.7,.08));
  color = mix(vec3(value),color,1.1);
  color = max(color, vec3(0.));
  color *= mix(vec3(.8,1.035,1.04),vec3(1.065,1.04,1.),smoothstep(.005,.56,value));
  vec3 halo = textureLod(glare,st,1.32).rgb*.078 + textureLod(glare,st,2.71).rgb*.087;
  color = rolloff(color + halo);
  color = max(vec3(.0004,.0015,.002),color*1.024-.0028);
  gl_FragColor = vec4(color, 1.);
  #include <colorspace_fragment>
  gl_FragColor.rgb += (noise-.5) * .013;
}
`

export function createOptics(canvas, garden) {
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
  const half = new T.WebGLRenderTarget(2, 2, { type, depthBuffer: false })
  const bokeh = half.clone()
  const viewport = new T.Vector2()
  const dew = dewPass(garden)
  const uniforms = {
    viewport: { value: viewport },
    glare: { value: haze.texture },
    beauty: { value: rt.texture },
    depth: { value: rt.depthTexture },
    clipping: { value: new T.Vector2() },
    focus: { value: 46 },
    inFocus: { value: 5 },
    aperture: { value: 3.6 },
    radius: { value: 14 },
    defocused: { value: bokeh.texture },
  }
  const bright = quad({ viewport: uniforms.viewport, beauty: uniforms.beauty }, highlights)
  const reduce = quad(uniforms, prefilter)
  const blur = quad(
    { viewport: uniforms.viewport, radius: uniforms.radius, prepared: { value: half.texture } },
    iris
  )
  const post = quad(uniforms, optical)
  const flat = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const capture = dew.drops.material.uniforms.previous
  function resize(w, h, budget = 2400000) {
    const pixelRatio = Math.min(Math.max(1.2, window.devicePixelRatio), 2, Math.sqrt(budget / (w * h)))
    viewport.set(Math.round(w * pixelRatio), Math.round(h * pixelRatio))
    renderer.setSize(viewport.x, viewport.y, false)
    rt.setSize(viewport.x, viewport.y)
    half.setSize(Math.ceil(viewport.x / 2), Math.ceil(viewport.y / 2))
    bokeh.setSize(half.width, half.height)
    haze.setSize(Math.max(2, Math.ceil(viewport.x / 5)), Math.max(2, Math.ceil(viewport.y / 5)))
    capture.value?.dispose()
    capture.value = new T.FramebufferTexture(viewport.x, viewport.y)
    capture.value.type = type
    capture.value.minFilter = capture.value.magFilter = T.LinearFilter
  }
  function draw(scene, camera, focus, spread) {
    uniforms.clipping.value.set(camera.near, camera.far)
    uniforms.focus.value = focus
    uniforms.inFocus.value = spread
    const macro = smooth(31, 2, focus / Math.max(1, camera.zoom))
    const scale = Math.min(viewport.x, viewport.y)
    uniforms.radius.value = Math.max(4, scale * (0.0104 + macro * 0.013) * Math.sqrt(Math.max(1, camera.zoom)))
    uniforms.aperture.value = 2.12 + 1.45 * macro
    renderer.setRenderTarget(rt)
    renderer.clear()
    renderer.render(scene, camera)
    if (dew.drops.count) {
      dew.drops.instanceMatrix.needsUpdate = true
      renderer.copyFramebufferToTexture(capture.value)
      renderer.render(dew.drops, camera)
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
  return { renderer, draw, resize, dew }
}
