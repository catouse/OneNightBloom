import * as T from 'three'
import { reflectedGarden } from './courtyard.js'
import { V, TAU, inFlower, onMoth, headPoint, eyeCenter, eyeAxis, random, smooth } from './anatomy.js'
import { mesh, surface, MICRO_CASTERS } from './geometry.js'

const { sin, cos } = Math
const shell = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.66, side: T.DoubleSide })
const down = new T.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.83,
  side: T.DoubleSide,
  emissive: 0x150c05,
})

// The exposed cornea ends in a shallow, irregular socket. Its rim rolls
// back onto the very same ellipsoid that carries the head scales.
function orbit(parent, side, eye) {
  const center = eyeCenter(side),
    axis = eyeAxis(side)
  const x = V(1, 0, 0).projectOnPlane(axis).normalize()
  const y = V().crossVectors(axis, x).multiplyScalar(side)
  const origin = V(-1.02, 0.052, 0),
    radii = V(0.563, 0.476, 0.491)
  const cut = (a) => 1.18 + 0.059 * cos(2 * a) - 0.047 * sin(3 * a + 0.18 * side) + 0.015 * cos(6 * a + 0.8)
  function dome(a, t) {
    const r = sin(t)
    return center
      .clone()
      .addScaledVector(axis, 0.249 * cos(t))
      .addScaledVector(x, 0.323 * r * (cos(a) + 0.105 * sin(a)) * (1 - 0.078 * r * sin(a)))
      .addScaledVector(y, 0.289 * r * sin(a) * (1 - 0.066 * r * cos(a)))
  }
  function base(a, u) {
    const t = cut(a)
    const p = dome(a, t - 0.034)
    const width = 0.101 + 0.021 * cos(4 * a) + 0.008 * sin(11 * a)
    p.addScaledVector(x, width * u * cos(a)).addScaledVector(y, width * u * sin(a))
    p.addScaledVector(axis, 0.007 * sin(u * 4.95) + 0.003 * sin(21 * a + 0.77 * side) * u)
    const head = p.clone().sub(origin).divide(radii).setLength(0.978).multiply(radii).add(origin)
    return p.lerp(head, smooth(0.18, 1, u))
  }
  const uv = []
  const lens = surface(96, 30, (u, v) => {
    const a = TAU * side * v,
      t = u * (cut(a) + 0.038)
    uv.push(t * cos(a), t * sin(a))
    return dome(a, t)
  })
  lens.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  const normal = lens.attributes.normal
  for (let j = 0; j <= 96; j++) normal.setXYZ(j * 31, axis.x, axis.y, axis.z)
  const tag = side === 1 ? 'eye' : 'farEye'
  const cornea = mesh(parent, lens, eye)
  cornea.userData.subject = tag
  const rng = random(804 + side * 179)
  const pigment = []
  const seat = surface(116, 10, (u, v) => {
    const a = TAU * side * v
    const c = new T.Color(0x27180e).lerp(new T.Color(0xc18a4d), smooth(0.07, 0.73, u))
    c.multiplyScalar(0.61 + 0.28 * sin(7 * a) + 0.54 * rng())
    pigment.push(c.r, c.g, c.b)
    return base(a, u)
  })
  seat.setAttribute('color', new T.Float32BufferAttribute(pigment, 3))
  mesh(parent, seat, shell).userData.subject = tag
  return fringe(parent, tag, base, x, y, axis, rng)
}

// The short guard row grows over the lip. Broader scales fan out behind
// it in tufts, with longer isolated bristles breaking up the silhouette.
function fringe(parent, tag, base, x, y, axis, rng) {
  const points = [],
    colors = [],
    normals = [],
    indices = []
  const ochre = new T.Color(0xaa6a32),
    cream = new T.Color(0xffe6af),
    umber = new T.Color(0x281008)
  for (let i = 0; i < 3650; i++) {
    const a = rng() * TAU,
      u = 0.013 + 0.974 * rng() ** 1.12
    const tip = u < 0.14,
      bristle = rng() < 0.19
    const t = sin(11 * a + sin(7 * a)) + 0.71 * sin(6 * a)
    const radial = x.clone().multiplyScalar(cos(a)).addScaledVector(y, sin(a))
    const across = y.clone().multiplyScalar(cos(a)).addScaledVector(x, -sin(a))
    const root = base(a, u)
    const reach = (tip ? 0.02 : 0.046) * (0.51 + 1.06 * rng()) * (bristle ? 1.61 : 1)
    const dir = radial
      .clone()
      .multiplyScalar(tip ? -0.76 : 1)
      .addScaledVector(across, 0.76 * t + 1.41 * (rng() - 0.5))
      .addScaledVector(x, tip ? 0.36 : 1.26)
      .addScaledVector(axis, (tip ? 1.48 : 0.77) + 0.58 * rng())
      .normalize()
    const width = (0.00064 + 0.00168 * rng()) * (bristle ? 0.51 : 1)
    const normal = axis.clone().addScaledVector(radial, 0.55).normalize()
    const tint = ochre
      .clone()
      .lerp(cream, smooth(-0.94, 0.54, 0.44 * t - sin(a) * 0.39 + rng() - 0.4))
      .lerp(umber, smooth(0.33, 0.98, rng() - 0.19 * t))
      .multiplyScalar(0.49 + 1.19 * rng())
    const k = points.length / 3
    for (const [v, edge] of [
      [0, -1],
      [0, 1],
      [0.64, -0.76],
      [0.64, 0.76],
      [1, 0],
    ]) {
      const p = root
        .clone()
        .addScaledVector(dir, reach * v)
        .addScaledVector(across, width * edge)
        .addScaledVector(axis, v === 0.64 ? 0.008 : -0.002)
      points.push(p.x, p.y, p.z)
      normals.push(normal.x, normal.y, normal.z)
      const shade = 0.38 + 0.91 * v
      colors.push(shade * tint.r, shade * tint.g, shade * tint.b)
    }
    if (across.cross(dir).dot(normal) > 0) indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2, k + 2, k + 3, k + 4)
    else indices.push(k + 1, k, k + 2, k + 3, k + 1, k + 2, k + 3, k + 2, k + 4)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(indices)
  const f = mesh(parent, g, down, false)
  f.name = 'Orbital scales'
  f.layers.enable(MICRO_CASTERS)
  f.userData.subject = tag
  return f
}

