import { END, smooth, wingPhase } from './anatomy.js'

// Only the two ends of the timeline keep moving. A pause in the middle
// holds the exact contact frame for inspection, including the wing stroke.
export function atRest(t, state) {
  return !state.playing && !state.scrubbing && (t === 0 || t === END)
}

// Accumulate visible wall time independently of the playback speed. When
// playback starts, ease back to the seeded pose, never fast-forward the
// simulation or run several minutes of wing beats backwards.
export class IdleMotion {
  seconds = 0
  release = 0

  update(dt, waiting) {
    if (waiting) this.seconds += dt
    else if (this.seconds) this.release += dt
    if (this.release >= 1.25) this.seconds = this.release = 0
    const t = this.seconds
    if (!t) return
    const weight = smooth(1.25, 0, this.release)
    const turn = (a) => weight * Math.atan2(Math.sin(a), Math.cos(a))
    const sway = weight * (0.76 * Math.sin(0.81 * t) + 0.24 * Math.sin(1.93 * t))
    const ripple = weight * (0.67 * Math.sin(1.21 * t) + 0.33 * Math.sin(2.69 * t))
    return {
      seconds: t,
      weight,
      sway,
      ripple,
      hover: weight * (0.78 * Math.sin(1.44 * t) + 0.22 * Math.sin(4.7 * t)),
      stroke: turn(wingPhase(t)),
      flicker: turn(23 * t),
    }
  }
}
