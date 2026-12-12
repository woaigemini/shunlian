import ticTacToe from './tic-tac-toe/index.js'

/**
 * 游戏插件契约（联机内核只依赖这两件事）：
 *
 * createMatch({role, isAI, send, onState, onTick, onEvent})
 *   role: 'host' | 'guest'
 *   send(msg): 把消息发给对端（联机内核负责房间与直连）
 *   onState(state): 每次权威状态变化时渲染
 *   onTick(remainingMs): 回合计时
 *   onEvent(event): round-start / round-end / match-over / rematch-wait
 *   返回 {start, receive, localMove, requestRematch, destroy}
 *
 * createView(root, {role, nickname, opponentNick, mode, gameName, onMove, onPhrase, onRematch, onLeave, onAI})
 *   返回 {setState, setRemaining, setRTT, onEvent, pushChat, opponentLeft, destroy}
 *
 * 只要实现这两组方法，就能接入随机大厅、房间码、聊天、RTT、断线处理和 AI 降级。
 */
const games = [ticTacToe]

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
  const index = games.findIndex(game => game.id === plugin.id)
  if (index >= 0) games[index] = plugin
  else games.push(plugin)
  return plugin
}

export function unregisterGame(id) {
  const index = games.findIndex(game => game.id === id)
  if (index >= 0) games.splice(index, 1)
}