export function eyes(head, field, fine) {
  const petals = [new T.Vector4(), new T.Vector4()]
  const axes = [V(), V()]
  const eye = new T.ShaderMaterial({
    uniforms: { ...field, petals: { value: petals }, axes: { value: axes } },
    vertexShader: /* glsl */ `
      varying vec3 n,view,tangent;
      varying vec2 v;
      void main() {
        v = uv;
        vec4 mv=modelViewMatrix*vec4(position,1.);
        n=normalize(normalMatrix*normal);
        tangent=normalMatrix*vec3(.935,0.,.36*sign(position.z));
        view=-mv.xyz;
        gl_Position=projectionMatrix*mv;
      }
    `,
    fragmentShader:
      reflectedGarden +
      /* glsl */ `
      varying vec3 n,view,tangent;
      varying vec2 v;
      uniform vec4 petals[2];
      uniform vec3 axes[2];


      void main(){
        // Equidistant coordinates preserve the facet density across the dome.
        vec2 p=v*vec2(26.2,24.8);
        p+=.54*sin(p.yx*.24+sin(p*.13))+.135*cos(p.yx*.58);
        float boundary=length(v);
        float socket=smoothstep(.84,1.27,boundary);
        vec2 tile=vec2(1.,1.73205);
        vec2 a=mod(p,tile)-tile*.5, b=mod(p-tile*.5,tile)-tile*.5;
        vec2 cell=dot(a,a)<dot(b,b)?a:b;
        float d=max(abs(cell.x),dot(abs(cell),vec2(.5,.866025)));
        float aa=length(fwidth(p));
        float detail=1.-smoothstep(.33,1.26,aa);
        float seam=smoothstep(.405-min(.11,aa*.34),.515,d)*detail;
        vec2 id=floor(2.*(p-cell)/tile+.5);
        float dye=fract(52.982*fract(dot(id,vec2(.06711,.005837))));
        vec3 T=normalize(tangent);
        vec3 B=normalize(cross(n,T));
        vec3 V=normalize(view);
        vec3 axis=normalize(n);
        // Each ommatidium has its own convex lens above a light-absorbing core.
        vec2 grain=vec2(dye-.5,fract(841.*dye)-.5);
        vec2 tilt=cell*(.101+.106*dye) + .068*grain;
        vec3 N=normalize(axis+detail*(tilt.x*T+tilt.y*B));
        vec3 R=reflect(-V,N);
        vec3 world=(vec4(R,0.)*viewMatrix).xyz;
        float light=brightness;
        vec3 trees=gardenReflection(world,1.45);
        float edge=1.-clamp(dot(axis,V),0.,1.);
        float pupil=smoothstep(.91,.998,dot(normalize(axis+.046*detail*(grain.x*T+grain.y*B)),V));
        float mottle=sin(7.5*v.x+3.2*v.y)+sin(8.3*v.y-.83*v.x);
        float tint=clamp(.42+.44*v.y+.133*mottle+detail*(dye-.5)*.48,0.,1.);
        vec3 c=mix(vec3(.089,.037,.011),vec3(.019,.032,.024),tint);
        c*= (1.-.85*pupil)*(.69+light)*(.96-.36*seam+.19*detail*(dye-.5));
        c+=trees*(.086+.22*edge)*(.78+.4*detail*(dye-.5));
        for(int i=0;i<2;i++){
          vec4 bloom=petals[i];
          float facing=dot(bloom.xyz,world);
          vec3 right=normalize(cross(axes[i],bloom.xyz));
          float a=atan(dot(right,world),dot(cross(bloom.xyz,right),world));
          float r=sqrt(max(0.,1.-facing)/max(.001,1.-bloom.w));
          float radial=sin(13.*a+2.*sin(3.*a));
          float overlap=.15*cos(9.*a-.5*r)+.16*radial;
          float petal=1.-smoothstep(.7+overlap,1.03+overlap,r);
          vec3 tint=mix(vec3(.55,.33,.057),vec3(.38,.45,.5),smoothstep(.12,.42,r));
          c+=tint*light*petal*(.62+.18*radial+.22*sin(19.*a-r));
        }
        c+=glints(world,102.)*(.43+.37*edge)*(1.+.52*detail*(dye-.5));
        c+=vec3(.093,.073,.035)*edge*edge;
        c=mix(c,vec3(.034,.019,.008)*(.97+.27*mottle),socket*(.71+.19*cos(9.*v.y+7.*v.x)));
        c*=1.-.22*seam;
        gl_FragColor=vec4(c,1.);
      }
    `,
  })
  for (const side of [-1, 1]) fine.push(orbit(head, side, eye))
  return (p) => {
    const head = onMoth(p.moth, headPoint(p.moth, eyeCenter(0)))
    p.flowers.forEach((f, i) => {
      const center = inFlower(f, V(0, 0, 3.7)).sub(head)
      const radius = f.scale * (1 + 8.6 * f.open)
      const cutoff = center.length() / Math.hypot(center.length(), radius)
      center.normalize()
      petals[i].set(center.x, center.y, center.z, cutoff)
      axes[i].set(0, 1, 0).applyQuaternion(f.q)
    })
  }
}
