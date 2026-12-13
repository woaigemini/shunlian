import {connectRoom} from './signaling.js'

const PRESENCE_MS = 2000
const PEER_TTL_MS = 9000
const PAIR_TIMEOUT_MS = 2600
const HALF_PAIR_TIMEOUT_MS = 4200

/**
 * 创建一个联机会话。
 * mode = 'random' 时进入公共大厅手动寻找；mode = 'code' 时进入专属房间并自动配对。
 *
 * 配对采用「最小 peerId 主导」的两段确认：
 *   1. 全局最小的一方发 pr
 *   2. 对方回 pa（此时还不算配对成功）
 *   3. 发起方收到 pa 后发 pf 并进入对局，对方收到 pf 才进入对局
 * 这样即使中途有更小 ID 的玩家出现，也不会出现「单方面以为配上了」的僵局。
 */
export async function createSession({mode, roomId, password, maxUsers, capacity = maxUsers || 2, resumeToken = '', nickname, handlers = {}}) {
  const startedAt = Date.now()
  const {room, channel, channelLabel} = await connectRoom({
    roomId,
    password,
    maxUsers: capacity,
    onChannel: handlers.onChannel
  })

  const self = await room.getSelf()
  const selfId = self.peerId
  const net = room.makeAction('net')

  const peers = new Map()
  let seeking = mode === 'code'
  let paired = null
  let departed = null
  let pending = null
  let halfPair = null
  let destroyed = false
  let presenceTimer = null
  let pairTimer = null
  let halfPairTimer = null
  let actionOff = null

  function presencePayload() {
    return {
      t: 'p',
      nick: nickname,
      st: paired ? 'busy' : departed ? 'away' : seeking ? 'seeking' : 'idle',
      since: startedAt,
      token: resumeToken
    }
  }

  function sendTo(peerId, msg) {
    if (destroyed) return
    const options = peerId ? {target: peerId} : undefined
    net.send(msg, options).catch(() => {
      /* 通道尚未就绪或对端已离开 */
    })
  }

  function broadcastPresence() {
    sendTo(null, presencePayload())
  }

  function startPresence() {
    if (destroyed || presenceTimer) return
    presenceTimer = setInterval(() => {
      broadcastPresence()
      if (seeking && !paired) maybePair()
    }, PRESENCE_MS)
  }

  function setPeersUI() {
    handlers.onPeers?.(peers.size)
  }

  function rememberPeer(peerId, msg) {
    const record = peers.get(peerId)
    if (!record) return
    if (msg.nick) record.nick = String(msg.nick).slice(0, 12)
    if (msg.token) record.token = String(msg.token)
  }

  function clearPairTimers() {
    clearTimeout(pairTimer)
    clearTimeout(halfPairTimer)
    pairTimer = null
    halfPairTimer = null
  }

  function adopt(peerId, {resumed = false, host = selfId < peerId} = {}) {
    const record = peers.get(peerId)
    paired = {
      peerId,
      nick: record?.nick || '陌生人',
      host,
      token: record?.token || '',
      resumed
    }
    seeking = false
    departed = null
    pending = null
    halfPair = null
    clearInterval(presenceTimer)
    presenceTimer = null
    clearPairTimers()
    broadcastPresence()
    handlers.onPaired?.(paired)
  }

  function schedulePair(delay = 240) {
    if (destroyed || pairTimer) return
    pairTimer = setTimeout(() => {
      pairTimer = null
      maybePair()
    }, delay)
  }

  function maybePair() {
    if (destroyed || !seeking || paired || pending || halfPair) return
    const now = Date.now()
    const candidates = [...peers.entries()]
      .filter(([id, info]) => id !== selfId && info.st === 'seeking' && now - info.seen < PEER_TTL_MS)
      .map(([id]) => id)
      .sort()

    if (!candidates.length) return
    // 约定：peerId 字典序最小的人负责发起配对，其余人等待，避免互相抢人
    if (selfId >= candidates[0]) return

    const target = candidates[0]
    pending = {peerId: target, at: now}
    sendTo(target, {t: 'pr', nick: nickname, token: resumeToken})
    setTimeout(() => {
      if (pending && pending.peerId === target) {
        pending = null
        schedulePair(420)
      }
    }, PAIR_TIMEOUT_MS)
  }

  async function closeSession() {
    if (destroyed) return
    destroyed = true
    seeking = false
    clearInterval(presenceTimer)
    presenceTimer = null
    clearPairTimers()
    try {
      sendTo(null, {t: 'bye'})
    } catch {
      /* 忽略 */
    }
    try {
      actionOff?.()
    } catch {
      /* 忽略 */
    }
    try {
      await room.leave()
    } catch {
      /* 已经离开 */
    }
  }

  function onPresence(peerId, msg) {
    const record = peers.get(peerId) || {nick: '陌生人', st: 'idle', seen: 0, since: 0, token: ''}
    if (msg.nick) record.nick = String(msg.nick).slice(0, 12)
    if (msg.token) record.token = String(msg.token)
    record.since = Number(msg.since) || 0
    record.st =
      msg.st === 'seeking' ? 'seeking' : msg.st === 'busy' ? 'busy' : msg.st === 'away' ? 'away' : 'idle'
    record.seen = Date.now()
    peers.set(peerId, record)
    setPeersUI()

    // 断线重连：token 对得上，直接恢复原来的座位；留下的一方成为房主
    if (!paired && departed && record.token && record.token === departed.token) {
      sendTo(peerId, {t: 'resume-ok', nick: nickname})
      adopt(peerId, {resumed: true, host: true})
      return
    }

    // 容量由游戏插件声明。新来的一方发现自己加上房间内的人已经超出上限时主动退出，
    // 绝不踢已经在房间里的玩家；since 用来判断谁是后进来的。
    if (!destroyed && peers.size + 1 > capacity && record.since && record.since < startedAt) {
      handlers.onRoomFull?.({capacity})
      closeSession()
      return
    }

    if (seeking && !paired && !departed) schedulePair(260)
  }

  function onPairRequest(peerId, msg) {
    if (destroyed) return
    rememberPeer(peerId, msg)
    if (!seeking || paired || halfPair) {
      sendTo(peerId, {t: 'pn'})
      return
    }
    // 自己也在发起且对方更大时，让对方退让，保证收敛
    if (pending && peerId > selfId) {
      sendTo(peerId, {t: 'pn'})
      return
    }
    if (pending && pending.peerId !== peerId) {
      // 放弃原先的请求，通知对方重新等待
      sendTo(pending.peerId, {t: 'pn'})
      pending = null
    }
    halfPair = {peerId, at: Date.now()}
    sendTo(peerId, {t: 'pa', nick: nickname, token: resumeToken})
    clearTimeout(halfPairTimer)
    halfPairTimer = setTimeout(() => {
      if (halfPair && halfPair.peerId === peerId) {
        halfPair = null
        schedulePair(300)
      }
    }, HALF_PAIR_TIMEOUT_MS)
  }

  function onPairAck(peerId, msg) {
    if (!pending || pending.peerId !== peerId) return
    rememberPeer(peerId, msg)
    pending = null
    sendTo(peerId, {t: 'pf', nick: nickname, token: resumeToken})
    adopt(peerId)
  }

  function onPairFinal(peerId, msg) {
    if (!halfPair || halfPair.peerId !== peerId) return
    rememberPeer(peerId, msg)
    halfPair = null
    clearTimeout(halfPairTimer)
    adopt(peerId)
  }

  function onResumeOk(peerId, msg) {
    if (destroyed || paired) return
    rememberPeer(peerId, msg)
    adopt(peerId, {resumed: true, host: false})
  }

  try {
    actionOff = net.onMessage((msg, ctx) => {
      if (destroyed || !msg || typeof msg !== 'object') return
      const peerId = ctx.peerId
      switch (msg.t) {
        case 'p':
          onPresence(peerId, msg)
          break
        case 'pr':
          onPairRequest(peerId, msg)
          break
        case 'pa':
          onPairAck(peerId, msg)
          break
        case 'pf':
          onPairFinal(peerId, msg)
          break
        case 'resume-ok':
          onResumeOk(peerId, msg)
          break
        case 'pn':
          if (pending?.peerId === peerId) pending = null
          if (halfPair?.peerId === peerId) {
            halfPair = null
            clearTimeout(halfPairTimer)
            schedulePair(320)
          }
          break
        case 'bye':
          break
        default:
          handlers.onMessage?.(peerId, msg)
      }
    })
  } catch {
    /* 旧版浏览器可能不支持该方法 */
  }

  function handleJoin(peerId) {
    if (!peerId || peerId === selfId) return
    if (!peers.has(peerId)) {
      peers.set(peerId, {nick: '陌生人', st: 'unknown', seen: Date.now()})
    }
    sendTo(peerId, presencePayload())
    setPeersUI()
    if (!departed) schedulePair(320)
  }

  function handleLeave(peerId) {
    peers.delete(peerId)
    setPeersUI()
    if (pending?.peerId === peerId) pending = null
    if (halfPair?.peerId === peerId) halfPair = null
    if (paired?.peerId === peerId) {
      // 先不判死：保留座位和 token，给对面一个重连宽限期
      departed = {...paired}
      paired = null
      seeking = false
      clearPairTimers()
      handlers.onPeerAway?.(departed)
      return
    }
    if (!departed) schedulePair(360)
  }

  room.onPeerJoin(({peerId}) => handleJoin(peerId), {replay: true})
  room.onPeerLeave(({peerId}) => handleLeave(peerId))
  room.onError(error => handlers.onError?.(error))

  // 处理回调注册之前就已经连上的对端
  for (const peerId of Object.keys(room.getPeers())) handleJoin(peerId)

  startPresence()
  broadcastPresence()

  function dropDeparted() {
    if (!departed) return
    departed = null
    seeking = true
    startPresence()
    broadcastPresence()
    schedulePair(300)
  }

  return {
    mode,
    selfId,
    channel,
    channelLabel,

    seek() {
      if (destroyed || paired) return
      departed = null
      seeking = true
      broadcastPresence()
      schedulePair(500)
    },

    dropDeparted,

    cancelSeek() {
      if (destroyed || paired) return
      seeking = false
      pending = null
      halfPair = null
      clearPairTimers()
      broadcastPresence()
    },

    sendTo,

    presence() {
      return presencePayload()
    },

    getPeerCount() {
      return Object.keys(room.getPeers()).length
    },

    async ping(peerId) {
      try {
        return await Promise.race([room.ping(peerId), sleep(2500).then(() => null)])
      } catch {
        return null
      }
    },

    async leave() {
      await closeSession()
    }
  }
}