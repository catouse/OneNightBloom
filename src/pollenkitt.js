import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GRAINS, TAU, V, random } from './anatomy.js'
import { instance, instances, surface } from './geometry.js'
import { adhesion } from './pollen.js'

// Pollenkitt collects in short, uneven necks at the base of neighbouring
// spines. Embed both ends in the wall and thin the neck as the gap opens.
export function pollenkitt(parent) {
  const neck = surface(6, 11, (u, v) => {
    const a = u * TAU
    const y = 2 * v - 1
    const r = (0.54 + 0.89 * y * y) * (1 + 0.19 * Math.sin(3 * a + 2 * y) + 0.13 * Math.cos(5 * a - y))
    return V(r * Math.cos(a) + 0.29 * y * y, y, -r * Math.sin(a))
  })
  const glue = new T.MeshStandardMaterial({ color: 0xf4b446, emissive: 0x723608, roughness: 0.24 })
  const links = instances(parent, glue, (GRAINS * (GRAINS - 1)) / 2, neck, false)
  links.name = 'Pollenkitt'
  links.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const ids = (links.userData.grainIndices = [])
  const axis = V(),
    mid = V()
  return (grains, sites, near) => {
    links.visible = near
    links.count = 0
    if (!near) return
    for (let i = 1; i < grains.length; i++) {
      const a = grains[i]
      if (a.place === 'fallen') continue
      for (let j = 0; j < i; j++) {
        const b = grains[j]
        // A handoff changes local coordinates in a single simulation
        // step. The film persists until the surfaces physically part.
        if (b.place === 'fallen') continue
        const span = axis.subVectors(sites[j], sites[i]).length()
        const stick = adhesion(a, b, span)
        if (!stick) continue
        axis.normalize()
        const width = 0.32 * Math.min(a.radius, b.radius) * Math.sqrt(stick)
        const length = (span - 0.85 * (a.radius + b.radius)) * 0.5
        if (length <= 0) continue
        mid.copy(sites[i]).addScaledVector(axis, 0.85 * a.radius + length)
        ids[links.count] = a.radius > b.radius ? i : j
        instance(links, links.count++, mid, width, length, width * 0.74, axis)
      }
    }
    links.instanceMatrix.needsUpdate = true
    links.boundingSphere = null
  }
}

// A broken, irregular fleck has no simulated identity. It remains in the
// local coordinates of the tissue or hair that was brushed.
export function residue(parent, limit) {
  const rng = random(931)
  const pieces = []
  for (let i = 0; i < 7; i++) {
    const r = i ? 0.23 + rng() * 0.43 : 0.94
    const x = i ? 2.65 * rng() - 1.08 : 0
    const chip = new T.IcosahedronGeometry(1, 0)
    chip.scale(r, r * 0.61, r * 0.75).rotateY(rng() * TAU)
    chip.translate(x, r * 0.32, i ? rng() * 1.28 - 0.61 : 0)
    pieces.push(chip)
  }
  const mat = new T.MeshStandardMaterial({ color: 0xffc95b, emissive: 0x7c3706, roughness: 0.57 })
  const dust = instances(parent, mat, limit, mergeGeometries(pieces), false)
  dust.name = 'Pollen residue'
  dust.count = 0
  dust.instanceMatrix.setUsage(T.DynamicDrawUsage)
  return dust
}
