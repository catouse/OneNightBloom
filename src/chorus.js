import { mix, random, smooth } from './anatomy.js'

// One second per phrase in calls.mp3, with quiet margins on either side.
// Each animal has its own patch of foliage and a fairly stable pitch.
const crickets = [
  { site: 'shrub', first: 0, count: 4, pitch: 0.83 },
  { site: 'fern', first: 0, count: 4, pitch: 1.03 },
  { site: 'wall', first: 0, count: 4, pitch: 0.92 },
]
const frogs = [
  { site: 'palm', first: 4, count: 4, pitch: 0.89 },
  { site: 'pool', first: 8, count: 3, pitch: 1.04 },
  { site: 'wall', first: 11, count: 3, pitch: 0.97 },
]

// The simulation chooses who is active. Breath, calls and replies use
// the audio clock, even when the time-lapse is stopped at either end.
export class Chorus {
  constructor(seed) {
    const rand = (this.rand = random(seed))
    this.cricket = 0.7 + rand() * 2.4
    this.frog = 1.6 + rand() * 4
    this.hush = 13 + rand() * 16
    this.duration = 4 + rand() * 3
    this.phase = rand() * 20
    this.reply = null
  }

  update(now, dark, disturbance) {
    const rand = this.rand
    if (now > this.hush + this.duration) {
      this.hush = now + 16 + rand() * 27
      this.duration = 4 + rand() * 3
    }
    const t = now - this.hush
    const hush = smooth(0, 1.4, t) * smooth(this.duration, this.duration - 2.2, t)
    const activity = (1 - 0.78 * hush) * (1 - 0.47 * disturbance)
    const calls = []
    function call(animal, level) {
      calls.push({
        site: animal.site,
        offset: animal.first + Math.floor(rand() * animal.count),
        rate: animal.pitch * (0.96 + 0.08 * rand()),
        gain: level * (0.73 + 0.43 * rand()),
      })
    }

    if (now >= this.cricket) {
      if (rand() < activity) call(crickets[Math.floor(rand() * crickets.length)], mix(0.16, 0.24, dark))
      this.cricket = now + 1.1 + (1 + rand() * 4.4) * (1 - 0.58 * dark)
    }
    if (this.reply && now >= this.reply.at) {
      const { animal, at } = this.reply
      if (activity > 0.54 && now - at < 0.6) call(animal, 0.24)
      this.reply = null
    }
    if (now >= this.frog) {
      const animal = frogs[Math.floor(rand() * frogs.length)]
      if (rand() < (0.09 + 0.91 * dark) * activity) {
        call(animal, 0.39)
        if (rand() < 0.59) {
          // A quieter frog with the same call answers from across the garden.
          const site = animal.site === 'pool' ? 'ridge' : 'pond'
          this.reply = { animal: { ...animal, site, pitch: animal.pitch * 0.83 }, at: now + 0.84 + rand() * 1.47 }
        }
      }
      this.frog = now + 3.4 + rand() * 6.3 + 4 * (1 - dark)
    }
    const s = now + this.phase
    return {
      calls,
      cicadas: activity * (0.92 + 0.13 * Math.sin(0.36 * s) + 0.08 * Math.sin(0.82 * s)),
      insects: activity * (0.96 + 0.15 * Math.sin(0.47 * s) - 0.09 * Math.sin(0.21 * s)),
    }
  }
}
