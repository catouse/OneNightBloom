import { Matrix3, Matrix4 } from 'three'
import { V, smooth } from './anatomy.js'

// The two directional shadow maps resolve the sharp silhouette. Estimate the
// wider loss of diffuse sky at the vertices, in the same moving frame as the
// limbs. A long wing presents less area when the light sees it edge on.
const shelter = /* glsl */ `
  uniform mat3 toMoth;
  uniform vec3 thorax, tail, skyAxis, joint[6], foot[6], wingRoot[4], wingTip[4];
  uniform float wingWidth[4];
  float penumbra(vec3 p, vec3 a, vec3 b, float radius, float angle) {
    vec3 ab=b-a, from=a-p;
    vec3 screen=ab-skyAxis*dot(ab,skyAxis);
    float u=clamp(-dot(screen,from)/(.0001+dot(screen,screen)),0.,1.);
    vec3 d=from+u*ab;
    float h=dot(d,skyAxis);
    vec3 crossRay=d-h*skyAxis;
    float spread=radius+angle*max(0.,h);
    float area=dot(crossRay,crossRay)/(spread*spread);
    return (1.-smoothstep(.04,1.65,area))*smoothstep(-radius,radius,h)*radius/spread;
  }
  float visitorShade(vec3 world) {
    vec3 p=toMoth*(world-thorax);
    float d2=dot(p,p);
    if(d2>=169.) return 0.;
    float body=.43*penumbra(p,vec3(-1.03,.04,0.),vec3(.62,0.,0.),.84,.34);
    body=max(body,.36*penumbra(p,vec3(.54,0.,0.),tail,.59,.35));
    float wings=0.;
    for(int i=0;i<4;i++)
      wings+=penumbra(p,wingRoot[i],wingTip[i],wingWidth[i],.27);
    float legs=0.;
    if(d2<36.) {
      for(int i=0;i<6;i++) {
        vec3 gap=p-foot[i];
        float imprint=1.-smoothstep(.0004,.022,dot(gap,gap));
        legs=max(legs,max(.46*imprint,.31*penumbra(p,joint[i],foot[i],.059,.19)));
      }
      legs*=1.-smoothstep(25.,36.,d2);
    }
    return (1.-(1.-body)*(1.-legs)*(1.-min(.32,.23*wings)))*(1.-smoothstep(81.,169.,d2));
  }
`

// Preserve the original material-specific shader (wetness, scattered light,
// split sacs, etc.) and its program identity when adding the local exchange.
function finish(material, uniforms, varying, declarations, vertex, fragment) {
  const prepare = material.onBeforeCompile
  const key = material.customProgramCacheKey()
  material.customProgramCacheKey = () => key + varying
  material.onBeforeCompile = (shader, renderer) => {
    prepare.call(material, shader, renderer)
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader =
      varying +
      declarations +
      shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n' + vertex)
    shader.fragmentShader =
      varying +
      shader.fragmentShader.replace('#include <opaque_fragment>', fragment + '\n#include <opaque_fragment>')
  }
}

export function visitLight(flowers, field) {
  const sites = (n) => ({ value: Array.from({ length: n }, () => V()) })
  const shade = {
    thorax: { value: V() },
    tail: { value: V() },
    skyAxis: { value: V() },
    toMoth: { value: new Matrix3() },
    joint: sites(6),
    foot: sites(6),
    wingRoot: sites(4),
    wingTip: sites(4),
    wingWidth: { value: new Float32Array(4) },
  }
  const materials = new Set()
  for (const flower of flowers)
    flower.group.traverse((o) => {
      if (o.castShadow && o.material?.isMeshStandardMaterial) materials.add(o.material)
    })
  for (const material of materials)
    finish(
      material,
      shade,
      'varying float vShelter;\n',
      shelter,
      'vShelter=visitorShade(cameraPosition+mvPosition.xyz*mat3(viewMatrix));',
      'outgoingLight*=1.-vShelter*vec3(.86,.96,1.03);'
    )

  const tint = V(),
    source = V()
  const light = {
    petalSource: { value: source },
    petalTint: { value: tint },
    moon: field.moon,
    rimGlow: field.rimGlow,
    lantern: field.lantern,
    throat: field.throat,
  }
  function warm(material) {
    finish(
      material,
      light,
      'varying vec3 vPetalLight;\n',
      'uniform vec3 petalSource, petalTint, moon, rimGlow, lantern, throat;\n',
      /* glsl */ `
      vec3 ray=petalSource-(cameraPosition+mvPosition.xyz*mat3(viewMatrix));
      float distance2=dot(ray,ray);
      vec3 axis=ray*inversesqrt(max(.001,distance2));
      float cosine=dot(axis,normalize(transformedNormal)*mat3(viewMatrix));
      vec3 energy=moon*.18+rimGlow*.085+lantern*.46+throat*.84;
      vPetalLight=petalTint*energy*(.13+.87*max(0.,cosine))/(1.+.026*distance2);
    `,
      'outgoingLight+=vPetalLight*sqrt(max(vec3(0.),diffuseColor.rgb));'
    )
  }
  const a = V(),
    b = V(),
    axis = V(),
    toBody = V(),
    normal = V(),
    pigment = V()
  const basis = new Matrix4()
  function update({ moth, flowers: poses, env }) {
    shade.thorax.value.copy(moth.pos)
    shade.toMoth.value.setFromMatrix4(basis.makeRotationFromQuaternion(moth.q)).transpose()
    const sky = shade.skyAxis.value
      .set(0, 1, 0)
      .addScaledVector(field.moonDir.value, 0.59)
      .addScaledVector(field.rimDir.value, 0.26)
      .addScaledVector(field.lampDir.value, env.lamp * 0.81)
      .normalize()
    // Integrate the solid angle and pigment presented by the moving corolla.
    // The area is measured in cm² from live vertices after contact resolution.
    source.set(0, 0, 0)
    tint.set(0, 0, 0)
    let total = 0
    for (const [i, flower] of flowers.entries()) {
      const f = poses[i]
      const reach = smooth(15, 8, f.pos.distanceTo(moth.pos) / f.scale) * f.open
      if (!reach) continue
      const { position, color, normal: normals } = flower.petals.model.geometry.attributes
      for (const { center, half, base, tip } of flower.petals.reflectors) {
        a.fromBufferAttribute(position, center).multiplyScalar(f.scale).applyQuaternion(f.q).add(f.pos)
        toBody.subVectors(moth.pos, a)
        const d2 = toBody.lengthSq()
        if (d2 > 144) continue
        normal.fromBufferAttribute(normals, center).applyQuaternion(f.q)
        const facing = Math.abs(normal.dot(toBody)) / Math.sqrt(d2 + 0.04)
        const incident = 0.42 + 0.58 * Math.abs(normal.dot(sky))
        b.fromBufferAttribute(position, tip).sub(axis.fromBufferAttribute(position, base))
        axis
          .fromBufferAttribute(position, center + half)
          .sub(pigment.fromBufferAttribute(position, center - half))
        const area = b.cross(axis).length() * f.scale * f.scale
        const weight = (reach * facing * incident * area * smooth(144, 49, d2)) / (Math.PI * d2 + area + 0.01)
        source.addScaledVector(a, weight)
        tint.addScaledVector(pigment.fromBufferAttribute(color, center), weight)
        total += weight
      }
    }
    if (total) {
      source.multiplyScalar(1 / total)
      tint.multiplyScalar(0.57 / (1 + total * 1.25))
    }
    sky.applyMatrix3(shade.toMoth.value)
  }
  return { shade, warm, update, sensor: field.sensor }
}
