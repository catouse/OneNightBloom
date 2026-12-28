import { mix, random, smooth } from './anatomy.js'
import { sites } from './acoustics.js'

// One second per phrase in calls.mp3. The two near plants shelter
// different insects. The lamp reaches the fern on the right first.
const insects = {
  shrub: { first: 0, count: 4, pitch: 0.83, gain: 0.23 },
  fern: { first: 14, count: 4, pitch: 0.93, gain: 0.32 },
  stem: { first: 0, count: 4, pitch: 1.03, gain: 0.15 },
  wall: { first: 0, count: 4, pitch: 0.92, gain: 0.21 },
}
const frogs = [
  { site: 'palm', first: 4, count: 4, pitch: 0.89, gain: 0.36 },
  { site: 'pool', first: 8, count: 3, pitch: 1.04, gain: 0.38 },
  { site: 'wall', first: 11, count: 3, pitch: 0.97, gain: 0.39 },
  { site: 'pond', first: 18, count: 3, pitch: 0.91, gain: 0.22 },
]
const exposure = { shrub: 0.42, fern: 1, stem: 0.66, wall: 0.12, palm: 0.38, pool: 0.25, pond: 0, ridge: 0 }

function call(animal, site, rand, level = 1) {
  return {
    site,
    offset: animal.first + Math.floor(rand() * animal.count),
    rate: animal.pitch * (0.96 + 0.08 * rand()),
    gain: animal.gain * level * (0.8 + 0.36 * rand()),
  }
}

// Keep a separate audio clock and random sequence for each patch. A gust
// in the shrub must not reschedule a distant tree frog or age the flowers.
export class Chorus {
  constructor(seed) {
    const rand = (this.rand = random(seed))
    this.frog = 1.6 + rand() * 4
    this.reply = null
    this.patches = {}
    for (const site of Object.keys(exposure)) {
      const roll = random(rand() * 0x100000000)
      this.patches[site] = {
        roll,
        next: 0.8 + roll() * 8,
        phase: roll() * 20,
        gap: 5 + roll() * 29,
        length: 4 + roll() * 4,
        onset: -10,
        until: -10,
        near: false,
        probe: false,
      }
    }
  }

  clear() {
    this.reply = null
    this.bright = false
    for (const patch of Object.values(this.patches)) {
      patch.until = -10
      patch.probe = patch.near = false
    }
  }

  startle(site, now, seconds) {
    const patch = this.patches[site]
    if (!patch.probe) patch.onset = now
    patch.until = Math.max(patch.until, now + seconds * (0.8 + 0.5 * patch.roll()))
    patch.probe = true
  }

  quiet(site, now) {
    const patch = this.patches[site]
    return patch.probe && now >= patch.onset
  }

  update(now, { dark, gust = 0, lamp = 0, moth }) {
    const levels = {}
    const calls = []
    // The same lamp setting that interrupts a visit reaches the exposed fern.
    const intensity = smooth(0.5, 0.98, lamp)
    if (lamp >= 0.8 && !this.bright) this.startle('fern', now, 2.8)
    this.bright = lamp >= 0.8
    for (const [site, patch] of Object.entries(this.patches)) {
      const { roll } = patch
      const light = intensity * exposure[site]
      const animal = insects[site]
      if (animal && moth) {
        const range = sites[site].distanceTo(moth.pos)
        if (moth.support > 0.85 || range > 16) patch.near = false
        else if (!patch.near && range < 12 && moth.support < 0.55) {
          this.startle(site, now, 2.1)
          patch.near = true
        }
      }
      if (now >= patch.gap + patch.length) {
        patch.gap = now + 12 + roll() * 29
        patch.length = 4 + roll() * 4
      }
      const t = now - patch.gap
      const lull = smooth(0, 1.4, t) * smooth(patch.length, patch.length - 1.9, t)
      const s = now + patch.phase
      const swell = 0.95 + 0.13 * Math.sin(0.39 * s) + 0.09 * Math.sin(0.81 * s)
      // At quarter speed a gust can outlast both silences. Leave time
      // for the shrub's first call before the sheltered stem replies.
      const windy = gust > 0.45 && (site === 'shrub' || site === 'stem')
      if (patch.probe && (windy || (this.bright && site === 'fern'))) {
        patch.until = Math.max(patch.until, now + (site === 'stem' ? 2.5 : 0.38))
      }
      const recovery = now < patch.onset ? 1 : smooth(0, 2.4, now - patch.until)
      levels[site] = swell * (1 - 0.82 * lull) * (1 - 0.9 * light) * mix(0.06, 1, recovery)
      if (!animal) continue

      if (patch.probe && now >= patch.until) {
        patch.probe = false
        patch.next = now + 1.4 + 2.8 * roll()
        if (now - patch.until > 0.6) continue
        // A short tentative call can bring a nearby, still quiet patch back.
        const note = call(animal, site, roll, 0.58)
        if (animal.first === 0) note.offset = 1
        calls.push(note)
        for (const [other, neighbour] of Object.entries(this.patches)) {
          if (!neighbour.probe || sites[site].distanceTo(sites[other]) > 45) continue
          neighbour.until = Math.min(neighbour.until, now + 0.75 + 1.35 * roll())
        }
      } else if (!patch.probe && now >= patch.next) {
        if (now - patch.next < 0.6 && roll() < levels[site]) calls.push(call(animal, site, roll, mix(0.68, 1, dark)))
        patch.next = now + (5.1 + 8.2 * roll()) * mix(1.75, 1, dark)
      }
    }

    const rand = this.rand
    if (this.reply && now >= this.reply.at) {
      const { animal, at } = this.reply
      if (levels[animal.site] > 0.5 && now - at < 0.6) calls.push(call(animal, animal.site, rand, 0.59))
      this.reply = null
    }
    if (now >= this.frog) {
      const animal = frogs[Math.floor(rand() * frogs.length)]
      if (now - this.frog < 0.6 && rand() < (0.09 + 0.91 * dark) * levels[animal.site]) {
        calls.push(call(animal, animal.site, rand))
        if (rand() < 0.59) {
          const site = animal.site === 'pool' || animal.site === 'pond' ? 'ridge' : 'pond'
          this.reply = { animal: { ...animal, site, pitch: animal.pitch * 0.83 }, at: now + 0.84 + rand() * 1.47 }
        }
      }
      this.frog = now + 3.4 + rand() * 6.3 + 4 * (1 - dark)
    }
    return { calls, levels }
  }
}
