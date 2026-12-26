/**
 * 瞬连游戏大厅 · 界面音效引擎（Web Audio 实时合成）
 *
 * 声音设计说明（GAME HUB SOUND DESIGN）
 * - 调性：电子信号 × 空港广播。以纯净正弦、三角波与带通噪声构成，
 *   频率集中在 200–1600Hz，避免明亮铃音；与坦克对战「精密沙盘」的低中频机械感衔接，
 *   但更轻、更克制，只做界面反馈，不抢占游戏内音频；
 * - 全部音效短于 1.2 秒，零音频文件、零额外网络请求；
 * - 浏览器自动播放策略：首次用户手势（pointerdown / keydown）时创建 AudioContext；
 * - 静音状态写入 localStorage，刷新后保持。
 */

const MUTE_KEY = 'shunlian.sound.muted.v1'

function readMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

function writeMuted(muted) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0')
  } catch {
    /* 隐私模式 */
  }
}

class LauncherSound {
  constructor() {
    this.ctx = null
    this.master = null
    this.muted = readMuted()
    this.unlocked = false
    this.lastHoverAt = 0
    this.noiseBuffer = null
  }

  get isMuted() {
    return this.muted
  }

  setMuted(next) {
    this.muted = Boolean(next)
    writeMuted(this.muted)
    this.applyMaster()
  }

  /** 声音开关：静音前把“关闭”音效播完，避免听不到反馈 */
  toggle() {
    const next = !this.muted
    this.muted = next
    writeMuted(next)
    if (next) {
      // 先绕过静音检查播出关闭音，再在 140ms 后把总线拉到 0
      this.emit('toggle-off')
      setTimeout(() => this.applyMaster(), 140)
    } else {
      this.applyMaster()
      this.emit('toggle-on')
    }
    return next
  }

