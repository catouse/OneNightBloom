import * as T from 'three'

// A small irradiance map for each rolling drop. Sample equal areas of
// its crown and follow the refracted light to the receiving surface.
const size = 48,
  pitch = 2 * size,
  scale = size / 4.5
const rays = Array.from({ length: 1280 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 1280),
    a = i * 2.39996323
  return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]
})
const energy = (Math.PI * scale * scale) / rays.length
const eta = 1 / 1.333

export function caustics(light) {
  const image = new Uint8Array(pitch * size)
  const map = new T.DataTexture(image, pitch, size, T.RedFormat)
  map.minFilter = map.magFilter = T.LinearFilter
  const flux = new Float32Array(size * size)
  const x = new T.Vector3(),
    y = new T.Vector3()
  function project(index, drop, foot) {
    const { normal, flow, stretch } = drop
    x.copy(light).projectOnPlane(normal)
    const sx = x.length(),
      sz = light.dot(normal)
    y.crossVectors(normal, x.normalize())
    const fx = flow.dot(x),
      fy = flow.dot(y)
    const speed = Math.sqrt(fx * fx + fy * fy)
    const elongation = 1 + 0.73 * speed,
      contraction = 1 / elongation
    const shear = (elongation - contraction) / Math.max(0.000001, speed * speed)
    flux.fill(0)
    for (const [a, b, c] of rays) {
      // The moving cap stretches along the vein. Transform the surface
      // normal by the inverse transpose of the same stretch and shear.
      const skew = shear * (a * fx + b * fy)
      const dx = a * elongation - fx * skew,
        dy = b * elongation - fy * skew
      const dz = c / stretch - 0.64 * (fx * dx + fy * dy)
      const cosine = dx * sx + dz * sz
      if (cosine <= 0) continue
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz)
      const incident = cosine * inv
      const k = (eta * incident - Math.sqrt(1 - eta * eta * (1 - incident * incident))) * inv
      const z = c * stretch
      const travel = (z + foot) / Math.max(0.05, eta * sz - k * dz)
      const slide = skew + 0.64 * z - 0.11
      const u = (a * contraction + fx * slide + travel * (k * dx - eta * sx)) * scale + size / 2 - 0.5
      const v = (b * contraction + fy * slide + travel * k * dy) * scale + size / 2 - 0.5
      if (u < 1 || v < 1 || u >= size - 2 || v >= size - 2) continue
      const i = Math.floor(u),
        j = Math.floor(v),
        p = i + j * size
      const du = u - i,
        dv = v - j
      const f = (energy * cosine * stretch) / Math.max(0.12, c)
      flux[p] += f * (1 - du) * (1 - dv)
      flux[p + 1] += f * du * (1 - dv)
      flux[p + size] += f * (1 - du) * dv
      flux[p + size + 1] += f * du * dv
    }
    // A finite light source spreads each bundle over neighbouring texels.
    for (let j = 1; j < size - 1; j++)
      for (let i = 1; i < size - 1; i++) {
        const p = i + j * size
        const sum =
          4 * flux[p] +
          2 * (flux[p - 1] + flux[p + 1] + flux[p - size] + flux[p + size]) +
          flux[p - size - 1] +
          flux[p - size + 1] +
          flux[p + size - 1] +
          flux[p + size + 1]
        image[index * size + j * pitch + i] = Math.min(255, Math.round(sum * 3.75))
      }
    map.needsUpdate = true
  }
  return { map, project }
}
