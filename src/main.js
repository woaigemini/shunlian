import './styles.css'
import './deck.css'
import {GAME_CATALOG, FEATURED_GAME_ID, getGame} from './games/catalog.js'
import {openGameOverlay} from './ui/gameOverlay.js'
import {showLaunchSequence, showLibrary} from './ui/library.js'
import {toast} from './ui/toast.js'
import {bindSoundUi, bindSoundUnlock, mountSoundControl, sound} from './ui/sound.js'

/**
 * 瞬连 · 游戏启动平台入口
 *
 * 平台职责只有两件事：
 * 1. 展示游戏库（游戏卡、版本、更新记录）；
 * 2. 启动对应的独立游戏子应用。
 * 游戏内部的一切玩法、账号、联机逻辑都由游戏自身负责。
 */

const root = document.getElementById('app')
const app = {
  ui: null,
  view: 'library'
}

function clearScreen() {
  try {
    app.ui?.destroy?.()
  } catch {
    /* 忽略 */
  }
  app.ui = null
  root.innerHTML = ''
}

function showLibraryView({openGameId = ''} = {}) {
  clearScreen()
  app.view = 'library'
  app.ui = showLibrary(root, {
    games: GAME_CATALOG,
    featuredId: FEATURED_GAME_ID,
    openGameId,
    onLaunch: game => launchGame(game),
    onOnline: game => launchGame(game, 'online')
  })
  mountSoundControl(root)
}

let activeOverlay = null

/** 在启动点击的用户手势内请求浏览器全屏；失败时仍保留视口覆盖层 */
function requestPageFullscreen() {
  if (document.fullscreenElement || typeof document.documentElement.requestFullscreen !== 'function') return
  void document.documentElement.requestFullscreen({navigationUI: 'hide'}).catch(() => {
    /* 浏览器拒绝时退化为普通覆盖层 */
  })
}

function launchGame(game, mode = 'solo') {
  const entry = mode === 'online' ? game?.onlineEntry || game?.entry : game?.entry
  if (!entry) {
    sound.play('error')
    toast('这款游戏还没有配置启动入口', 'error')
    return
  }
  sound.play('launch')
  requestPageFullscreen()
  showLaunchSequence(root, game, () => {
    activeOverlay?.close()
    activeOverlay = openGameOverlay({
      game,
      entry,
      onExit() {
        activeOverlay = null
        sound.play('back')
      },
    })
  })
}

function route() {
  const match = location.hash.match(/^#\/game\/([a-z0-9-]+)$/)
  const game = match ? getGame(match[1]) : null
  showLibraryView({openGameId: game ? game.id : ''})
}

bindSoundUnlock()
bindSoundUi(document.body)

// 详情层的打开 / 关闭音效（详情层由 UI 动态插入，因此用事件委托）
document.addEventListener('click', event => {
  const close = event.target.closest('[data-close-detail]')
  if (close) {
    sound.play('back')
    return
  }
  if (event.target.closest('[data-detail-id]')) {
    sound.play('open')
  }
})

let bootChimePlayed = false
document.addEventListener(
  'pointerdown',
  () => {
    if (bootChimePlayed) return
    bootChimePlayed = true
    setTimeout(() => sound.play('boot'), 90)
  },
  {once: true}
)

window.addEventListener('hashchange', route)
route()