  applyMaster() {
    if (!this.ctx || !this.master) return
    const value = this.muted ? 0 : 0.8
    try {
      this.master.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02)
    } catch {
      this.master.gain.value = value
    }
  }

  /** 在用户手势里调用：创建音频上下文并预生成噪声缓冲 */
  unlock() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext
      if (!Ctor) return
      const ctx = new Ctor({ latencyHint: 'interactive' })
      const master = ctx.createGain()
      master.gain.value = this.muted ? 0 : 0.8
      master.connect(ctx.destination)
      this.ctx = ctx
      this.master = master
      this.noiseBuffer = this.makeNoiseBuffer(ctx)
      this.unlocked = true
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {})
    }
  }

  /** 播放一个界面音效；未解锁或静音时静默忽略 */
  play(id) {
    if (this.muted) return
    if (!this.ctx || !this.master) return
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().then(() => this.emit(id)).catch(() => {})
      return
    }
    this.emit(id)
  }

  /** 节流后的悬停音效，避免鼠标扫过一片卡片时变成噪音 */
  hover() {
    const now = performance.now()
    if (now - this.lastHoverAt < 65) return
    this.lastHoverAt = now
    this.play('hover')
  }

  makeNoiseBuffer(ctx) {
    const length = Math.floor(ctx.sampleRate * 0.8)
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    let last = 0
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1
      last = last * 0.86 + white * 0.14
      data[i] = last
    }
    return buffer
  }

  tone({
    freq,
    endFreq = freq,
    dur = 0.15,
    type = 'sine',
    gain = 0.15,
    attack = 0.006,
    delay = 0,
    filterFreq = 0,
    filterEnd = 0,
    q = 0.7
  }) {
    const ctx = this.ctx
    if (!ctx || !this.master) return
    const t0 = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(Math.max(20, freq), t0)
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur)
    }
    let node = osc
    if (filterFreq) {
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.Q.value = q
      filter.frequency.setValueAtTime(filterFreq, t0)
      if (filterEnd) filter.frequency.exponentialRampToValueAtTime(filterEnd, t0 + dur)
      node.connect(filter)
      node = filter
    }
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, t0)
    env.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + attack)
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    node.connect(env)
    env.connect(this.master)
    osc.start(t0)
    osc.stop(t0 + dur + 0.03)
  }

  noise({dur = 0.2, gain = 0.05, from = 600, to = 2400, delay = 0}) {
    const ctx = this.ctx
    if (!ctx || !this.master || !this.noiseBuffer) return
    const t0 = ctx.currentTime + delay
    const source = ctx.createBufferSource()
    source.buffer = this.noiseBuffer
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = 0.8
    filter.frequency.setValueAtTime(from, t0)
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + dur)
    const env = ctx.createGain()
    env.gain.setValueAtTime(0.0001, t0)
    env.gain.exponentialRampToValueAtTime(gain, t0 + 0.012)
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
    source.connect(filter)
    filter.connect(env)
    env.connect(this.master)
    source.start(t0)
    source.stop(t0 + dur + 0.02)
  }

  chord(freqs, {dur = 0.5, gain = 0.06, type = 'triangle', delay = 0} = {}) {
    freqs.forEach((freq, index) => {
      this.tone({
        freq,
        dur: dur * (1 - index * 0.06),
        type,
        gain: gain / Math.sqrt(freqs.length),
        delay: delay + index * 0.02,
        attack: 0.012
      })
    })
  }

  emit(id) {
    switch (id) {
      /* 入口：大厅背景完成一次“信号握手” */
      case 'boot':
        this.tone({ freq: 392, dur: 0.16, gain: 0.06, type: 'sine' })
        this.tone({ freq: 523.25, dur: 0.2, gain: 0.06, type: 'sine', delay: 0.1 })
        this.tone({ freq: 659.25, dur: 0.3, gain: 0.05, type: 'sine', delay: 0.2 })
        break

      /* 悬停：极轻的高频触点 */
      case 'hover':
        this.tone({ freq: 1560, endFreq: 1720, dur: 0.045, gain: 0.035, type: 'sine' })
        break

      /* 按下：低中频机械轻触 */
      case 'press':
        this.tone({ freq: 340, endFreq: 250, dur: 0.09, gain: 0.11, type: 'triangle' })
        this.noise({ dur: 0.03, gain: 0.025, from: 1400, to: 600 })
        break

      /* 选中卡片 / 切换标签 */
      case 'select':
        this.tone({ freq: 520, endFreq: 660, dur: 0.13, gain: 0.1, type: 'triangle' })
        this.tone({ freq: 988, dur: 0.07, gain: 0.03, type: 'sine', delay: 0.06 })
        break

      /* 返回：下行两音 */
      case 'back':
        this.tone({ freq: 560, endFreq: 420, dur: 0.13, gain: 0.08, type: 'triangle' })
        this.tone({ freq: 320, dur: 0.16, gain: 0.06, type: 'sine', delay: 0.09 })
        break

      /* 打开详情：上扬信号 */
      case 'open':
        this.tone({ freq: 380, endFreq: 560, dur: 0.16, gain: 0.08, type: 'sine' })
        this.tone({ freq: 760, dur: 0.08, gain: 0.03, type: 'sine', delay: 0.1 })
        break

      /* 启动游戏：本套音效的主角，上行扫描 + 低频落定 + 和弦锁定 */
      case 'launch':
        this.noise({ dur: 0.62, gain: 0.06, from: 300, to: 2800 })
        this.tone({
          freq: 120,
          endFreq: 460,
          dur: 0.58,
          gain: 0.08,
          type: 'sawtooth',
          filterFreq: 620,
          filterEnd: 3000
        })
        this.tone({ freq: 65, dur: 0.95, gain: 0.16, type: 'sine', attack: 0.02 })
        this.chord([293.66, 440, 587.33], { dur: 0.62, gain: 0.07, type: 'triangle', delay: 0.26 })
        this.tone({ freq: 1174.66, dur: 0.16, gain: 0.03, type: 'sine', delay: 0.4 })
        this.tone({ freq: 980, endFreq: 820, dur: 0.08, gain: 0.05, type: 'triangle', delay: 0.66 })
        break

      /* 复制成功：双 ping */
      case 'copy':
        this.tone({ freq: 1244.5, dur: 0.06, gain: 0.06, type: 'sine' })
        this.tone({ freq: 1661.2, dur: 0.09, gain: 0.05, type: 'sine', delay: 0.07 })
        break

      /* 开始匹配：四步上行脉冲 */
      case 'match-start':
        ;[220, 330, 440, 660].forEach((freq, index) => {
          this.tone({
            freq,
            dur: 0.09,
            gain: 0.07,
            type: 'triangle',
            delay: index * 0.075,
            attack: 0.004
          })
        })
        this.noise({ dur: 0.4, gain: 0.025, from: 500, to: 2200, delay: 0.08 })
        break

      /* 配对成功：低频撞击 + 暗色和弦 + 信号泛音 */
      case 'match-found':
        this.tone({ freq: 62, endFreq: 48, dur: 0.42, gain: 0.18, type: 'sine', attack: 0.01 })
        this.chord([293.66, 440, 587.33, 880], { dur: 0.85, gain: 0.075, type: 'triangle', delay: 0.05 })
        this.noise({ dur: 0.3, gain: 0.03, from: 1800, to: 500, delay: 0.02 })
        this.tone({ freq: 1760, dur: 0.22, gain: 0.018, type: 'sine', delay: 0.22 })
        break

      /* 倒计时滴答 */
      case 'tick':
        this.tone({ freq: 1046.5, dur: 0.035, gain: 0.045, type: 'sine' })
        break

      /* 错误提示：低沉双短蜂鸣 */
      case 'error':
        this.tone({ freq: 196, endFreq: 170, dur: 0.14, gain: 0.09, type: 'square', filterFreq: 900 })
        this.tone({ freq: 196, endFreq: 170, dur: 0.14, gain: 0.08, type: 'square', filterFreq: 900, delay: 0.18 })
        break

      /* 声音开关 */
      case 'toggle-on':
        this.tone({ freq: 660, endFreq: 990, dur: 0.12, gain: 0.07, type: 'sine' })
        break
      case 'toggle-off':
        this.tone({ freq: 660, endFreq: 440, dur: 0.12, gain: 0.07, type: 'sine' })
        break

      default:
        break
    }
  }

  dispose() {
    if (this.ctx) {
      this.ctx.close().catch(() => {})
    }
    this.ctx = null
    this.master = null
    this.unlocked = false
  }
}

