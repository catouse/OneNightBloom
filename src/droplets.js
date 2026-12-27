import * as T from 'three'
import { instance } from './geometry.js'
import { reflectedGarden, wetSurface } from './courtyard.js'
import { caustics } from './caustics.js'

const common = /* glsl */ `
  uniform vec2 mobile;
  uniform vec4 second, pole, creep;
  uniform float bridge,creepLevel;
  varying vec3 axis, offset, ray;
  varying float radius, shape, flying, moving;
`
const vertexShader =
  common +
  /* glsl */ `
  void main() {
    radius=length(instanceMatrix[0].xyz);
    float id=float(gl_InstanceID);
    moving=id==mobile.x ? 1. : (id==mobile.y ? 2. : 0.);
    if(radius<=0. || (moving==2. && bridge>0.)){
      gl_Position=vec4(2.,2.,2.,1.);
      return;
    }
    axis=normalize(normalMatrix*instanceMatrix[1].xyz);
    shape=length(instanceMatrix[1].xyz)/radius;
    flying=step(1.5,length(instanceMatrix[2].xyz)/radius);
    float extent=1.52;
    if(moving==1. && bridge>0.)extent=max(extent,length(second.xyz)+1.42*second.w);
    offset=position*extent;
    ray=(modelViewMatrix*instanceMatrix[3]).xyz+radius*offset;
    gl_Position=projectionMatrix*vec4(ray,1.);
  }
`

