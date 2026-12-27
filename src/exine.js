import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { TAU, V, mix, random, smooth } from './anatomy.js'
import { instances, mesh, MICRO_CASTERS } from './geometry.js'

const { cos, sin, sqrt, abs, atan2 } = Math
const golden = 2.39996323
const meridian = (x, y, z) => atan2(z, x) - 1.76 + 0.18 * y + 0.048 * sin(5 * y + 2 * x)

// Three tapered furrows curve from pole to pole, with a thin aperture
// near the equator. The protective spines only grow on the raised wall.
function furrow(x, y, z) {
  const angle = meridian(x, y, z)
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
    const a = i * golden + (0.115 * (rng() - 0.5)) / Math.max(0.25, r)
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

function shell(relief) {
  const g = relief
    ? new T.SphereGeometry(1, relief.image.width, relief.image.height)
    : new T.SphereGeometry(1, 31, 20)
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
    const wall = field(
      x + 0.031 * sin(y * 8 + z * 4),
      y + 0.033 * sin(7 * z - 4 * x),
      z + 0.04 * cos(5 * x + 6 * y)
    )
    const ripple = sin(13 * x + 11 * z) * cos(19 * y - 5 * z)
    const bump = relief ? (0.036 + 0.013 * sin(x * 9 - y * 6)) * (wall - 0.48) : 0.032 * (wall - 0.32)
    // Bake the very same cells into the relief used by the neighbouring
    // grains. Drop the duplicate meridian and reverse the latitude.
    if (relief) {
      const { width, height, data } = relief.image
      const col = i % (width + 1),
        row = height - Math.floor(i / (width + 1))
      if (col < width && row < height) data[row * width + col] = 255 * mix(wall, 0.5, seam)
    }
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
    colors.push(1, mix(0.36, 0.92, t), mix(0.018, 0.41, t * t))
  }
  shape.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  return (matrix, bend, broken) => {
    const thorn = shape.clone()
    const pos = thorn.attributes.position
    // Only the cell wall has pits. A spine has a smooth waxy surface.
    thorn.attributes.uv.array.fill(0)
    for (let i = 0; i < pos.count; i++) {
      const x = position.getX(i),
        y = position.getY(i),
        z = position.getZ(i)
      const t = uv.getY(i)
      // A broken thorn has a sheared stump and an irregular pale lip.
      const h = broken ? Math.min(y, broken + x * 0.43 + z * 0.27) : y
      const curl = bend * t * t
      pos.setXYZ(i, x + curl, h, z * 0.83 + 0.41 * curl)
      if (h < y) thorn.attributes.color.setXYZ(i, 1, 0.64, 0.21)
    }
    thorn.computeVertexNormals()
    return thorn.applyMatrix4(matrix)
  }
}