export const sound = new LauncherSound()

const SOUND_ON_ICON = `
<svg viewBox="0 0 18 18" width="16" height="16" fill="none" aria-hidden="true">
  <path d="M2.6 6.6h2.6L8.5 4v10L5.2 11.4H2.6V6.6Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>
  <path d="M11 6.4a3.2 3.2 0 0 1 0 5.2M12.9 4.6a6 6 0 0 1 0 8.8" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
</svg>`

const SOUND_OFF_ICON = `
<svg viewBox="0 0 18 18" width="16" height="16" fill="none" aria-hidden="true">
  <path d="M2.6 6.6h2.6L8.5 4v10L5.2 11.4H2.6V6.6Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>
  <path d="m11.2 6.8 4.4 4.4M15.6 6.8l-4.4 4.4" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/>
</svg>`

/** 顶栏声音按钮标记 */
export function soundToggleHtml(extraClass = '') {
  return (
    `<button type="button" class="hub-sound ${extraClass}" data-sound-toggle ` +
    `aria-label="切换界面音效" title="界面音效"></button>`
  )
}

/** 同步所有声音按钮的图标与状态 */
export function syncSoundToggle(root) {
  root.querySelectorAll('[data-sound-toggle]').forEach(button => {
    button.innerHTML = sound.isMuted ? SOUND_OFF_ICON : SOUND_ON_ICON
    button.classList.toggle('is-muted', sound.isMuted)
    button.setAttribute('aria-pressed', sound.isMuted ? 'false' : 'true')
    button.title = sound.isMuted ? '界面音效已关闭' : '界面音效已开启'
  })
}

const SOUND_HOST_SELECTORS = ['.deck-top-right', '.hub-top-right', '.lib-top-actions']

/**
 * 把声音开关挂到当前界面的顶栏；找不到容器时退化为右下角悬浮按钮。
 * 平台 UI 的顶栏结构可能随版本变化，因此这里按候选选择器查找。
 */
export function mountSoundControl(root) {
  if (root.querySelector('[data-sound-toggle]')) {
    syncSoundToggle(root)
    return
  }
  const host = SOUND_HOST_SELECTORS.map(selector => root.querySelector(selector)).find(Boolean)
  const holder = document.createElement('span')
  holder.innerHTML = soundToggleHtml('deck-sound')
  const button = holder.firstElementChild
  if (!button) return
  if (host) {
    host.prepend(button)
  } else {
    button.classList.add('sound-fixed')
    button.style.position = 'fixed'
    button.style.right = '18px'
    button.style.bottom = '18px'
    button.style.zIndex = '80'
    button.style.background = 'rgba(7, 12, 23, 0.9)'
    document.body.appendChild(button)
  }
  syncSoundToggle(root)
}

const boundRoots = new WeakSet()

/**
 * 给一个界面绑定统一的音效交互：
 * - 悬停按钮 / 卡片：轻触音
 * - 按下按钮：机械点击音
 * - 声音按钮：开关音效
 *
 * 用事件委托 + WeakSet 保证同一个 #app 根节点只绑定一次，
 * 切换视图时不会叠加多层监听。
 */
export function bindSoundUi(root) {
  if (!boundRoots.has(root)) {
    boundRoots.add(root)
    root.addEventListener('pointerover', event => {
      const target = event.target.closest('button, a, .game-tile')
      if (target && !target.disabled) sound.hover()
    })
    root.addEventListener('pointerdown', event => {
      const target = event.target.closest('button')
      if (target && !target.disabled) sound.play('press')
    })
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-sound-toggle]')
      if (!button) return
      sound.toggle()
      syncSoundToggle(root)
    })
  }
  syncSoundToggle(root)
}

let bound = false

/** 在应用入口调用一次：首次用户手势解锁音频 */
export function bindSoundUnlock() {
  if (bound) return
  bound = true
  const unlock = () => sound.unlock()
  document.addEventListener('pointerdown', unlock, { once: true, capture: true })
  document.addEventListener('keydown', unlock, { once: true, capture: true })
}