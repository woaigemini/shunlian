/**
 * 瞬连 · 游戏全屏覆盖层
 *
 * 游戏不再跳出游戏库，而是在浏览器视口最上层以独立 iframe 窗口启动：
 * - 覆盖层 z-index 使用 CSS 最大值，且打开时隐藏底层游戏库，永不与页面元素冲突；
 * - 平台顶栏独立占位（不覆盖游戏画面），游戏 iframe 在其下方完整铺满；
 * - 打开时尝试进入浏览器全屏；按 Esc / 退出按钮 / 游戏内「返回游戏库」均可退出；
 * - 退出后销毁 iframe，游戏音频与主循环随之停止。
 */

const EXIT_MESSAGE = 'shunlian:exit-game'

function withEmbedParams(entry) {
  const url = new URL(entry, window.location.href)
  url.searchParams.set('from', 'platform')
  url.searchParams.set('embed', '1')
  return url.href
}

export function openGameOverlay({ game, entry, onExit } = {}) {
  if (!entry) throw new Error('缺少游戏入口')

  const overlay = document.createElement('div')
  overlay.className = 'game-overlay'
  overlay.id = 'gameOverlay'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', `${game?.name || '游戏'} · 全屏游戏窗口`)
  overlay.innerHTML = `
    <header class="game-overlay-topbar">
      <span class="game-overlay-brand"><i aria-hidden="true"></i>瞬连 · ${game?.name || '游戏'}</span>
      <span class="game-overlay-hint">按 <kbd>Esc</kbd> 退出游戏</span>
      <button class="game-overlay-exit" type="button" data-game-exit>
        <span>退出游戏</span><kbd>Esc</kbd>
      </button>
    </header>
    <div class="game-overlay-stage">
      <iframe
        class="game-overlay-frame"
        title="${game?.name || '游戏'}"
        allow="autoplay; fullscreen; gamepad; clipboard-write"
        allowfullscreen
      ></iframe>
      <div class="game-overlay-loading" aria-live="polite">
        <span class="game-overlay-spinner" aria-hidden="true"></span>
        <strong class="game-overlay-loading-title">正在部署战场</strong>
        <small class="game-overlay-loading-detail">按 Esc 可退出游戏</small>
        <button class="game-overlay-retry" type="button" data-game-retry hidden>重新加载游戏</button>
      </div>
    </div>
  `

  const frame = overlay.querySelector('.game-overlay-frame')
  const loadingTitle = overlay.querySelector('.game-overlay-loading-title')
  const loadingDetail = overlay.querySelector('.game-overlay-loading-detail')
  const retryBtn = overlay.querySelector('[data-game-retry]')
  let closed = false
  // 进入游戏前平台可能已把整页切到浏览器全屏，此时按 Esc 退出全屏也应关闭游戏
  let fullscreenEntered = Boolean(document.fullscreenElement)
  let slowTimer = 0
  let timeoutTimer = 0

  const clearLoadingTimers = () => {
    clearTimeout(slowTimer)
    clearTimeout(timeoutTimer)
  }

  const armLoadingTimers = () => {
    clearLoadingTimers()
    slowTimer = window.setTimeout(() => {
      if (loadingTitle) loadingTitle.textContent = '正在加载游戏资源'
      if (loadingDetail) loadingDetail.textContent = '网络较慢，仍在加载，请稍候…'
    }, 8000)
    timeoutTimer = window.setTimeout(() => {
      if (loadingDetail) loadingDetail.textContent = '加载时间过长，请检查网络后重试'
      retryBtn.hidden = false
    }, 35000)
  }

  const reloadFrame = () => {
    if (closed) return
    overlay.classList.remove('is-ready')
    retryBtn.hidden = true
    if (loadingTitle) loadingTitle.textContent = '正在重新部署战场'
    if (loadingDetail) loadingDetail.textContent = '按 Esc 可退出游戏'
    const url = new URL(withEmbedParams(entry))
    url.searchParams.set('retry', String(Date.now()))
    frame.src = url.href
    armLoadingTimers()
  }

  const close = () => {
    if (closed) return
    closed = true
    clearLoadingTimers()
    document.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('message', onMessage)
    document.removeEventListener('fullscreenchange', onFullscreenChange)
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {})
    }
    // 先移除 iframe 文档，确保游戏循环、音频与联机全部停止
    frame.src = 'about:blank'
    overlay.remove()
    document.documentElement.classList.remove('game-open')
    onExit?.()
  }

  function onKeyDown(event) {
    if (event.key !== 'Escape' || event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    close()
  }

  function onMessage(event) {
    if (event.origin !== window.location.origin) return
    const data = event.data
    if (data === EXIT_MESSAGE || data?.type === EXIT_MESSAGE) close()
  }

  function onFullscreenChange() {
    // 用户按浏览器 Esc 退出全屏 → 同步关闭游戏覆盖层
    if (fullscreenEntered && !document.fullscreenElement) close()
  }

  overlay.querySelector('[data-game-exit]')?.addEventListener('click', close)
  retryBtn?.addEventListener('click', reloadFrame)
  document.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('message', onMessage)
  document.addEventListener('fullscreenchange', onFullscreenChange)

  frame.addEventListener('load', () => {
    if (closed) return
    clearLoadingTimers()
    overlay.classList.add('is-ready')
    try {
      // 同源时在 iframe 文档上再挂一层 Esc 捕获，保证鼠标焦点在游戏内也能退出
      frame.contentWindow?.addEventListener('keydown', onKeyDown, true)
      frame.contentWindow?.focus()
    } catch {
      /* 跨域时由游戏内 postMessage 兜底 */
    }
  })

  frame.src = withEmbedParams(entry)
  document.body.appendChild(overlay)
  document.documentElement.classList.add('game-open')
  requestAnimationFrame(() => overlay.classList.add('is-open'))
  armLoadingTimers()

  // 进入浏览器全屏（需保留在启动点击的用户手势链内；失败时退化为视口覆盖层）
  if (!document.fullscreenElement) {
    const request = overlay.requestFullscreen?.({ navigationUI: 'hide' })
    if (request?.then) {
      request
        .then(() => {
          fullscreenEntered = true
        })
        .catch(() => {
          fullscreenEntered = false
        })
    }
  }

  return { close, element: overlay }
}