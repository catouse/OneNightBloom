import * as T from 'three'
import { ANTHER, ANTHER_OFFSET, STIGMA, STIGMA_OFFSET, V, inFlower, smooth } from './anatomy.js'
import { mesh } from './geometry.js'

const organs = [ANTHER.clone().sub(ANTHER_OFFSET), STIGMA.clone().sub(STIGMA_OFFSET)]
const lengths = [0, 0, 0.37, 0.37, 0.72, 0.72, 1]
const weights = lengths.map((t) => t ** 1.43)

// Only the ventral patch needs flexible shafts. The root never moves on the
// thorax, and pressure bends the distal part more than the anchored base.
export function coat(parent, hairs, material) {
  const geometry = new T.BufferGeometry()
  const rest = new Float32Array(hairs.length * 21)
  const normals = new Float32Array(rest.length)
  const colors = new Float32Array(rest.length)
  const indices = []
  const point = V()
  hairs.forEach(({ root, n, tip, width, col }, i) => {
    const k = i * 7
    for (let j = k; j < k + 4; j += 2) indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2)
    indices.push(k + 4, k + 5, k + 6)
    lengths.forEach((t, j) => {
      const offset = (k + j) * 3
      const side = (j % 2 ? -1 : 1) * (1 - t ** 1.7)
      point
        .copy(root)
        .lerp(tip, t)
        .addScaledVector(width, side)
        .addScaledVector(n, 0.009 * Math.sin(t * Math.PI))
      point.toArray(rest, offset)
      n.toArray(normals, offset)
      const tint = 0.71 + 0.63 * t
      colors[offset] = tint * col.r
      colors[offset + 1] = tint * col.g
      colors[offset + 2] = tint * col.b
    })
  })
  const position = new T.BufferAttribute(rest.slice(), 3).setUsage(T.DynamicDrawUsage)
  geometry.setIndex(indices)
  geometry.setAttribute('position', position)
  geometry.setAttribute('normal', new T.BufferAttribute(normals, 3))
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3))
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += 0.16
  mesh(parent, geometry, material, false)
  const delta = V(),
    bent = V(),
    local = V()
  const rotation = new T.Quaternion()
  let deformed = false
  return (p, w) => {
    const m = p.moth,
      i = m.supportTarget ?? w.target,
      f = p.flowers[i]
    const inv = rotation.copy(m.q).invert()
    const organ = inFlower(f, organs[i]).sub(m.pos).applyQuaternion(inv)
    const touching = organ.y > -1.09 && m.support > 0.03
    const attached = []
    for (const g of w.pollen) {
      if (g.place === 'coat') attached.push(g)
      else if (touching && g.place === (i ? 'stigma' : 'anther')) {
        const local = inFlower(f, g.local).sub(m.pos).applyQuaternion(inv)
        attached.push({ local, radius: g.radius })
      }
    }
    if (!touching && !attached.length && !deformed) return
    deformed = touching || attached.length > 0
    const align = f.q.clone().invert().multiply(m.q)
    const scale = f.scale * f.core
    if (!i) align.premultiply(antherBasis)
    for (let h = 0; h < hairs.length; h++) {
      const { tip, n } = hairs[h]
      bent.copy(tip)
      if (touching) {
        local.subVectors(tip, organ).applyQuaternion(align)
        const d = i
          ? Math.hypot(local.x / 0.228, local.y / 0.161, local.z / 0.151)
          : Math.hypot(local.x / 0.31, local.y / 0.174, local.z / 0.174)
        const pressure = (1 - smooth(0.63, 1.32, d / scale)) * m.support
        bent.addScaledVector(n, -0.058 * pressure)
        bent.x += 0.029 * pressure
      }
      // A captured grain parts the soft hairs even after leaving the flower.
      // The same geometry relaxes as the grain rolls away or changes host.
      let compression = 0
      for (const g of attached) {
        delta.subVectors(bent, g.local)
        const r = g.radius,
          reach = r * 2.9 + 0.041,
          d2 = delta.lengthSq()
        if (d2 >= reach * reach) continue
        // Use the inward hemisphere as a stop. Adjacent fibres deflect
        // together, spreading the load over a wider patch than the grain.
        const height = delta.dot(n)
        const lateral = Math.max(0, d2 - height * height)
        const cap = Math.sqrt(Math.max(0, r * r - lateral))
        const force =
          smooth(reach * reach, 2.15 * r * r, lateral) * smooth(reach * reach, 0.47 * reach * reach, d2)
        compression = Math.max(compression, (height + cap) * force)
      }
      bent.addScaledVector(n, -compression)
      delta.subVectors(bent, tip)
      for (let j = 2; j < 7; j++) {
        const k = (7 * h + j) * 3,
          amount = weights[j]
        position.array[k] = rest[k] + delta.x * amount
        position.array[k + 1] = rest[k + 1] + delta.y * amount
        position.array[k + 2] = rest[k + 2] + delta.z * amount
      }
    }
    position.needsUpdate = true
  }
}

const antherBasis = new T.Quaternion().setFromUnitVectors(V(1, -0.04, -0.22).normalize(), V(1, 0, 0))
