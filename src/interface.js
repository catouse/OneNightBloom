import { END, FPS } from './simulation.js'

const $ = (selector) => document.querySelector(selector)
const icon = (el, name) => el.querySelector('use').setAttribute('href', '#' + name + 'Icon')
function label(button, text) {
  button.title = text
  button.setAttribute('aria-label', text)
}
function content(el, value) {
  if (el.textContent !== value) el.textContent = value
}
const phases = [
  [0, '含苞'],
  [26, '初绽'],
  [50, '盛放'],
  [71, '访花'],
  [103, '授粉'],
  [120, '夜深'],
]

export function clockText(t) {
  const minutes = 18 * 60 + Math.floor(2 * t)
  return Math.floor(minutes / 60) + ':' + String(minutes % 60).padStart(2, '0')
}

function describe(mode, p, w, selected) {
  const place = w.pollen[selected].place
  const landed = w.pollen.filter((g) => g.place === 'stigma').length
  const tooBright = p.env.lamp >= 0.8
  const interrupted = w.state === 'withdraw'
  if (p.t >= END && !landed && mode === 'moth') {
    return ['天蛾', '今夜未能授粉，回拨时间再试']
  }
  if (mode === 'pollen') {
    const load = w.pollen.filter((g) => g.place === 'coat').length
    if (place === 'stigma') return ['柱头', '第二朵昙花已接收 ' + landed + ' 粒花粉']
    if (place === 'air') return ['花粉', '脱离绒毛，正在随风飘落']
    if (place === 'fallen')
      return ['花粉', w.pollen[selected].leaf === undefined ? '这粒花粉落在庭院中' : '这粒花粉落在叶面上']
    if (p.t >= END) return place === 'coat' ? ['天蛾胸毛', '这粒花粉留在了绒毛上'] : ['花药', '这粒花粉没有被带走']
    if (place === 'coat') {
      if (tooBright) return ['天蛾胸毛', '天蛾避开强光，调暗后会再次靠近']
      if (interrupted) return ['天蛾胸毛', '天蛾暂时飞离，仍携带着花粉']
      if (w.state === 'patrol') return ['天蛾胸毛', '天蛾带着花粉在花间盘旋']
      if (w.visited === 1)
        return ['天蛾胸毛', landed ? '这粒仍在绒毛上，已有 ' + landed + ' 粒落粉' : '绒毛轻扫柱头']
      if (w.state === 'sip') return ['天蛾胸毛', '绒毛上沾了 ' + load + ' 粒花粉']
      return ['天蛾胸毛', '携带 ' + load + ' 粒花粉飞向另一朵花']
    }
    if (w.visited !== -1) {
      const taken = w.pollen.filter((g) => g.picked).length
      return ['花药', taken ? '这粒仍在花药上，天蛾已带走 ' + taken + ' 粒' : '绒毛正在轻触花药']
    }
    if (tooBright) return ['花药', '光线过强，调暗后等待天蛾靠近']
    if (interrupted) return ['花药', '天蛾飞离，花粉仍在花药上']
    return ['花药', w.state === 'probe' ? '天蛾正在展开口器' : '花粉附着在花药上']
  }
  if (mode === 'moth' || mode === 'scent') {
    if (tooBright && w.state !== 'rest') return ['天蛾', '光线过强，在花外徘徊']
    if (w.casting) return ['天蛾', '气味断了，正在横向搜索']
    if (w.state === 'patrol' && w.signals[w.target] > 0.1) return ['天蛾', '触角感到一缕花香']
    if (mode === 'scent' && !w.plumes.some((s) => s.length)) return ['天蛾', '昙花还未散发花香']

    const state = {
      patrol: '在花丛间徘徊',
      search: '循着花香逆风靠近',
      probe: '伸足，展开口器',
      sip: '口器已探进花心，正在吸蜜',
      cross: '携带花粉飞向另一朵花',
      withdraw: '受到干扰，暂时离开',
      leave: '吸蜜后离开花心',
      rest: '在庭院里盘旋',
    }
    return ['天蛾', state[w.state]]
  }
  if (mode === 'beetle') return ['叶甲', p.crawl > 0.01 ? '沿着叶脉爬行' : '停在带露的叶片上']
  if (mode === 'eye' || mode === 'farEye') return ['天蛾复眼', '小眼紧密排列在弧形表面']
  if (mode === 'drop') {
    const { drops, impact, merged } = p.water
    const d = drops[0]
    if (d.place === 'leaf')
      return ['露珠', (p.step - impact) / FPS < 1.75 ? '叶片接住水滴，轻轻回弹' : '水滴停在叶脉间']
    if (d.place === 'ground') return ['露珠', '水滴落入庭院']
    if (d.place === 'air') return ['露珠', '水滴离开花尖']
    if (p.water.bridge) return ['露珠', '两滴露水开始合并']
    if (merged !== null) return ['露珠', d.v < 0.79 ? '两滴露水合成一滴' : '水滴沿花脉滑向花尖']
    return ['露珠', d.speed > 0.02 ? '花瓣倾斜，露珠开始滚动' : '露珠附在花瓣上']
  }
  if (mode === 'dew') return ['露珠', '叶脉的影像在水滴里弯折']
  if (mode.startsWith('firefly'))
    return ['萤火虫', p.env.brightness > 0.7 ? '周围太亮，腹部光芒变暗' : '腹部的发光器明暗交替']
  if (mode === 'manual' || mode === 'home') return null
  const i = mode.startsWith('second') ? 1 : 0
  const age = p.flowers[i].age
  if (mode === 'core' || mode === 'secondCore') {
    return [
      '花蕊',
      i
        ? landed
          ? '柱头已接收 ' + landed + ' 粒花粉'
          : '柱头在花丝上方伸展'
        : !w.pollen.some((g) => g.picked)
          ? '花粉附着在金黄的花药上'
          : '部分花粉已被天蛾带走',
    ]
  }
  const text =
    age < 10
      ? '花苞正在膨大'
      : age < 22
        ? '外萼逐渐松开'
        : age < 42
          ? '外层花瓣向外弯曲'
          : age < 62
            ? '内层花瓣舒展，露出花蕊'
            : '花瓣已完全展开'
  return ['昙花', text]
}

