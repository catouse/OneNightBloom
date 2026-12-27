import * as T from 'three'
import { GRAINS } from './anatomy.js'
import { pollenPoint } from './pollen.js'

// Integrate the lit image along the projected path before the lens defocuses
// it. Reuse the refraction capture and the scene's depth test. No history
// colour is ever accumulated across cuts or after a pause.
const vertexShader = /* glsl */ `
  uniform mat4 pastModel;
  uniform vec2 viewport;
  uniform float exposure;
  varying vec2 travel;
  #ifdef USE_INSTANCING
    attribute vec3 velocity;
    varying vec2 offset;
    varying float radius;
  #else
    attribute vec3 previous;
  #endif
  void main() {
    #ifdef USE_INSTANCING
      vec4 centre = instanceMatrix[3];
      vec4 view = modelViewMatrix*centre;
      float r = instanceMatrix[0].x;
      vec4 past = projectionMatrix*(modelViewMatrix*(centre-vec4(velocity*exposure,0.)));
      vec4 current = projectionMatrix*view;
      radius = .5*viewport.y*projectionMatrix[1][1]*r/max(.0001,-view.z);
    #else
      vec4 past = projectionMatrix*(viewMatrix*(pastModel*vec4(previous,1.)));
      vec4 current = projectionMatrix*(modelViewMatrix*vec4(position,1.));
    #endif
    travel=.5*viewport*(current.xy/max(.0001,current.w)-past.xy/max(.0001,past.w));
    #ifdef USE_INSTANCING
      travel*=min(1.,min(13.,radius*.91)/max(.001,length(travel)));
      // Include the thin leading and trailing rims of a falling grain.
      offset=position.xy*(radius*1.14+.5*abs(travel));
      gl_Position=projectionMatrix*(view+vec4(0.,0.,1.1*r,0.));
      gl_Position.xy+=offset*(2./viewport)*gl_Position.w;
    #else
      travel*=exposure;
      travel*=min(1.,7./max(.001,length(travel)));
      gl_Position=current;
    #endif
  }
`

const fragmentShader = /* glsl */ `
  uniform sampler2D source;
  uniform vec2 viewport;
  varying vec2 travel;
  #ifdef USE_INSTANCING
    varying vec2 offset;
    varying float radius;
  #endif
  void main() {
    float speed=length(travel);
    if(speed<.46) discard;
    float amount=smoothstep(.46,1.6,speed);
    #ifdef USE_INSTANCING
      float t=clamp(dot(offset,travel)/(speed*speed),-.5,.5);
      amount*=1.-smoothstep(.85*radius,1.14*radius,length(offset-t*travel));
    #endif
    vec2 uv=gl_FragCoord.xy/viewport;
    vec2 path=travel/viewport;
    vec3 sum=vec3(0.);
    for(int i=-3; i<=3; ++i) sum+=texture2D(source,uv+path*(float(i)/7.)).rgb;
    gl_FragColor=vec4(mix(texture2D(source,uv).rgb,sum/7.,amount),1.);
  }
`

export function shutter(flowers, source) {
  const layer = new T.Scene()
  const viewport = { value: new T.Vector2() }
  function material() {
    return new T.ShaderMaterial({
      uniforms: { source, viewport, pastModel: { value: new T.Matrix4() }, exposure: { value: 0 } },
      vertexShader,
      fragmentShader,
      depthWrite: false,
      side: T.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  }
  const petals = flowers.map(({ petals: { model } }) => {
    const geometry = new T.BufferGeometry()
    const position = model.geometry.attributes.position
    const previous = position.clone().setUsage(T.DynamicDrawUsage)
    geometry.setAttribute('position', position)
    geometry.setAttribute('previous', previous)
    geometry.setIndex(model.geometry.index)
    const blade = new T.Mesh(geometry, material())
    blade.frustumCulled = false
    blade.matrixWorldAutoUpdate = false
    blade.matrixWorld = model.matrixWorld
    layer.add(blade)
    return { blade, previous, position }
  })
  const dust = new T.InstancedMesh(new T.PlaneGeometry(2, 2), material(), GRAINS)
  const velocity = new T.InstancedBufferAttribute(new Float32Array(3 * GRAINS), 3)
  dust.geometry.setAttribute('velocity', velocity)
  dust.frustumCulled = false
  layer.add(dust)
  const matrix = new T.Matrix4()
  let last
  // Run before the blades are deformed for the next frame.
  function expose(p, w, rate) {
    const dt = p.t - last
    last = p.t
    if (!rate || !(dt > 0 && dt < 0.12 * rate)) return
    viewport.value.set(source.value.image.width, source.value.image.height)
    for (const { blade, previous, position } of petals) {
      const u = blade.material.uniforms
      u.pastModel.value.copy(blade.matrixWorld)
      u.exposure.value = Math.min(2, Math.min(0.031, rate * 0.011) / dt)
      previous.copyArray(position.array)
      previous.needsUpdate = true
    }
    dust.count = 0
    dust.material.uniforms.exposure.value = Math.min(0.016, rate * 0.0068)
    for (const g of w.pollen) {
      if (g.place !== 'air') continue
      const i = dust.count++
      const r = g.radius
      dust.setMatrixAt(i, matrix.makeScale(r, r, r).setPosition(pollenPoint(p, g)))
      velocity.setXYZ(i, g.velocity.x, g.velocity.y, g.velocity.z)
    }
    dust.visible = dust.count > 0
    if (dust.visible) velocity.needsUpdate = dust.instanceMatrix.needsUpdate = true
    return layer
  }
  expose.layer = layer
  return expose
}
