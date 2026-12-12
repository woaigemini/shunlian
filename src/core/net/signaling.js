import {joinRoom as joinMqtt, getRelaySockets as mqttRelaySockets} from '@trystero-p2p/mqtt'
import {joinRoom as joinNostr, getRelaySockets as nostrRelaySockets} from '@trystero-p2p/nostr'

// 全应用唯一的命名空间，避免和其他公共中继项目撞房
export const APP_ID = 'shunlian-p2p-arena-8c41f2'

// 国内可达性较好的 STUN；无 TURN 时严格 NAT 下会退化
const RTC_CONFIG = {
  iceServers: [
    {urls: ['stun:stun.l.google.com:19302', 'stun:stun.miwifi.com:3478']},
    {urls: ['stun:stun.qq.com:3478', 'stun:stun.cloudflare.com:3478']}
  ]
}

// 信令通道按顺序尝试：MQTT 公共 broker -> Nostr 公共 relay
const STRATEGIES = [
  {
    key: 'mqtt',
    label: 'MQTT 中继',
    join: joinMqtt,
    sockets: mqttRelaySockets,
    extra: {
      relayConfig: {
        urls: [
          'wss://broker.emqx.io:8084/mqtt',
          'wss://broker.hivemq.com:8884/mqtt',
          'wss://test.mosquitto.org:8081/mqtt'
        ]
      }
    }
  },
  {
    key: 'nostr',
    label: 'Nostr 中继',
    join: joinNostr,
    sockets: nostrRelaySockets,
    extra: {}
  }
]

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

function liveSocketCount(getSockets) {
  try {
    return Object.values(getSockets() || {}).filter(socket => socket && socket.readyState === 1).length
  } catch {
    return 0
  }
}

async function waitForSignal(sockets, timeout) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (liveSocketCount(sockets) > 0) return true
    await sleep(220)
  }
  return liveSocketCount(sockets) > 0
}

/**
 * 联机内核：只负责接入公共信令网络，不理解任何游戏规则。
 * 返回一个已就绪的 Trystero room。
 */
export async function connectRoom({roomId, password, maxUsers, onChannel}) {
  const base = {
    appId: APP_ID,
    // 每个标签页一个一次性身份：不写 IndexedDB，适合陌生人场景，也方便本机多窗口自测
    identity: 'none',
    rtcConfig: RTC_CONFIG,
    ...(password ? {password} : {}),
    ...(maxUsers ? {maxUsers} : {})
  }

  for (const strategy of STRATEGIES) {
    let room = null
    try {
      room = strategy.join({...base, ...strategy.extra}, roomId)
      const ready = await Promise.race([
        room.ready.then(() => true),
        sleep(7000).then(() => false)
      ])
      if (!ready) throw new Error('room not ready')
      const live = await waitForSignal(strategy.sockets, 4500)
      if (!live) throw new Error('relay unreachable')
      onChannel?.({key: strategy.key, label: strategy.label})
      return {room, channel: strategy.key, channelLabel: strategy.label}
    } catch {
      try {
        await room?.leave()
      } catch {
        /* 已经关闭 */
      }
    }
  }

  throw new Error('无法连接公共信令网络，请检查网络后重试')
}
