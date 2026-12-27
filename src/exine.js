import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { V, mix, random, smooth } from './anatomy.js'
import { instances, mesh, MICRO_CASTERS } from './geometry.js'

const { cos, sin, sqrt, abs, atan2 } = Math
const golden = 2.39996323

// Three tapered furrows curve from pole to pole, with a thin aperture
// near the equator. The protective spines only grow on the raised wall.
function furrow(x, y, z) {
  const angle = atan2(z, x) - 1.76 + 0.18 * y + 0.048 * sin(5 * y + 2 * x)
  const gap = abs(sin(1.5 * angle)) + 0.68 * y * y
  const seam = 1 - smooth(0.054, 0.32, gap)
  const lip = smooth(0.13, 0.27, gap) * (1 - smooth(0.27, 0.45, gap))
  const pore = 1 - smooth(0.085, 0.29, Math.hypot(gap, y * 1.97 + 0.076))
  return { seam, lip, pore }
}

// Jittered sites on the sphere avoid a seam or pinched texture at either
// pole. Sort implicitly by latitude and visit only the nearby band.
function pits() {
  const rng = random(791)
  const count = 1040
  const sites = []
  for (let i = 0; i < count; i++) {
    const y = (2 * (i + 0.19 + 0.62 * rng())) / count - 1
    const r = sqrt(1 - y * y)
    const a = i * golden + (0.053 * (rng() - 0.5)) / Math.max(0.25, r)
    sites.push(V(r * cos(a), y, r * sin(a)))
  }
  return (x, y, z) => {
    const row = Math.floor((y + 1) * 0.5 * count)
    let best = 1,
      next = 1
    for (let i = Math.max(0, row - 85); i < Math.min(count, row + 86); i++) {
      const pt = sites[i]
      const d = (pt.x - x) ** 2 + (pt.y - y) ** 2 + (pt.z - z) ** 2
      if (d < best) {
        next = best
        best = d
      } else if (d < next) next = d
    }
    return 1 - smooth(0.0002, 0.0058, next - best)
  }
}

function shell(detailed) {
  const g = detailed ? new T.SphereGeometry(1, 196, 124) : new T.SphereGeometry(1, 31, 20)
  const { position } = g.attributes
  const colors = new Float32Array(position.count * 3)
  const honey = new T.Color(0xf49516),
    gold = new T.Color(0xffcf47),
    umber = new T.Color(0x853304)
  const tint = new T.Color()
  const field = pits()
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    const { seam, lip, pore } = furrow(x, y, z)
    const wall = field(x, y, z)
    const ripple = sin(13 * x + 11 * z) * cos(19 * y - 5 * z)
    const bump = detailed ? 0.037 * (wall - 0.48) : 0.065 * (wall - 0.32)
    const r = 0.991 + 0.018 * ripple + bump * (1 - seam) - 0.094 * seam + 0.021 * lip - 0.045 * pore
    position.setXYZ(i, x * r * 1.017, y * r * 0.957, z * r)
    tint
      .copy(honey)
      .lerp(gold, 0.18 + 0.74 * wall)
      .lerp(umber, 0.76 * seam + 0.21 * pore)
    tint.multiplyScalar(0.93 + 0.12 * ripple + 0.25 * lip + 0.09 * wall)
    tint.toArray(colors, 3 * i)
  }
  g.setAttribute('color', new T.BufferAttribute(colors, 3))
  g.computeVertexNormals()
  return g
}

function spine(fine) {
  const shape = new T.LatheGeometry(
    fine
      ? [
          new T.Vector2(0.081, -0.036),
          new T.Vector2(0.072, -0.006),
          new T.Vector2(0.049, 0.032),
          new T.Vector2(0.023, 0.111),
          new T.Vector2(0.011, 0.149),
          new T.Vector2(0, 0.156),
        ]
      : [new T.Vector2(0.078, -0.045), new T.Vector2(0.046, 0.038), new T.Vector2(0, 0.148)],
    fine ? 8 : 4
  )
  const { position, uv } = shape.attributes
  const colors = []
  for (let i = 0; i < position.count; i++) {
    const t = uv.getY(i)
    position.setX(i, position.getX(i) + 0.034 * t * t)
    colors.push(1, mix(0.36, 0.92, t), mix(0.018, 0.41, t * t))
  }
  shape.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  shape.computeVertexNormals()
  return shape
}