const fragmentShader =
  common +
  reflectedGarden +
  /* glsl */ `
  uniform sampler2D previous;
  uniform vec4 bed[2];
  uniform mat4 projectionMatrix;
  vec3 flow, otherCenter, otherAxis;
  float foot;

  // In units of the principal radius, with the normal pointing out of
  // the plant. The thin skirt turns outwards at the three-phase boundary.
  float cap(vec3 p,vec3 n,float height,vec3 slide,float spread,float level){
    float h=dot(n,p);
    float bottom=1.-smoothstep(.0,.47,h+level);
    vec3 lateral=p-h*n;
    lateral-=slide*(.64*h-.11-.57*bottom);
    // Elongate along the vein and contract across it. The contact line
    // trails further behind the drop than the free water surface.
    float speed=length(slide);
    vec3 along=slide/max(.0001,speed);
    float stretch=1.+(.73+.29*bottom)*speed;
    lateral=lateral*stretch+along*(dot(along,lateral)*(1./stretch-stretch));
    float flank=1.+(.174+.129*spread)*bottom*bottom;
    float crown=length(vec2(length(lateral)/flank,h/height))-1.;
    return max(crown*min(1.,height),-h-level-.045);
  }
  float surfaceDistance(vec3 p){
    float a=cap(p,axis,shape,flow,moving<1.5?creep.w:0.,foot);
    if(bridge<=0.)return a;
    vec3 q=(p-otherCenter)/second.w;
    float b=cap(q,otherAxis,pole.w,vec3(0.),0.,.49)*second.w;
    // A shared, differentiable neck replaces both facing water/air interfaces.
    float width=.0001+min(.59,1.17*second.w)*bridge;
    float overlap=max(0.,width-abs(a-b));
    return min(a,b)-.25*overlap*overlap/width;
  }
  vec3 waterNormal(vec3 p){
    vec2 e=vec2(.0021,0.);
    return normalize(vec3(
      surfaceDistance(p+e.xyy)-surfaceDistance(p-e.xyy),
      surfaceDistance(p+e.yxy)-surfaceDistance(p-e.yxy),
      surfaceDistance(p+e.yyx)-surfaceDistance(p-e.yyx)));
  }

  void main(){
    vec3 D=normalize(ray);
    float small=smoothstep(.04,.31,length(fwidth(offset.xy)));
    vec3 N,p;
    float t;
    foot=.49;
    if(moving>.5 && flying<.5){
      if(moving<1.5){
        foot=creepLevel;
        flow=mat3(viewMatrix)*creep.xyz;
        flow-=axis*dot(axis,flow);
      }else flow=vec3(0.);
      otherAxis=mat3(viewMatrix)*pole.xyz;
      otherCenter=mat3(viewMatrix)*second.xyz;
      float bound=bridge>0. ? max(1.37,length(otherCenter)+1.27*second.w) : 1.37;
      float center=-dot(D,offset);
      float depth=bound*bound-dot(offset,offset)+center*center;
      if(depth<0.)discard;
      t=center-sqrt(depth);
      float miss=1.;
      for(int i=0;i<32;i++){
        miss=surfaceDistance(offset+D*t);
        if(miss<.00064 || t>center+bound)break;
        t+=.82*miss;
      }
      if(miss>.0035)discard;
      p=offset+D*t;
      N=waterNormal(p);
    } else {
      // Pinned microdroplets and flying beads keep the inexpensive closed form.
      float s=1./(shape*shape)-1.;
      float u=dot(D,axis),v=dot(offset,axis);
      float a=1.+s*u*u,b=dot(offset,D)+s*u*v,c=dot(offset,offset)+s*v*v-1.;
      float det=b*b-a*c;
      if(det<0.)discard;
      t=(-b-sqrt(det))/a;
      p=offset+D*t;
      N=normalize(p+axis*s*dot(p,axis));
    }
    vec3 surface=ray+D*(t*radius);
    vec4 clip=projectionMatrix*vec4(surface,1.);
    gl_FragDepth=.5+.5*clip.z/clip.w;
    float nd=clamp(dot(-D,N),0.,1.);
    vec3 inside=refract(D,N,1./1.333);
    vec3 floorNormal=axis;
    float h=dot(p,axis)+foot;
    if(moving==1. && bridge>0.) {
      float other=smoothstep(.24,.77,dot(p,otherCenter)/max(.0001,dot(otherCenter,otherCenter)));
      h=mix(h,dot(p-otherCenter,otherAxis)+.49*second.w,other);
      floorNormal=normalize(mix(axis,otherAxis,other));
    }
    float cosFloor=max(.16,-dot(inside,floorNormal));
    float depth=clamp(h/cosFloor,0.,2.5);
    // Refine the hit on the local vein cross section. The photograph
    // underneath includes the actual veins, received shadow and caustic.
    if(moving>.5 && flying<.5) {
      vec4 bend=bed[int(moving)-1];
      vec3 lateral=mat3(viewMatrix)*bend.xyz;
      float q=dot(p+inside*depth,lateral);
      depth=clamp((h-bend.w*q*q)/cosFloor,0.,2.5);
    }
    float contact=(1.-smoothstep(.0,.27,h))*(1.-flying);
    vec3 through=surface+inside*depth*radius;
    if(flying>.5){
      vec3 farSide=p-2.*dot(p,inside)*inside;
      vec3 exitRay=refract(inside,-normalize(farSide),1.333);
      through=surface+radius*(farSide-p+exitRay*4.);
    }
    vec4 hit=projectionMatrix*vec4(through,1.);
    vec2 sampleAt=.5+.5*hit.xy/hit.w;
    vec3 base=texture2D(previous,sampleAt).rgb;
    if(moving>.5){
      vec2 separation=(sampleAt-(.5+.5*clip.xy/clip.w))*.013;
      base.r=texture2D(previous,sampleAt-separation).r;
      base.b=texture2D(previous,sampleAt+separation).b;
      // The projected refracted rays magnify a patch of skin smaller than
      // the bead. Restore the local contrast lost to bilinear resampling,
      // without sharpening silhouettes at the edge of the supporting sheet.
      if(flying<.5 && small<.6){
        vec2 px=1.65/vec2(textureSize(previous,0));
        vec3 surround=.25*(texture2D(previous,sampleAt+px).rgb+texture2D(previous,sampleAt-px).rgb
          +texture2D(previous,sampleAt+vec2(px.x,-px.y)).rgb+texture2D(previous,sampleAt-vec2(px.x,-px.y)).rgb);
        base+=.72*smoothstep(.28,.79,nd)*clamp(base-surround,-.048,.048);
      }
    }
    vec3 reflection=reflect(D,N)*mat3(viewMatrix);
    float fresnel=.021+.91*pow(1.-nd,5.);
    vec3 reflected=gardenReflection(reflection,1.24+3.3*small);
    reflected+=small*vec3(.105,.24,.32)*max(0.,reflection.y);
    vec3 water=base*vec3(.978,1.,1.014)*(.74+.302*nd-.06*contact);
    if(moving>.5 && flying<.5){
      // A shallow transmitted ray sees the dark margin of the cap. The
      // garden reflection replaces it at grazing angles.
      float flank=1.-smoothstep(.18,.72,nd);
      water*=1.-.29*flank;
      fresnel+=.125*flank*(1.-fresnel);
    }
    // Downward reflections see the bright supporting petal or leaf.
    float below=max(0.,-dot(mat3(viewMatrix)*reflection,floorNormal))*(1.-flying);
    reflected=mix(reflected,base,.68*below);
    vec3 color=mix(water,reflected,fresnel+.026)+glints(reflection,mix(236.,17.,small));
    // One internal reflection off the far wall returns a narrow secondary
    // image of the light source. It tracks the moving crown and the neck.
    vec3 farNormal=normalize(N-inside*2.*dot(N,inside));
    vec3 returnRay=reflect(inside,farNormal)*mat3(viewMatrix);
    float band=smoothstep(.22,.56,nd)*(1.-smoothstep(.72,.96,nd));
    color+=band*(.142*glints(returnRay,47.)+.064*gardenReflection(returnRay,3.6))*(1.-small);
    color+=contact*(.028*base+glints(reflection,54.)*.14);
    gl_FragColor=vec4(color,1.);
  }
`

