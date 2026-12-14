import './styles.css'
import {
  createSession,
  inviteLink,
  lobbyRoom,
  makeCode,
  normalizeCode,
  parseInviteRoute,
  passwordForCode,
  roomIdForCode
} from './core/net/index.js'
import {defaultGame, findGame, getGame, isLocalGameId, listGames, registerGame, unregisterGame} from './games/registry.js'
import {showHome, showMatching, showWaiting} from './ui/home.js'
import {createMatchShell} from './ui/match-shell.js'
import {toast} from './ui/toast.js'
import {ORIGIN} from './core/origin.js'

// 来源标记：编译进产物。Fork 后即使改了界面，控制台和全局对象里仍能查到原作者。
console.info(
  `%c瞬连 · 原作 ${ORIGIN.handle}%c ${ORIGIN.repo}`,
  'padding:2px 6px;border-radius:5px;background:#5ef1c0;color:#061018;font-weight:700',
  'color:#8d98b2'
)
window.__SHUNLIAN_ORIGIN__ = {...ORIGIN}

const root = document.getElementById('app')
const NICK_KEY = 'shunlian.nickname'
const LOCAL_GAMES_KEY = 'shunlian.localgames.v1'
const LOCAL_FILE_LIMIT = 320 * 1024
const LOCAL_STORE_LIMIT = 420 * 1024
const RECONNECT_GRACE_MS = 30000

const app = {
  nickname: '',
  selectedGameId: defaultGame().id,
  view: 'home',
  ui: null,
  session: null,
  match: null,
  opponentId: null,
  pending: [],
  epoch: 0,
  pingTimer: null,
  code: '',
  waitForHuman: false,
  suspended: null
}

let aiTakeoverTimer = null
let reconnectTimer = null

const activeGame = () => getGame(app.selectedGameId)

const NICK_A = ['夜航', '迟到', '慢热', '隐形', '北纬', '南方', '第七', '蓝色', '无声', '云端', '半糖', '午夜']
const NICK_B = ['水母', '信号', '企鹅', '旅人', '电台', '星尘', '邮差', '雪鸮', '沙丁鱼', '风筝', '磁带', '野猫']

function randomNickname() {
  const a = NICK_A[Math.floor(Math.random() * NICK_A.length)]
  const b = NICK_B[Math.floor(Math.random() * NICK_B.length)]
  return a + b
}

function loadNickname() {
  try {
    const saved = localStorage.getItem(NICK_KEY)
    if (saved) return saved.slice(0, 8)
  } catch {
    /* 隐私模式 */
  }
  return randomNickname()
}