function soundControl(ambience, show) {
  const button = $('#sound')
  if (!window.AudioContext) {
    button.hidden = true
    return
  }
  const preference = 'one-night-bloom:muted'
  let muted = false,
    started = false
  try {
    muted = localStorage.getItem(preference) === '1'
  } catch {
    // The control still works when browser storage is unavailable.
  }
  function display() {
    const audible = started && !muted
    icon(button, audible ? 'sound' : 'mute')
    label(button, audible ? '静音' : '开启环境音')
  }
  function start() {
    started = true
    display()
    ambience.play().catch(() => {
      if (muted || document.hidden) return
      muted = true
      ambience.stop()
      display()
      show('环境音暂时无法播放')
    })
  }
  function unlock(e) {
    if (started || muted || button.contains(e.target) || document.hidden) return
    if (e.type === 'pointerup' && (e.button !== 0 || !e.isPrimary)) return
    if (e.type === 'keydown' && (e.ctrlKey || e.altKey || e.metaKey || !['Space', 'Enter'].includes(e.code))) return
    start()
  }
  document.addEventListener('pointerup', unlock, true)
  document.addEventListener('keydown', unlock, true)
  button.onclick = () => {
    muted = started && !muted
    if (muted) {
      ambience.stop()
      display()
    } else start()
    try {
      localStorage.setItem(preference, muted ? '1' : '0')
    } catch {
      // Keep the choice for this page only.
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!started || muted) return
    if (document.hidden) ambience.stop(true)
    else start()
  })
}