const widthOf = (r, stretch) => (stretch === 0.83 ? r : r * Math.cbrt(0.83 / stretch))

export function dewPass(field) {
  const mobile = new T.Vector2(-1, -1)
  const second = new T.Vector4(),
    pole = new T.Vector4(),
    creep = new T.Vector4()
  const uniforms = {
    previous: { value: null },
    ...field,
    mobile: { value: mobile },
    second: { value: second },
    pole: { value: pole },
    creep: { value: creep },
    bridge: { value: 0 },
    creepLevel: { value: 0.49 },
  }
  const material = new T.ShaderMaterial({ uniforms, vertexShader, fragmentShader })
  const contacts = [new T.Vector4(0, 0, 0, 0), new T.Vector4(0, 0, 0, 0)]
  const axes = [new T.Vector4(), new T.Vector4()]
  const bed = [new T.Vector4(), new T.Vector4()]
  uniforms.bed = { value: bed }
  const focus = caustics(field.moonDir.value)
  const drops = new T.InstancedMesh(new T.PlaneGeometry(2, 2), material, 1000)
  drops.frustumCulled = false
  drops.count = 0
  return {
    drops,
    field,
    wet: (shader) => wetSurface(shader, field),
    reserve: () => drops.count++,
    // Shade the receiving surface itself so the footprint follows its relief
    // and never introduces a second silhouette in the depth-of-field pass.
    shade(shader) {
      shader.uniforms.contactDrops = { value: contacts }
      shader.uniforms.dropAxes = { value: axes }
      shader.uniforms.waterLight = field.moonDir
      shader.uniforms.waterPower = field.moon
      shader.uniforms.waterFlux = { value: focus.map }
      shader.vertexShader =
        'varying vec3 vWetPoint;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vWetPoint = (modelMatrix * vec4(position,1.)).xyz;'
        )
      shader.fragmentShader =
        'uniform vec4 contactDrops[2],dropAxes[2]; uniform vec3 waterLight, waterPower; uniform sampler2D waterFlux; varying vec3 vWetPoint;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        for(int j=0; j<2; ++j) {
          vec4 bead = contactDrops[j];
          if (bead.w<=0.) continue;
          vec3 d = (vWetPoint-bead.xyz)/bead.w;
          if(dot(d,d)>5.0)continue;
          vec3 n=dropAxes[j].xyz;
          if(abs(dot(n,d)+.46)>.38)continue;
          float reach=dropAxes[j].w;
          vec3 contact=d-n*dot(n,d);
          vec3 shift=waterLight-n*dot(waterLight,n);
          float r=length(contact);
          vec3 x=shift/max(.00001,length(shift));
          vec2 uv=.5+vec2(dot(contact,x),dot(contact,cross(n,x)))/4.5;
          float flux=texture2D(waterFlux,vec2((float(j)+uv.x)*.5,uv.y)).r;
          float footprint=1.-smoothstep(.49,1.39,length(contact+shift*.54));
          float line=1.-smoothstep(.0,.14,abs(r-reach));
          float direct=smoothstep(.01,.64,dot(n,waterLight));
          outgoingLight*=1.-vec3(.39,.35,.31)*footprint*direct-.083*line;
          outgoingLight+=waterPower*(.19*diffuseColor.rgb+.024)*flux*direct;
        }
        #include <opaque_fragment>
      `
        )
    },
    put(id, pos, radius, normal, stretch = 0.83, flying = false, index, water) {
      const width = widthOf(radius, stretch)
      if (index !== undefined) {
        const drop = water.drops[index]
        mobile.setComponent(index, id)
        contacts[index].set(pos.x, pos.y, pos.z, flying ? 0 : width)
        axes[index].set(normal.x, normal.y, normal.z, 1.03 + drop.spread * 0.13)
        if (!flying && width > 0) {
          const lateral = drop.crossSlope
          bed[index].set(lateral.x, lateral.y, lateral.z, drop.curvature * width)
          focus.project(index, drop, ((drop.place === 'leaf' ? 0.43 : 0.49) * radius) / width)
        }
        if (index === 0) {
          const b = water.drops[1]
          uniforms.bridge.value = water.bridge?.neck ?? 0
          uniforms.creepLevel.value = ((drop.place === 'leaf' ? 0.43 : 0.49) * radius) / width
          creep.set(drop.flow.x, drop.flow.y, drop.flow.z, drop.spread)
          if (water.bridge) {
            second
              .set(b.pos.x - pos.x, b.pos.y - pos.y, b.pos.z - pos.z, widthOf(b.r, b.stretch))
              .divideScalar(width)
            pole.set(b.normal.x, b.normal.y, b.normal.z, b.stretch)
          }
        }
      }
      instance(drops, id, pos, width, width * stretch, flying ? width * 2 : width, normal)
    },
  }
}