// Share the same tissue deformations across all three resolutions and
// the close shadow pass. Each grain has its own mix of collapsed regions.
// Move a spine with the wall under it, shortening only the exposed tip.
function weather(wall, bodyCount, spines = 0) {
  const { position, normal } = wall.attributes
  const stride = spines && (position.count - bodyCount) / spines
  const modes = [V(-0.61, 0.42, 0.67), V(0.79, 0.61, -0.16), V(0.22, -0.92, -0.31)]
  const gradients = { position: [], normal: [] }
  wall.morphTargetsRelative = true
  const pt = V(),
    n = V()
  for (const [mode, axis] of modes.entries()) {
    axis.normalize()
    const across = V(axis.z, 0, -axis.x).normalize()
    const along = V().crossVectors(across, axis)
    const changed = position.clone()
    for (let i = 0; i < position.count; i++) {
      pt.fromBufferAttribute(position, i)
      n.copy(pt).normalize()
      const v = n.dot(along),
        u = n.dot(across) + 0.094 * sin(v * 5)
      const basin = smooth(0.66, 0.99, n.dot(axis))
      const crease = Math.exp(-u * u * 46) * basin
      const height = i < bodyCount ? 0 : Math.max(0, pt.length() - 0.995)
      const loss = 0.104 * basin + 0.105 * crease + 0.69 * height * basin
      pt.addScaledVector(n, 0.029 * sin(9 * u + 3 * v) * basin - loss).addScaledVector(across, -0.057 * u * basin)
      // Warp each aperture with its surrounding cells and spine roots.
      // Vary both the inclination of the channel and the width of its lips.
      const belt = smooth(0.69, 0.27, abs(n.y))
      if (belt) {
        const angle = meridian(n.x, n.y, n.z)
        const slope = 0.28 * axis.x * n.y + 0.063 * sin(5 * n.y + u * 3 + mode)
        const flare = 0.109 * axis.y * sin(3 * angle)
        const bend = belt * (slope + flare)
        pt.x -= n.z * bend
        pt.z += n.x * bend
      }
      if (height) {
        // The same numbered thorn has different vertex counts at the
        // two resolutions. Only its exposed shaft can lean or break.
        const thorn = Math.floor((i - bodyCount) / stride)
        if (thorn % modes.length === mode) {
          const lean = sin(7.49 * thorn + mode)
          pt.addScaledVector(across, 0.52 * lean * height)
          pt.addScaledVector(n, -0.54 * smooth(0.64, 1, lean) * height)
        }
      }
      changed.setXYZ(i, pt.x, pt.y, pt.z)
    }
    const bent = new T.BufferGeometry()
    bent.setIndex(wall.index)
    bent.setAttribute('position', changed)
    bent.computeVertexNormals()
    const normals = bent.attributes.normal
    for (let i = 0; i < changed.array.length; i++) {
      changed.array[i] -= position.array[i]
      normals.array[i] -= normal.array[i]
    }
    gradients.position.push(changed)
    gradients.normal.push(normals)
  }
  wall.morphAttributes = gradients
  return wall
}