export function setupUI(actions) {
  const player = $('#play'),
    follow = $('#follow'),
    clock = $('time'),
    speed = $('#speed')
  const dialog = $('dialog'),
    timeline = $('#timeline'),
    scrub = $('#scrub')
  const intensity = $('#intensity'),
    light = $('#light'),
    wind = $('#wind')
  const notice = $('#notice'),
    tracker = $('#tracker')
  const observer = $('#observation'),
    subject = $('#subject')
  const focusName = $('#subject strong'),
    desc = $('#subject span')
  let pop = null,
    timer,
    previousMode,
    lastStage,
    previousPlay,
    speedSet,
    previousLux,
    scrubbing = false
  const show = (text, delay = 2600) => {
    clearTimeout(timer)
    notice.textContent = text
    notice.hidden = false
    timer = setTimeout(() => (notice.hidden = true), delay)
  }
  soundControl(actions.ambience, show)
  const closePop = () => {
    if (!pop) return
    $('#' + pop.getAttribute('aria-controls')).hidden = true
    pop.setAttribute('aria-expanded', 'false')
    pop = null
  }
  for (const button of [light, speed]) {
    button.onclick = () => {
      const open = pop !== button
      closePop()
      if (open) {
        pop = button
        $('#' + pop.getAttribute('aria-controls')).hidden = false
        pop.setAttribute('aria-expanded', 'true')
      }
    }
  }
  let keyboard = false
  document.addEventListener('pointerdown', (e) => {
    keyboard = false
    if (pop && !pop.parentElement.contains(e.target)) closePop()
  })
  const speedButtons = [0.25, 0.5, 1, 2, 4, 8].map((s) => {
    const b = document.createElement('button')
    b.innerHTML = s + '× <svg aria-hidden="true"><use href="#checkIcon"/></svg>'
    b.onclick = () => {
      actions.speed(s)
      closePop()
      speed.focus({ preventScroll: true })
    }
    $('#speeds').appendChild(b)
    return b
  })
  const stages = phases.map(([t, name]) => {
    const button = document.createElement('button')
    button.textContent = name
    button.style.left = (t / END) * 100 + '%'
    button.title = clockText(t) + ' · ' + name
    button.onclick = () => actions.seek(t, true)
    $('#stages').appendChild(button)
    return button
  })
  player.onclick = actions.toggle
  scrub.onpointerdown = () => {
    scrubbing = true
    actions.scrub(true)
  }
  const stopScrub = () => {
    if (scrubbing) {
      scrubbing = false
      actions.scrub(false)
    }
  }
  window.addEventListener('pointerup', stopScrub)
  window.addEventListener('pointercancel', stopScrub)
  scrub.oninput = () => actions.seek(+scrub.value, true)
  intensity.oninput = () => {
    const value = +intensity.value
    actions.input('light', value / 100)
    content($('#lux'), value + '%')
  }
  $('#natural').onclick = () => {
    actions.input('light', 0.32)
    notice.hidden = true
  }
  wind.onclick = () => {
    if (previousPlay === 'replay') return show('回拨时间后可以再次吹动枝叶')
    if (!actions.input('wind')) show('继续播放后，微风将吹过庭院')
  }
  follow.onclick = () => actions.select(previousMode === 'pollen' ? 'home' : 'pollen', true)
  $('#home').onclick = () => actions.select('home')
  const lens = $('#lens')
  lens.onclick = () => {
    if (previousMode === 'first') actions.select('drop', true)
    else actions.select(previousMode === 'moth' ? 'scent' : 'moth')
  }
  for (const [link, mode] of [
    ['#seekScent', 'scent'],
    ['#seekDrop', 'drop'],
  ]) {
    $(link).onclick = () => {
      dialog.close()
      actions.select(mode, true)
    }
  }
  $('#guide').onclick = () => {
    closePop()
    dialog.showModal()
    actions.scrub(true)
  }
  $('#dismiss').onclick = () => dialog.close()
  $('#begin').onclick = () => {
    dialog.close()
    actions.start()
  }
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
  })
  dialog.addEventListener('close', () => actions.scrub(false))
  const expand = $('#expand'),
    app = $('#app')
  const immersive = (active) => {
    app.classList.toggle('immersive', active)
    icon(expand, active ? 'shrink' : 'expand')
    label(expand, active ? '退出沉浸观察' : '沉浸观察')
  }
  expand.onclick = async () => {
    closePop()
    if (document.fullscreenElement) return document.exitFullscreen()
    if (app.classList.contains('immersive')) return immersive(false)
    if (document.fullscreenEnabled) {
      try {
        await document.documentElement.requestFullscreen()
        return
      } catch {
        // Embedded browsers can expose the API but deny the request.
      }
    }
    immersive(true)
  }
  document.addEventListener('fullscreenchange', () => immersive(!!document.fullscreenElement))
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') keyboard = true
    if (dialog.open || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Escape') {
      if (app.classList.contains('immersive')) immersive(false)
      else if (pop) closePop()
      else actions.select('home')
    }
    if (e.code === 'Space' && !(keyboard && e.target.matches('button'))) {
      e.preventDefault()
      if (!e.repeat) actions.toggle()
    }
  })
  function update(p, w, state, shot) {
    const { playing, mode, rate } = state
    const t = p.t
    const c = clockText(t)
    if (clock.textContent !== c) {
      content(clock, c)
      scrub.setAttribute('aria-valuetext', c)
    }
    if (clock.dataset.period !== (t < 36 ? 'sun' : 'moon')) {
      clock.dataset.period = t < 36 ? 'sun' : 'moon'
      icon(clock.parentNode, clock.dataset.period)
    }
    if (!scrubbing) scrub.value = t
    timeline.style.setProperty('--progress', (t / END) * 100 + '%')
    const current = phases.findLastIndex((time) => time[0] <= t)
    if (lastStage !== current) {
      stages.forEach((b, i) => {
        b.classList.toggle('past', i <= current)
        b.classList.toggle('current', i === current)
        if (i === current) b.setAttribute('aria-current', 'step')
        else b.removeAttribute('aria-current')
      })
      lastStage = current
    }
    const play = t >= END ? 'replay' : playing ? 'pause' : 'play'
    if (previousPlay !== play) {
      icon(player, play)
      label(player, play === 'replay' ? '重新播放' : playing ? '暂停' : '播放')
      if (playing) notice.hidden = true
      previousPlay = play
    }
    if (speedSet !== rate) {
      content(speed.querySelector('span'), rate + '×')
      for (const b of speedButtons) {
        const active = parseFloat(b.textContent) === rate
        b.setAttribute('aria-pressed', active)
        b.querySelector('svg').style.opacity = active ? 1 : 0
      }
      speedSet = rate
    }
    const active = mode === 'pollen'
    if (previousMode !== mode) {
      observer.hidden = mode === 'home'
      app.dataset.detail = mode !== 'home'
      $('#home').hidden = active
      follow.setAttribute('aria-pressed', active)
      icon(follow, active ? 'back' : 'pollen')
      content(follow.querySelector('span'), active ? '返回全景' : '跟随花粉')
      lens.hidden = !['first', 'moth', 'scent'].includes(mode)
      content(lens, mode === 'first' ? '跟随露珠' : mode === 'scent' ? '收起花香' : '显示花香')
      previousMode = mode
    }
    const observation = describe(mode, p, w, state.grain)
    subject.hidden = !observation
    if (observation) {
      content(focusName, observation[0])
      content(desc, observation[1])
    }
    tracker.hidden = !active || shot.moving || Math.abs(shot.anchor.x) > 1 || Math.abs(shot.anchor.y) > 1
    if (!tracker.hidden) {
      tracker.style.left = (0.5 + shot.anchor.x / 2) * 100 + '%'
      tracker.style.top = (0.5 - shot.anchor.y / 2) * 100 + '%'
      tracker.style.width = tracker.style.height = clampRing(shot.focus / shot.zoom, shot.radius) + 'px'
    }
    wind.classList.toggle('active', p.env.gust > 0.03 || w.gustStep === w.step)
    const lamp = Math.round(p.env.lamp * 100)
    if (lamp !== previousLux) {
      intensity.value = lamp
      content($('#lux'), lamp + '%')
      $('#overlit').hidden = lamp < 80
      previousLux = lamp
    }
  }
  return { update, show }
}
const clampRing = (focus, radius) => Math.min(230, Math.max(28, (innerHeight * radius * 4.13) / focus + 15))