function setNickname(value) {
  let next = String(value || '').replace(/\s+/g, '').slice(0, 8)
  if (!next) next = randomNickname()
  app.nickname = next
  try {
    localStorage.setItem(NICK_KEY, next)
  } catch {
    /* 忽略 */
  }
  return next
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

function teardownSession() {
  clearTimeout(aiTakeoverTimer)
  clearTimeout(reconnectTimer)
  reconnectTimer = null
  app.waitForHuman = false
  app.suspended = null
  stopPing()
  app.match?.destroy()
  app.match = null
  app.opponentId = null
  app.pending = []
  const session = app.session
  app.session = null
  session?.leave()
}

function showHomeView() {
  clearScreen()
  app.view = 'home'
  app.ui = showHome(root, {
    games: listGames(),
    selectedGameId: app.selectedGameId,
    onSelectGame: id => {
      app.selectedGameId = id
      showHomeView()
    },
    nickname: app.nickname,
    onNickChange: value => setNickname(value),
    onShuffle: () => setNickname(randomNickname()),
    onRandom: () => startRandomMatch(),
    onJoin: code => openWaitingRoom(normalizeCode(code), false, app.selectedGameId),
    onCreate: () => createCodeRoom(),
    onImport: file => importLocalGame(file),
    hasLocalGames: listGames().some(game => game.local),
    onClearLocal: () => clearLocalGames(),
    onCopyHandoff: () => copyHandoff()
  })
}

function goHome() {
  clearTimeout(aiTakeoverTimer)
  clearTimeout(reconnectTimer)
  reconnectTimer = null
  app.waitForHuman = false
  app.suspended = null
  app.epoch++
  teardownSession()
  app.code = ''
  try {
    history.replaceState(null, '', location.pathname + location.search)
  } catch {
    /* 某些内嵌浏览器不允许 */
  }
  showHomeView()
}

function buildHandlers() {
  return {
    onChannel: ({label}) => app.ui?.setChannel?.(label),
    onPeers: count => app.ui?.setPeers?.(count + 1),
    onPaired: info => {
      app.opponentId = info.peerId
      if (info.resumed) resumeGame(info)
      else startP2PGame(info)
    },
    onMessage: (peerId, msg) => handleGameMessage(peerId, msg),
    onPeerAway: info => handlePeerAway(info),
    onRoomFull: ({capacity}) => {
      toast(`房间已满（该游戏上限 ${capacity} 人）`, 'error')
      goHome()
    },
    onError: error => handleRoomError(error)
  }
}

async function startRandomMatch() {
  const game = activeGame()
  app.epoch++
  teardownSession()
  clearScreen()
  const epoch = app.epoch
  app.view = 'matching'

  app.ui = showMatching(root, {
    gameName: game.name,
    onCancel: () => goHome(),
    onAI: () => startAIMatch(),
    onCreateCode: () => createCodeRoom()
  })

  const slowTimer = setTimeout(() => {
    if (epoch === app.epoch) toast('公共信令连接较慢，正在尝试备用通道')
  }, 6000)

  try {
    const session = await createSession({
      mode: 'random',
      roomId: lobbyRoom(game.id),
      maxUsers: 128,
      capacity: 128,
      nickname: app.nickname,
      handlers: buildHandlers()
    })
    clearTimeout(slowTimer)
    if (epoch !== app.epoch) {
      session.leave()
      return
    }
    app.session = session
    app.ui?.setChannel?.(session.channelLabel)
    app.ui?.setPeers?.(session.getPeerCount() + 1)
    session.seek()
  } catch (error) {
    clearTimeout(slowTimer)
    if (epoch !== app.epoch) return
    toast(error?.message || '信令连接失败，请稍后重试', 'error')
    goHome()
  }
}

async function createCodeRoom() {
  const code = makeCode()
  await openWaitingRoom(code, true, app.selectedGameId)
}

async function openWaitingRoom(code, created, gameId) {
  if (!code || code.length !== 6) {
    toast('请输入 6 位房间码', 'error')
    return
  }

  const game = getGame(gameId)
  app.selectedGameId = game.id
  app.epoch++
  teardownSession()
  clearScreen()
  const epoch = app.epoch
  app.view = 'waiting'
  app.code = code
  try {
    history.replaceState(null, '', `#/g/${game.id}/r/${code}`)
  } catch {
    /* 忽略 */
  }

  app.ui = showWaiting(root, {
    gameName: game.name,
    capacity: game.capacity,
    code,
    onCancel: () => goHome(),
    onCopyCode: () => copyText(code, '房间码已复制'),
    onCopyLink: () => copyText(inviteLink(game.id, code), '邀请链接已复制')
  })

  if (created) copyText(inviteLink(game.id, code), '房间已创建，邀请链接已复制')

  let resumeToken = ''
  try {
    const key = `shunlian.resume.${game.id}.${code}`
    resumeToken = localStorage.getItem(key) || ''
    if (!resumeToken) {
      resumeToken =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2)}`
      localStorage.setItem(key, resumeToken)
    }
  } catch {
    /* 隐私模式 */
  }

  const slowTimer = setTimeout(() => {
    if (epoch === app.epoch) toast('公共信令连接较慢，正在尝试备用通道')
  }, 6000)

  try {
    const session = await createSession({
      mode: 'code',
      roomId: roomIdForCode(game.id, code),
      password: passwordForCode(game.id, code),
      maxUsers: game.capacity,
      capacity: game.capacity,
      resumeToken,
      nickname: app.nickname,
      handlers: buildHandlers()
    })
    clearTimeout(slowTimer)
    if (epoch !== app.epoch) {
      session.leave()
      return
    }
    app.session = session
    app.ui?.setChannel?.(session.channelLabel)
    app.ui?.setPeers?.(session.getPeerCount() + 1)
  } catch (error) {
    clearTimeout(slowTimer)
    if (epoch !== app.epoch) return
    toast(error?.message || '进入房间失败', 'error')
    goHome()
  }
}

function buildViewContext({game, role, opponentNick, mode}) {
  const isAI = mode === 'ai'
  const onPhrase = text => {
    if (isAI) app.ui?.pushChat?.(text, true)
    else sendChat(text)
  }
  const onRematch = () => app.match?.requestRematch()
  const onLeave = () => goHome()
  const onAI = () => startAIMatch({preserveRoom: Boolean(app.session)})
  const onWait = () => waitForNewOpponent()
  const onForfeit = () => finalizeForfeit()

  return {
    role,
    nickname: app.nickname,
    opponentNick,
    mode,
    gameName: game.name,
    onMove: index => app.match?.localMove(index),
    onPhrase,
    onRematch,
    onLeave,
    onAI,
    onWait,
    onForfeit,
    // 游戏插件（包括本地导入的文件）通过这个工厂拿到联机对局外壳，无需任何 import
    createShell: extra =>
      createMatchShell(root, {
        gameName: game.name,
        nickname: app.nickname,
        opponentNick,
        mode,
        onPhrase,
        onRematch,
        onLeave,
        onAI,
        onWait,
        onForfeit,
        ...extra
      })
  }
}

function startP2PGame({peerId, nick, host}) {
  const game = activeGame()
  clearTimeout(aiTakeoverTimer)
  clearTimeout(reconnectTimer)
  reconnectTimer = null
  app.waitForHuman = false
  app.suspended = null
  app.match?.destroy()
  app.match = null
  app.opponentId = peerId
  app.view = 'game'
  app.code = ''
  app.pending = []
  clearScreen()

  const role = host ? 'host' : 'guest'
  app.ui = game.createView(root, buildViewContext({game, role, opponentNick: nick, mode: 'p2p'}))

  app.match = game.createMatch({
    role,
    send: msg => app.session?.sendTo(peerId, msg),
    onState: state => app.ui?.setState?.(state),
    onTick: ms => app.ui?.setRemaining?.(ms),
    onEvent: event => app.ui?.onEvent?.(event)
  })
  app.match.start()

  const queued = app.pending
  app.pending = []
  queued.forEach(msg => app.match.receive(msg))

  startPing(peerId)
}

function startAIMatch({preserveRoom = false} = {}) {
  const game = activeGame()
  if (game.supportsAI === false) {
    toast('这个游戏还没有 AI 接口，先等待新对手吧', 'error')
    return
  }

  clearTimeout(aiTakeoverTimer)
  clearTimeout(reconnectTimer)
  reconnectTimer = null
  app.waitForHuman = false
  app.suspended = null
  if (!preserveRoom) {
    app.epoch++
    teardownSession()
  }

  clearScreen()
  app.view = 'game'
  app.code = ''
  app.opponentId = null
  app.pending = []

  app.ui = game.createView(root, buildViewContext({game, role: 'host', opponentNick: '铁皮 AI', mode: 'ai'}))

  app.match = game.createMatch({
    role: 'host',
    isAI: true,
    onState: state => app.ui?.setState?.(state),
    onTick: ms => app.ui?.setRemaining?.(ms),
    onEvent: event => app.ui?.onEvent?.(event)
  })
  app.match.start()
}

function handleGameMessage(peerId, msg) {
  if (peerId !== app.opponentId) return
  if (msg.t === 'g:chat') {
    const text = String(msg.text || '').slice(0, 20)
    if (text) app.ui?.pushChat?.(text, false)
    return
  }
  if (app.match) app.match.receive(msg)
  else app.pending.push(msg)
}

function handlePeerAway(info) {
  stopPing()
  const lastMatch = app.match
  const state = lastMatch?.getState?.()
  const status = state?.status
  const alreadyOver = status === 'match-over' || status === 'over'
  const wasGuest = lastMatch?.role === 'guest'
  lastMatch?.destroy()
  app.match = null
  app.opponentId = null
  app.pending = []

  if (alreadyOver) {
    app.session?.dropDeparted?.()
    return
  }

  // 宽限期内不判负：暂停对局，保留状态，等对手用同一个 token 回来
  app.suspended = {
    state,
    gameId: app.selectedGameId,
    wasGuest,
    nick: info?.nick || '对手'
  }
  app.ui?.opponentAway?.(Date.now() + RECONNECT_GRACE_MS)

  clearTimeout(reconnectTimer)
  const epoch = app.epoch
  reconnectTimer = setTimeout(() => {
    if (epoch !== app.epoch || !app.suspended) return
    finalizeForfeit()
  }, RECONNECT_GRACE_MS)
}

function finalizeForfeit() {
  clearTimeout(reconnectTimer)
  reconnectTimer = null
  app.suspended = null
  app.session?.dropDeparted?.()
  app.ui?.opponentLeft?.()
  app.opponentId = null
  app.waitForHuman = false
  clearTimeout(aiTakeoverTimer)

  if (activeGame().supportsAI === false) return
  const epoch = app.epoch
  aiTakeoverTimer = setTimeout(() => {
    if (epoch !== app.epoch || app.view !== 'game' || app.opponentId || app.waitForHuman) return
    startAIMatch({preserveRoom: true})
  }, 2600)
}

function resumeGame({peerId, nick, host, resumed}) {
  if (!resumed) {
    startP2PGame({peerId, nick, host})
    return
  }

  clearTimeout(reconnectTimer)
  reconnectTimer = null
  clearTimeout(aiTakeoverTimer)
  app.waitForHuman = false
  const game = activeGame()
  const suspended = app.suspended
  app.suspended = null
  app.match?.destroy()
  app.match = null
  app.opponentId = peerId
  app.view = 'game'

  clearScreen()
  // 留下的一方接管房主；回来的一方始终是客方
  const role = suspended ? 'host' : 'guest'
  app.ui = game.createView(root, buildViewContext({game, role, opponentNick: nick, mode: 'p2p'}))
  app.match = game.createMatch({
    role,
    send: msg => app.session?.sendTo(peerId, msg),
    onState: state => app.ui?.setState?.(state),
    onTick: ms => app.ui?.setRemaining?.(ms),
    onEvent: event => app.ui?.onEvent?.(event)
  })

  const queued = app.pending
  app.pending = []
  if (role === 'host' && suspended?.state && app.match.restore) {
    app.match.restore(suspended.state, {swap: suspended.wasGuest})
  }
  app.match.start()
  queued.forEach(msg => app.match.receive(msg))
  startPing(peerId)
}

function waitForNewOpponent() {
  clearTimeout(aiTakeoverTimer)
  app.waitForHuman = true
  app.ui?.waitForOpponent?.()
  app.session?.seek?.()
}

function handleRoomError(error) {
  switch (error?.code) {
    case 'room-full':
      toast('房间已满，换一个房间码试试', 'error')
      goHome()
      break
    case 'relay-failed':
      toast('信令中继有波动，正在自动重连', 'error')
      break
    case 'peer-connect-failed':
      toast('和对方的直连失败，可能受网络限制', 'error')
      break
    case 'decrypt-failed':
      toast('握手失败，双方房间码可能不一致', 'error')
      break
    case 'identity-failed':
      toast('浏览器身份初始化失败，请刷新重试', 'error')
      break
    default:
      break
  }
}

function sendChat(text) {
  const clean = String(text || '').slice(0, 20)
  if (!clean || !app.opponentId) return
  app.session?.sendTo(app.opponentId, {t: 'g:chat', text: clean})
  app.ui?.pushChat?.(clean, true)
}

function startPing(peerId) {
  stopPing()
  const run = async () => {
    if (!app.session) return
    const ms = await app.session.ping(peerId)
    app.ui?.setRTT?.(ms)
  }
  run()
  app.pingTimer = setInterval(run, 3000)
}

function stopPing() {
  clearInterval(app.pingTimer)
  app.pingTimer = null
}

async function copyText(text, message) {
  try {
    await navigator.clipboard.writeText(text)
    toast(message, 'ok')
    return true
  } catch {
    /* 回退到 execCommand */
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.top = '-999px'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  area.remove()
  toast(ok ? message : '复制失败，已改为下载文件', ok ? 'ok' : 'error')
  return ok
}

async function hashSource(source) {
  const data = new TextEncoder().encode(source)
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', data)
    return Array.from(new Uint8Array(digest))
      .slice(0, 4)
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('')
  }
  let hash = 0
  for (const byte of data) hash = (hash * 31 + byte) >>> 0
  return hash.toString(16).padStart(8, '0')
}

function cleanText(value, max, fallback) {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
  return text || fallback
}

/**
 * 加载任意本地 .js 游戏插件。
 * 文件必须 export default 一个含 createMatch / createView 的对象；
 * 游戏 id 由文件内容哈希生成，保证双方文件一致才会进同一个房间。
 */
async function loadPluginSource(source, {persist = true} = {}) {
  if (!source || source.length > LOCAL_FILE_LIMIT) {
    throw new Error('文件过大，请控制在 300KB 以内')
  }

  const hash = await hashSource(source)
  const id = `local-${hash}`
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
  let module
  try {
    module = await import(/* @vite-ignore */ url)
  } catch {
    throw new Error('模块加载失败，请确认文件是合法的 ES Module')
  } finally {
    URL.revokeObjectURL(url)
  }

  const raw = module?.default || module?.game
  if (!raw || typeof raw !== 'object') throw new Error('文件需要 export default 一个游戏对象')
  if (typeof raw.createMatch !== 'function') throw new Error('游戏对象缺少 createMatch')
  if (typeof raw.createView !== 'function') throw new Error('游戏对象缺少 createView')

  const plugin = {
    id,
    local: true,
    name: cleanText(raw.name, 12, '本地游戏'),
    icon: cleanText(raw.icon, 2, '游'),
    tagline: cleanText(raw.tagline, 36, '本地导入的游戏'),
    badge: cleanText(raw.badge, 16, '2 人'),
    rules: cleanText(raw.rules, 240, ''),
    createMatch: raw.createMatch,
    createView: raw.createView
  }

  registerGame(plugin)
  if (persist) persistLocalSource(id, plugin.name, source)
  return plugin
}

function readLocalSources() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_GAMES_KEY) || '[]')
    return Array.isArray(list) ? list.filter(item => item && item.id && item.source) : []
  } catch {
    return []
  }
}

function writeLocalSources(list) {
  try {
    localStorage.setItem(LOCAL_GAMES_KEY, JSON.stringify(list))
  } catch {
    /* 超出配额时只保留本次会话 */
  }
}

function persistLocalSource(id, name, source) {
  const list = readLocalSources().filter(item => item.id !== id)
  list.unshift({id, name, source})
  const kept = []
  let bytes = 0
  for (const item of list) {
    bytes += item.source.length
    if (kept.length >= 5 || bytes > LOCAL_STORE_LIMIT) break
    kept.push(item)
  }
  writeLocalSources(kept)
}

async function restoreLocalGames() {
  for (const item of readLocalSources()) {
    try {
      await loadPluginSource(item.source, {persist: false})
    } catch {
      /* 跳过损坏或过期的记录 */
    }
  }
}

async function importLocalGame(file) {
  if (!file) return
  if (!/\.(m?js)$/i.test(file.name)) {
    toast('请选择 .js 或 .mjs 游戏插件文件', 'error')
    return
  }
  try {
    const source = await file.text()
    const plugin = await loadPluginSource(source)
    app.selectedGameId = plugin.id
    showHomeView()
    toast(`已导入：${plugin.name}`, 'ok')
  } catch (error) {
    toast(error?.message || '导入失败，请检查文件格式', 'error')
  }
}

function clearLocalGames() {
  listGames()
    .filter(game => game.local)
    .forEach(game => unregisterGame(game.id))
  writeLocalSources([])
  if (isLocalGameId(app.selectedGameId)) app.selectedGameId = defaultGame().id
  showHomeView()
  toast('已清除本地游戏', 'ok')
}

function downloadText(filename, text) {
  const blob = new Blob([text], {type: 'text/plain;charset=utf-8'})
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

async function copyHandoff() {
  try {
    const response = await fetch('download/AGENT_HANDOFF.md')
    if (!response.ok) throw new Error('交接单读取失败')
    const text = await response.text()
    const copied = await copyText(text, '交接单已复制，粘贴给你的 Agent 即可')
    if (!copied) downloadText('AGENT_HANDOFF.md', text)
  } catch (error) {
    toast(error?.message || '交接单读取失败', 'error')
  }
}

function resolveRouteGame(route) {
  if (route.gameId && isLocalGameId(route.gameId) && !findGame(route.gameId)) {
    toast('这个房间用的是本地游戏，请先导入同一份游戏文件', 'error')
    goHome()
    return null
  }
  return getGame(route.gameId || app.selectedGameId)
}

async function boot() {
  app.nickname = loadNickname()
  await restoreLocalGames()

  const route = parseInviteRoute()
  if (!route) {
    goHome()
    checkEnvironment()
    return
  }

  const game = resolveRouteGame(route)
  if (game) openWaitingRoom(route.code, false, game.id)
  checkEnvironment()
}

boot()

function checkEnvironment() {
  if (typeof RTCPeerConnection === 'undefined') {
    toast('当前浏览器不支持 WebRTC，无法建立直连', 'error')
    return
  }
  if (/MicroMessenger/i.test(navigator.userAgent)) {
    toast('微信内可能无法直连，建议用系统浏览器打开', 'error')
  }
  if (typeof Promise.withResolvers !== 'function') {
    toast('浏览器版本较低，建议升级到最新版 Chrome / Safari', 'error')
  }
}

addEventListener('hashchange', () => {
  const route = parseInviteRoute()
  if (!route) return
  const game = resolveRouteGame(route)
  if (!game) return
  if (app.view === 'waiting' && app.code === route.code && app.selectedGameId === game.id) return
  if (app.view === 'game') return
  openWaitingRoom(route.code, false, game.id)
})