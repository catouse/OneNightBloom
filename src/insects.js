import * as T from 'three'
import { smooth, V } from './simulation.js'
import { combine, dynamicTube, ellipsoid, mesh, surface, tube } from './geometry.js'

const shell = new T.MeshStandardMaterial({ color: 0x141510, roughness: 0.31 })
const { PI, sin, cos } = Math

export function leafBeetle(blade) {
  const bug = new T.Group()
  blade.group.add(bug)
  const body = new T.MeshStandardMaterial({
    color: 0x1a7751,
    roughness: 0.29,
    metalness: 0.29,
    side: T.DoubleSide,
  })
  body.defines = { USE_UV: '' }
  body.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      float edge = pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
      vec2 cell=fract(vUv*vec2(10.,39.)+.5)-.5;
      float pit=1.-smoothstep(.04,.18,length(cell));
      float rim=pow(max(0.,cos(vUv.x*62.83)),9.);
      outgoingLight += mix(vec3(.00,.052,.043),vec3(.18,.104,.007),edge);
      outgoingLight *= (1.-.25*rim-.42*pit)*smoothstep(0.,.021,vUv.x);
      #include <opaque_fragment>
    `
    )
  }
  const paws = [],
    feelers = []
  ellipsoid(bug, shell, V(0, -0.046, 0.033), V(0.238, 0.37, 0.105))
  for (const s of [-1, 1]) {
    // The two elytra meet along the dorsal seam and wrap round the abdomen.
    mesh(
      bug,
      surface(29, 40, (u, v) => {
        const theta = u * 1.88
        const arc = sin(PI * v) ** 0.43
        const ridge = 1 - 0.028 * cos(20 * PI * u) ** 8
        return V(
          s * (0.001 + 0.274 * arc * sin(theta) * ridge),
          -0.45 + 0.752 * v,
          0.038 + 0.217 * cos(theta) * arc * ridge
        )
      }),
      body
    )
    for (let j = 0; j < 3; j++) {
      const root = V(0.155 * s, 0.16 - 0.17 * j, 0.02)
      const knee = V(0.34 * s, 0.22 - 0.21 * j, 0.092)
      const update = dynamicTube(bug, 12, (u) => 0.021 - 0.014 * u + 0.005 * sin(2 * PI * u) ** 2, shell, 6)
      paws.push({ root, knee, j, s, update })
    }
    const feeler = mesh(
      bug,
      tube([V(), V(0.12 * s, 0.13, 0.084), V(0.24 * s, 0.25, 0.15)], (u) => 0.016 - 0.008 * u, 7, 5),
      shell,
      false
    )
    feeler.position.set(0.08 * s, 0.46, 0.08)
    feelers.push(feeler)
    ellipsoid(bug, shell, V(0.13 * s, 0.422, 0.083), V(0.059, 0.055, 0.052))
  }
  ellipsoid(bug, shell, V(0, 0.28, 0.053), V(0.227, 0.171, 0.156))
  ellipsoid(bug, shell, V(0, 0.42, 0.047), V(0.157, 0.115, 0.12))
  bug.userData.subject = 'beetle'
  const basis = new T.Matrix4(),
    inverse = new T.Quaternion()
  const u = 0.516
  // The alternating tripods keep each foot locked to one leaf coordinate during stance.
  function update(p) {
    const v = 0.42 + p.walked / 17
    const root = blade.at(u, v)
    const side = blade
      .at(u + 0.001, v)
      .sub(root)
      .normalize()
    const up = side
      .clone()
      .cross(blade.at(u, v + 0.001).sub(root))
      .normalize()
    const axis = V().crossVectors(up, side).normalize()
    bug.position.copy(root).addScaledVector(up, 0.095)
    bug.quaternion.setFromRotationMatrix(basis.makeBasis(side, axis, up))
    inverse.copy(bug.quaternion).invert()
    for (const leg of paws) {
      const shift = ((leg.j + (leg.s > 0 ? 1 : 0)) % 2) * 0.5
      const stride = p.walked / 0.27 + shift
      const swing = smooth(0.52, 1, stride % 1)
      const offset = (Math.floor(stride) + swing - shift + 0.25) * 0.27
      const paw = blade.at(u + 0.04 * leg.s, 0.42 + (offset + 0.36 - leg.j * 0.32) / 17)
      paw.sub(bug.position).applyQuaternion(inverse)
      paw.z += 0.053 * sin(PI * swing)
      const ankle = paw.clone().lerp(leg.knee, 0.18)
      ankle.y -= 0.046
      leg.update([leg.root, leg.knee, ankle, paw])
    }
    const scan = p.t * 2.18 + (p.env.idle?.ripple ?? 0)
    feelers.forEach((o, i) => (o.rotation.z = 0.23 * sin(scan + i)))
  }
  return { bug, update }
}

export function lanternBeetle(scene, index) {
  const bug = new T.Group()
  scene.add(bug)
  bug.userData.subject = 'firefly' + index
  const thorax = new T.MeshStandardMaterial({ color: 0x9c3920, roughness: 0.42 })
  const tail = new T.MeshStandardMaterial({ color: 0xd9bb56, emissive: 0xffce51 })
  const film = new T.MeshStandardMaterial({
    color: 0xbdba9d,
    transparent: true,
    opacity: 0.28,
    side: T.DoubleSide,
    roughness: 0.37,
    depthWrite: false,
  })
  film.defines = { USE_UV: '' }
  film.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      float u=vUv.x, v=vUv.y;
      float edge=min(u,1.-u);
      float branch=abs(fract((u-.23*v-.075*sin(v*3.14))*5.+.5)-.5)/5.;
      float vein=1.-smoothstep(.003,.009+fwidth(u),min(branch,edge*.5));
      float sheen=pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
      outgoingLight += vec3(.09,.18,.23)*sheen;
      outgoingLight *= 1.-vein*.81;
      diffuseColor.a+=vein*.44+sheen*.24;
      #include <opaque_fragment>
    `
    )
  }
  ellipsoid(bug, shell, V(0, -0.02, -0.04), V(0.132, 0.127, 0.3))
  for (let j = 0; j < 5; j++) {
    const size = 0.137 - 0.007 * j
    ellipsoid(bug, j < 2 ? shell : tail, V(0, -0.069, 0.101 + j * 0.075), V(size, 0.094, 0.073))
  }
  ellipsoid(bug, thorax, V(0, 0.007, -0.32), V(0.168, 0.121, 0.158))
  ellipsoid(bug, shell, V(0, 0.016, -0.441), V(0.115, 0.098, 0.121))
  const outline = [],
    wings = []
  for (const s of [-1, 1]) {
    ellipsoid(bug, shell, V(0.09 * s, 0.033, -0.47), V(0.052, 0.059, 0.04))
    ellipsoid(bug, shell, V(0.124 * s, 0.111, 0.01), V(0.093, 0.057, 0.324), [-0.24, 0.34 * s, 0])
    outline.push(
      tube([V(0.045 * s, 0.036, -0.45), V(0.11 * s, 0.118, -0.544), V(0.155 * s, 0.131, -0.716)], 0.009, 7, 4)
    )
    for (let j = 0; j < 3; j++)
      outline.push(
        tube(
          [
            V(0.089 * s, 0, -0.28 + 0.127 * j),
            V(0.184 * s, -0.168, -0.26 + 0.145 * j),
            V(0.118 * s, -0.237, -0.18 + 0.177 * j),
          ],
          0.011,
          6,
          4
        )
      )
    const wing = mesh(
      bug,
      surface(28, 12, (u, v) =>
        V(
          v * 0.735,
          (0.04 + 0.018 * sin(u * PI * 4)) * sin(v * PI),
          0.185 * (2 * u - 1) * Math.sqrt(sin(PI * v)) + 0.22 * v
        )
      ),
      film,
      false
    )
    wing.position.set(0.086 * s, 0.065, -0.18)
    wings.push(wing)
  }
  combine(bug, outline, shell, false)
  const halo = new T.Sprite(
    new T.SpriteMaterial({
      color: 0xffc951,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    })
  )
  halo.material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      diffuseColor.a *= exp(-11.2*length(vUv-.5));
      #include <map_fragment>
    `
    )
  }
  halo.material.defines = { USE_UV: '' }
  halo.position.set(0, -0.09, 0.36)
  halo.scale.setScalar(2.6)
  halo.raycast = () => {}
  bug.add(halo)
  return (p) => {
    const b = p.fireflies[index]
    bug.position.copy(b.pos)
    bug.rotation.set(0.35, b.yaw, 0.32 * sin(p.t + index + (p.env.idle?.sway ?? 0)), 'YXZ')
    tail.emissiveIntensity = 4 * b.glow
    halo.material.opacity = b.glow
    const flap = 0.89 * cos(p.t * 23 + (p.env.idle?.flicker ?? 0))
    wings[0].rotation.z = PI - flap
    wings[1].rotation.z = flap
  }
}