function wax(holds, relief = null) {
  const material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.49 })
  material.bumpMap = relief
  material.bumpScale = 0.61
  material.onBeforeCompile = (shader) => {
    shader.uniforms.holds = { value: holds }
    shader.vertexShader =
      'varying vec3 vWall; flat varying int vSlot;\n' +
      shader.vertexShader.replace(
        '#include <morphtarget_vertex>',
        /* glsl */ `
      #include <morphtarget_vertex>
      vWall=transformed;
      vSlot=0;
      #ifdef USE_INSTANCING
        vSlot=gl_InstanceID+1;
      #endif
      float wear = smoothstep(.015,.18,dot(position-transformed,normalize(position)));
      vColor.rgb *= 1.-wear*vec3(.33,.49,.38);
    `
      )
    shader.fragmentShader =
      'uniform sampler2D holds; varying vec3 vWall; flat varying int vSlot;\n' +
      shader.fragmentShader
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
      #include <roughnessmap_fragment>
      // The shaft occludes diffuse light at the seat. A much smaller
      // meniscus glints where its oil touches the spines.
      float shadow=0.,wet=0.;
      vec3 face=normalize(vWall);
      for (int i=0;i<4;i++) {
        vec4 site=texelFetch(holds,ivec2(i,vSlot),0);
        float rim=dot(site.xyz,face);
        shadow=max(shadow,site.w*smoothstep(.964,.999,rim));
        wet=max(wet,site.w*smoothstep(.984,.998,rim));
      }
      roughnessFactor=mix(roughnessFactor,.19,wet);
      diffuseColor.rgb*=1.-shadow*vec3(.39,.5,.61);
    `
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
      float grazing=1.-max(0.,dot(normal,normalize(vViewPosition)));
      outgoingLight+=diffuseColor.rgb*vec3(.24,.21,.085)*(.71+grazing*grazing);
      outgoingLight+=wet*(.76*reflectedLight.directSpecular+vec3(.112,.063,.012)*grazing);
      #ifdef USE_BUMPMAP
        float cell=texture2D(bumpMap,vBumpMapUv).r;
        outgoingLight*=1.+(cell-.5)*vec3(.24,.34,.52);
      #endif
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
  const relief = new T.DataTexture(new Uint8Array(196 * 124), 196, 124, T.RedFormat)
  relief.wrapS = T.RepeatWrapping
  relief.minFilter = T.LinearMipmapLinearFilter
  relief.magFilter = T.LinearFilter
  relief.generateMipmaps = true
  const far = shell()
  const bodyCount = far.attributes.position.count
  const weathering = colors.map(() => [0.16 + 0.84 * Math.sqrt(rng()), rng(), 0.12 + 0.86 * rng()])
  const holds = new T.DataTexture(new Float32Array(count * 16), 4, count, T.RGBAFormat, T.FloatType)
  const others = instances(parent, wax(holds, relief), count - 1, far, false)
  others.frustumCulled = false
  const grain = new T.Group()
  parent.add(grain)
  const material = wax(holds)
  // Both shells share the same spine roots. The neighbours use four-sided
  // tips and one instanced draw, so their profiles survive a rack focus.
  const high = [shell(relief)],
    medium = [far]
  relief.needsUpdate = true
  const straight = V(0, 1, 0)
  const tip = spine(true),
    coarse = spine(false)
  const transform = new T.Matrix4()
  const q = new T.Quaternion()
  // Row zero is the tracked grain. Neighbours occupy their current draw
  // slots. Rotate the guard tips back into each spinning grain's own frame.
  const contactAxis = V()
  function touch(slot, grip, pose, center, radius) {
    const data = holds.image.data
    if (!slot) {
      data.fill(0)
      holds.needsUpdate = true
    }
    if (!grip?.load) return
    q.copy(pose).invert()
    for (const [i, site] of grip.sites.entries()) {
      const j = slot * 16 + 4 * i
      const gap = contactAxis.subVectors(site, center).length() / radius
      contactAxis.normalize().applyQuaternion(q).toArray(data, j)
      data[j + 3] = smooth(0.36, 1, grip.pressure[i]) * smooth(1.28, 1.02, gap)
    }
  }
  for (let i = 0; i < 175; i++) {
    const y = (i + 0.15 + 0.7 * rng()) / 87.5 - 1,
      r = sqrt(1 - y * y)
    const a = i * golden + (0.22 * (rng() - 0.5)) / Math.max(r, 0.38) + 0.17 * sin(6 * y)
    const n = V(r * cos(a), y, r * sin(a))
    if (furrow(n.x, n.y, n.z).seam > 0.11) continue
    const foot = n
      .clone()
      .multiply(V(1.017, 0.957, 1))
      .multiplyScalar(0.978)
    const width = 0.54 + 0.7 * rng()
    const length = 0.59 + 0.84 * rng()
    const bend = 0.012 + 0.057 * rng()
    const broken = rng() < 0.15 ? 0.044 + 0.042 * rng() : 0
    q.setFromUnitVectors(straight, n).multiply(new T.Quaternion().setFromAxisAngle(straight, TAU * rng()))
    transform.compose(foot, q, V(width, length, width))
    high.push(tip(transform, bend, broken))
    medium.push(coarse(transform, bend, broken))
  }
  const fine = weather(mergeGeometries(high), high[0].attributes.position.count, high.length - 1)
  const nearby = weather(mergeGeometries(medium), bodyCount, medium.length - 1)
  weather(far, bodyCount)
  const wall = mesh(grain, fine, material, false)
  others.layers.enable(MICRO_CASTERS)
  wall.layers.enable(MICRO_CASTERS)
  function select(id, order) {
    wall.morphTargetInfluences = weathering[id]
    for (const [index, other] of order.entries())
      others.setMorphAt(index, { morphTargetInfluences: weathering[other] })
    others.morphTexture.needsUpdate = true
  }
  // At a few pixels across, individual spines are below the sampling limit.
  // Share the neighbour mesh in wide shots, retaining the grain's own pose.
  function detail(camera) {
    const near = !camera || grain.scale.x * camera.zoom > 0.0031 * camera.position.distanceTo(grain.position)
    wall.geometry = near ? fine : far
    others.geometry = near ? nearby : far
    return near
  }
  return { grain, others, material, colors, detail, select, touch }
}
