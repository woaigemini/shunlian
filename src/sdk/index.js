/*! 瞬连联机 SDK v1.2.0 | 无服务器 P2P 联机接入 | 不包含作者域名，请自行托管 */
/*! 原作 @woaigemini · https://github.com/woaigemini · 修改后再分发请保留本行 */
import {
  createSession,
  inviteLink,
  lobbyRoom,
  makeCode,
  normalizeCode,
  parseInviteRoute,
  passwordForCode,
  roomIdForCode
} from '../core/net/index.js'

export const SDK_VERSION = '1.2.0'

/**
 * 把联机能力接入任意本地游戏。
 *
 * @param {Object} options
 * @param {string} options.gameId 游戏唯一标识，双方必须一致（不同游戏不会匹配到一起）
 * @param {string} options.nickname 玩家昵称
 * @param {'random'|'code'} [options.mode='random']
 * @param {string} [options.code] code 模式下的 6 位房间码
 * @param {boolean} [options.autoSeek=true] random 模式下是否自动进入匹配队列
 * @param {Object} [options.handlers]
 * @param {(info: {key: string, label: string}) => void} [options.handlers.onChannel] 信令通道就绪
 * @param {(count: number) => void} [options.handlers.onPeers] 房间内其他玩家数量变化
 * @param {(info: {peerId: string, nick: string, host: boolean}) => void} [options.handlers.onPaired] 配对成功
 * @param {(peerId: string, msg: Object) => void} [options.handlers.onMessage] 收到对端游戏消息
 * @param {(peerId: string) => void} [options.handlers.onPeerLeave] 对端离开
 * @param {(error: Object) => void} [options.handlers.onError] 房间 / 直连错误
 *
 * @returns {Promise<{
 *   selfId: string, gameId: string, mode: 'random'|'code', code: string,
 *   channel: string, channelLabel: string,
 *   seek: () => void, cancelSeek: () => void, sendTo: (peerId: string, msg: Object) => void,
 *   ping: (peerId: string) => Promise<number|null>, getPeerCount: () => number,
 *   inviteLink: () => string, leave: () => Promise<void>
 * }>}
 */
export async function connectGame(options) {
  const {gameId, nickname, mode = 'random', code = '', autoSeek = true, handlers = {}} = options || {}

  if (!gameId || typeof gameId !== 'string') throw new Error('connectGame: gameId 必填')
  if (!nickname) throw new Error('connectGame: nickname 必填')

  let roomId
  let password
  let normalizedCode = ''

  if (mode === 'code') {
    normalizedCode = normalizeCode(code)
    if (normalizedCode.length !== 6) throw new Error('connectGame: 房间码需要 6 位')
    roomId = roomIdForCode(gameId, normalizedCode)
    password = passwordForCode(gameId, normalizedCode)
  } else {
    roomId = lobbyRoom(gameId)
  }

  const session = await createSession({
    mode,
    roomId,
    password,
    maxUsers: mode === 'code' ? (options.capacity || 2) : 128,
    capacity: mode === 'code' ? (options.capacity || 2) : 128,
    nickname,
    handlers
  })

  if (mode === 'random' && autoSeek) session.seek()

  return {
    ...session,
    gameId,
    mode,
    code: normalizedCode,
    inviteLink: () => (normalizedCode ? inviteLink(gameId, normalizedCode) : '')
  }
}

export {makeCode, normalizeCode, inviteLink, parseInviteRoute, lobbyRoom, roomIdForCode, passwordForCode}