function wax() {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.49 })
  material.onBeforeCompile = (shader) => {
    // The persistent tint is shared between the close-up and the instance
    // batch. The same sector keeps its chipped spines when selection changes.
    shader.vertexShader =
      'uniform vec3 diffuse;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `
      #include <begin_vertex>
      vec3 dye = diffuse;
      #ifdef USE_INSTANCING_COLOR
        dye *= instanceColor;
      #endif
      float seed = dot(dye,vec3(62.,-149.,213.));
      float crack = sin(dot(position,vec3(6.1,-4.,3.3))+seed) + cos(position.z*7.-seed*.7);
      float wear = smoothstep(.96,1.67,crack);
      float h = max(length(position)-1.003,0.);
      transformed *= 1.-wear*(.018+.74*h);
      vColor.rgb *= 1.-wear*vec3(.11,.22,.17);
    `
      )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      float grazing=1.-max(0.,dot(normal,normalize(vViewPosition)));
      outgoingLight+=diffuseColor.rgb*vec3(.24,.21,.085)*(.71+grazing*grazing);
      #include <opaque_fragment>
    `
    )
  }
  return material
}

export function exine(parent, count, seed) {
  const rng = random(seed + 338)
  const colors = Array.from({ length: count }, () =>
    new T.Color(0xffd79b).lerp(new T.Color(0xfff8df), rng()).multiplyScalar(0.87 + 0.32 * rng())
  )
  const far = shell(false)
  const others = instances(parent, wax(), count - 1, far, false)
  others.frustumCulled = false
  const grain = new T.Group()
  parent.add(grain)
  const material = wax()
  // Both shells share the same spine roots. The neighbours use four-sided
  // tips and one instanced draw, so their profiles survive a rack focus.
  const high = [shell(true)],
    medium = [far]
  const straight = V(0, 1, 0)
  const tip = spine(true),
    coarse = spine(false)
  const transform = new T.Matrix4()
  const q = new T.Quaternion()
  for (let i = 0; i < 175; i++) {
    const a = i * golden + 0.082 * (rng() - 0.5)
    const y = (i + 0.15 + 0.7 * rng()) / 87.5 - 1,
      r = sqrt(1 - y * y)
    const n = V(r * cos(a), y, r * sin(a))
    if (furrow(n.x, n.y, n.z).seam > 0.11) continue
    const foot = n
      .clone()
      .multiply(V(1.017, 0.957, 1))
      .multiplyScalar(0.99)
    const width = 0.69 + 0.48 * rng()
    const length = (0.63 + 0.62 * rng()) * (rng() < 0.09 ? 0.32 : 1)
    transform.compose(foot, q.setFromUnitVectors(straight, n), V(width, length, width))
    high.push(tip.clone().applyMatrix4(transform))
    medium.push(coarse.clone().applyMatrix4(transform))
  }
  const fine = mergeGeometries(high)
  const nearby = mergeGeometries(medium)
  const wall = mesh(grain, fine, material, false)
  others.layers.enable(MICRO_CASTERS)
  wall.layers.enable(MICRO_CASTERS)
  // At a few pixels across, individual spines are below the sampling limit.
  // Share the neighbour mesh in wide shots, retaining the grain's own pose.
  function detail(camera) {
    const near = !camera || grain.scale.x * camera.zoom > 0.0031 * camera.position.distanceTo(grain.position)
    wall.geometry = near ? fine : far
    others.geometry = near ? nearby : far
    return near
  }
  return { grain, others, material, colors, detail }
}
