import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { V } from './simulation.js'

export const Y = V(0, 1, 0)
export const Z = V(0, 0, 1)
// Also visible to the close light camera. Keep the normal picking layer.
export const MICRO_CASTERS = 1
export const unit = new T.SphereGeometry(1, 20, 13)
const transform = new T.Object3D()
const tint = new T.Color()

export function instance(batch, index, pos, x, y = x, z = x, direction, color) {
  transform.position.copy(pos)
  transform.scale.set(x, y, z)
  if (direction?.isQuaternion) transform.quaternion.copy(direction)
  else if (direction) transform.quaternion.setFromUnitVectors(Y, direction)
  else transform.quaternion.identity()
  transform.updateMatrix()
  batch.setMatrixAt(index, transform.matrix)
  if (color !== undefined) batch.setColorAt(index, tint.set(color))
}

export function mesh(parent, geometry, material, cast = true, receive = true) {
  const m = new T.Mesh(geometry, material)
  m.castShadow = cast
  m.receiveShadow = receive
  parent.add(m)
  return m
}

export function ellipsoid(parent, material, pos, scale, rotation) {
  const m = mesh(parent, unit, material)
  m.position.copy(pos)
  m.scale.copy(scale)
  if (rotation) m.rotation.set(...rotation)
  return m
}

export function instances(parent, material, count, geometry = unit, cast = true) {
  const m = new T.InstancedMesh(geometry, material, count)
  m.castShadow = cast
  m.receiveShadow = true
  parent.add(m)
  return m
}

export function tube(points, radii, segments = 17, sides = 7) {
  const path = new T.CatmullRomCurve3(points)
  const geometry = new T.TubeGeometry(path, segments, 1, sides, false)
  const { position, normal } = geometry.attributes
  const center = V(),
    n = V()
  for (let i = 0; i <= segments; i++) {
    const u = i / segments
    const r = typeof radii === 'function' ? radii(u) : radii
    path.getPointAt(u, center)
    for (let j = 0; j <= sides; j++) {
      const k = i * (sides + 1) + j
      n.fromBufferAttribute(normal, k).multiplyScalar(r).add(center)
      position.setXYZ(k, n.x, n.y, n.z)
    }
  }
  return geometry
}

export function combine(parent, geos, material, shade = true) {
  const geometry = mergeGeometries(geos)
  for (const g of geos) g.dispose()
  return mesh(parent, geometry, material, shade)
}

export function surface(rows, cols, fn) {
  const geometry = new T.BufferGeometry()
  const positions = [],
    uv = [],
    indices = []
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols,
        v = j / rows
      const point = fn(u, v)
      positions.push(point.x, point.y, point.z)
      uv.push(u, v)
      if (i < cols && j < rows) {
        const a = j * (cols + 1) + i,
          b = a + cols + 1
        indices.push(a, a + 1, b, a + 1, b + 1, b)
      }
    }
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.computeVertexNormals()
  return geometry
}

export function dynamicTube(parent, segments, radius, material, sides = 6) {
  const g = new T.CylinderGeometry(1, 1, 1, sides, segments, true)
  const m = mesh(parent, g, material, false)
  m.frustumCulled = false
  const { position, normal } = g.attributes
  const a = V(),
    b = V(),
    n = V(),
    tangent = V(),
    binormal = V()
  function update(points) {
    const curve = new T.CatmullRomCurve3(points)
    binormal.copy(Z)
    for (let i = 0; i <= segments; i++) {
      curve.getPoint(i / segments, b)
      curve.getTangent(i / segments, tangent)
      a.crossVectors(binormal, tangent).normalize()
      binormal.crossVectors(tangent, a).normalize()
      const r = typeof radius === 'function' ? radius(i / segments) : radius
      for (let j = 0; j <= sides; j++) {
        const theta = (j * Math.PI * 2) / sides
        const k = i * (sides + 1) + j
        n.copy(a).multiplyScalar(Math.cos(theta)).addScaledVector(binormal, -Math.sin(theta))
        normal.setXYZ(k, n.x, n.y, n.z)
        position.setXYZ(k, b.x + n.x * r, b.y + n.y * r, b.z + n.z * r)
      }
    }
    position.needsUpdate = normal.needsUpdate = true
    g.boundingSphere = null
  }
  update.mesh = m
  return update
}
