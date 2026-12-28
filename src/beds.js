// Long, overlapping excerpts. The ends of the recordings never meet.
// With equal-power fades, independent passages don't dip at a join.
const rise = Float32Array.from({ length: 64 }, (_, i) => Math.sin((Math.PI / 2) * (i / 63)))
const fall = rise.slice().reverse()

export function passage(duration, pitch, now, last, rand = Math.random) {
  const rate = pitch * (0.94 + 0.12 * rand())
  const span = Math.min(5.8 + rand() * 5.2, (duration * 0.68) / rate)
  const room = duration - span * rate - 0.1
  // Start in a different part of the take, especially on short canopy clips.
  let fraction = rand()
  if (last && Math.abs(fraction - last.fraction) < 0.27) fraction = (fraction + 0.5) % 1
  const join = last && last.next >= now
  const start = join ? last.next : now
  const fade = Math.min(1.45 + rand() * 1.1, span * 0.4)
  return {
    start, rate, span, fraction, fade,
    offset: 0.05 + fraction * room,
    attack: join ? last.fade : 0.34,
    next: start + span - fade,
  }
}

// One permanent spatial channel per habitat, shared by both sides of a fade.
export function createBed(context, buffer, output, pitch) {
  let last
  return (now) => {
    if (last && now + 0.65 < last.next) return
    const part = passage(buffer.duration, pitch, now, last)
    const source = context.createBufferSource()
    const envelope = context.createGain()
    source.buffer = buffer
    source.playbackRate.value = part.rate
    envelope.gain.setValueCurveAtTime(rise, part.start, part.attack)
    envelope.gain.setValueCurveAtTime(fall, part.next, part.fade)
    source.connect(envelope).connect(output)
    source.onended = () => envelope.disconnect()
    source.start(part.start, part.offset)
    source.stop(part.start + part.span)
    last = part
  }
}

// A very occasional twig, falling leaf or drip outside the frame.
// Never use the close-up sound of the tracked droplet here.
const details = [
  { first: 14, count: 2, sites: ['crown', 'palm'], gain: 0.17 },
  { first: 16, count: 2, sites: ['wall', 'wood', 'shrub'], gain: 0.14 },
  { first: 18, count: 3, sites: ['pool', 'pond', 'palm'], gain: 0.19 },
]

export function detail(last, dark, rand = Math.random) {
  const kind = rand() < 0.17 + 0.33 * dark ? 2 : Math.floor(rand() * 2)
  const { first, count, sites, gain } = details[kind]
  let offset = first + Math.floor(rand() * count)
  if (offset === last) offset = first + ((offset - first + 1) % count)
  return {
    offset,
    site: sites[Math.floor(rand() * sites.length)],
    gain: gain * (0.7 + 0.55 * rand()),
    rate: 0.8 + 0.31 * rand(),
    interval: 7 + 17 * rand(),
  }
}
