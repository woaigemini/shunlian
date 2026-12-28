/*! © @woaigemini · 瞬连 · 署名与水印保留协议见 ATTRIBUTION.md */

import './styles.css'
import './deck.css'
import {GAME_CATALOG, FEATURED_GAME_ID, getGame} from './games/catalog.js'
import {showLibrary} from './ui/library.js'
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
    onLaunch: game => openLocalGame(game),
    onOnline: game => openOnlineGame(game)
  })
  mountSoundControl(root)
}

/**
 * 「单人模式」：直接在新标签页打开本地版。
 * - 本地开发 / 局域网 / GitHub Pages / Traesite：打开同源的 local.html；
 * - 只有直接双击 file:// 打开时才回退到本机本地服务器。
 */
const LOCAL_SERVER_ENTRY = 'http://127.0.0.1:5188/local.html'

function openLocalGame(game) {
  const entry = game?.localEntry
  if (!entry) {
    sound.play('error')
    toast('这款游戏还没有配置本地版入口', 'error')
    return
  }
  const useLocalServer = location.protocol === 'file:'
  const target = useLocalServer ? LOCAL_SERVER_ENTRY : new URL(entry, window.location.href).href
  // 固定窗口名：重复点击「单人模式」时复用已有标签页，避免多个本地版同时播放音乐
  const opened = window.open(target, 'shunlian-tank-arena-local')
  if (!opened) {
    // 联想浏览器 / Edge 的弹窗拦截可能直接返回 null；回退为当前页打开，保证能进游戏
    toast('浏览器拦截了新窗口，正在当前页打开本地版', 'warn')
    window.location.href = target
    return
  }
  sound.play('launch')
  try {
    opened.focus()
    opened.opener = null
  } catch {
    /* 忽略 */
  }
  if (useLocalServer) {
    toast('本地版已在新标签页打开；如打不开，请先双击项目根目录的「启动本地版.bat」', 'info')
  }
}

/** 「联机对战」：直接跳转到坦克对战自己的联机页面，离开游戏库 */
function openOnlineGame(game) {
  const entry = game?.onlineEntry || game?.entry
  if (!entry) {
    sound.play('error')
    toast('这款游戏还没有配置联机入口', 'error')
    return
  }
  sound.play('launch')
  const url = new URL(entry, window.location.href)
  url.searchParams.set('from', 'platform')
  window.location.href = url.href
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

/**
 * 空闲时预热精选游戏的菜单资源：
 * 先取回菜单 HTML，再预取它引用的入口脚本 / 样式 / 贴图。
 * 用户稍后点击「联机对战」时，iframe 可直接命中浏览器缓存，避免慢速网络下长时间等待。
 */
let prefetchStarted = false
function prefetchFeaturedGame() {
  if (prefetchStarted) return
  prefetchStarted = true
  const game = getGame(FEATURED_GAME_ID)
  if (!game?.entry) return
  const entryUrl = new URL(game.entry, window.location.href)
  fetch(entryUrl.href, {credentials: 'same-origin'})
    .then(res => (res.ok ? res.text() : ''))
    .then(html => {
      if (!html) return
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const urls = new Set()
      for (const el of doc.querySelectorAll('script[src], link[href], img[src]')) {
        const attr = el.getAttribute('src') || el.getAttribute('href')
        if (!attr || attr.startsWith('data:')) continue
        const url = new URL(attr, entryUrl.href)
        if (url.origin === window.location.origin) urls.add(url.href)
      }
      for (const url of urls) fetch(url, {credentials: 'same-origin'}).catch(() => {})
    })
    .catch(() => {
      /* 预取失败不影响正常启动 */
    })
}

window.addEventListener(
  'load',
  () => {
    const run = () => prefetchFeaturedGame()
    if ('requestIdleCallback' in window) window.requestIdleCallback(run, {timeout: 2500})
    else window.setTimeout(run, 1000)
  },
  {once: true}
)

// 生产环境注册 Service Worker：静态资源（游戏脚本 / 贴图 / 音频）缓存后，二次进入近乎秒开。
// 开发服务器不注册，避免本地调试被缓存干扰。
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener(
    'load',
    () => {
      const hadController = Boolean(navigator.serviceWorker.controller)
      let refreshing = false
      // 只有「已有旧 SW → 新 SW 接管」时才刷新，确保新版本生效；
      // 首次安装 SW 不刷新，否则会打断用户点击启动游戏（GitHub Pages 首次访问尤其明显）。
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || refreshing) return
        refreshing = true
        window.location.reload()
      })
      navigator.serviceWorker
        .register('./sw.js')
        .then(registration => registration.update())
        .catch(() => {
          /* 浏览器不支持或被拒绝时静默降级，不影响游戏启动 */
        })
    },
    {once: true}
  )
}