import ticTacToe from './tic-tac-toe/index.js'

/**
 * 游戏插件契约（联机内核只依赖这些能力）：
 *
 * capacity: 该游戏一局最多允许多少人（2-8，默认 2）
 * supportsAI: 是否支持 isAI 本地对局；false 时平台不会自动 AI 接管
 *
 * createMatch({role, isAI, send, onState, onTick, onEvent})
 *   role: 'host' | 'guest'
 *   send(msg): 把消息发给对端（联机内核负责房间与直连）
 *   onState(state): 每次权威状态变化时渲染
 *   onTick(remainingMs): 回合计时
 *   onEvent(event): round-start / round-end / match-over / rematch-wait
 *   返回 {start, receive, localMove, requestRematch, destroy, getState?, restore?}
 *
 * createView(root, {role, nickname, opponentNick, mode, gameName, onMove, onPhrase, onRematch, onLeave, onAI, onWait, onForfeit})
 *   返回 {setState, setRemaining, setRTT, onEvent, pushChat, opponentLeft, opponentAway, waitForOpponent, destroy}
 *
 * 只要实现这些方法，就能接入随机大厅、房间码、聊天、RTT、断线判负和 AI 接管。
 */
const games = [normalizeGame(ticTacToe)]

export function normalizeGame(plugin) {
  return {
    ...plugin,
    capacity: Math.min(8, Math.max(2, Number(plugin.capacity) || 2)),
    supportsAI: plugin.supportsAI !== false
  }
}

export function listGames() {
  return games
}

export function defaultGame() {
  return games[0]
}

export function findGame(id) {
  return games.find(game => game.id === id) || null
}

export function getGame(id) {
  return findGame(id) || games[0]
}

export function isLocalGameId(id) {
  return String(id || '').startsWith('local-')
}

/** 运行时注册游戏（本地导入文件、或未来的远程游戏插件） */
export function registerGame(plugin) {
  const normalized = normalizeGame(plugin)
  const index = games.findIndex(game => game.id === normalized.id)
  if (index >= 0) games[index] = normalized
  else games.push(normalized)
  return normalized
}

export function unregisterGame(id) {
  const index = games.findIndex(game => game.id === id)
  if (index >= 0) games.splice(index, 1)
}
