/**
 * 坦克联机公共信令连接
 *
 * 与「瞬连」使用完全相同的无服务器原理与命名空间：
 * - Trystero + 公共 MQTT / Nostr 信令
 * - WebRTC DataChannel 直连
 * - 房间命名 table-tank-arena-<code>
 *
 * 菜单大厅与战斗页共用本模块，避免两套连接逻辑分叉。
 */
import { joinRoom as joinMqtt, getRelaySockets as mqttRelaySockets } from '@trystero-p2p/mqtt';
import { joinRoom as joinNostr, getRelaySockets as nostrRelaySockets } from '@trystero-p2p/nostr';

export const TANK_APP_ID = 'shunlian-p2p-arena-8c41f2';
export const TANK_LOBBY_ROOM = 'lobby-v3-tank-arena';

const PASSWORD_PREFIX = 'shunlian-room:tank-arena:';

const RTC_CONFIG = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.miwifi.com:3478'] },
    { urls: ['stun:stun.qq.com:3478', 'stun:stun.cloudflare.com:3478'] },
  ],
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function liveSocketCount(getSockets: () => Record<string, WebSocket>): number {
  try {
    return Object.values(getSockets() || {}).filter((socket) => socket && socket.readyState === 1).length;
  } catch {
    return 0;
  }
}

async function waitForSignal(getSockets: () => Record<string, WebSocket>, timeout: number): Promise<boolean> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (liveSocketCount(getSockets) > 0) return true;
    await sleep(180);
  }
  return liveSocketCount(getSockets) > 0;
}

export function tankRoomIdForCode(code: string): string {
  return `table-tank-arena-${code}`;
}

export function tankPasswordForCode(code: string): string {
  return `${PASSWORD_PREFIX}${code}`;
}

export type TankRoom = Awaited<ReturnType<typeof joinMqtt>>;

/** 连接公共信令并加入房间：MQTT 三组 broker → Nostr 兜底 */
export async function connectTankRoom(roomId: string, password = '', maxUsers = 2): Promise<TankRoom> {
  const base = {
    appId: TANK_APP_ID,
    identity: 'none' as const,
    rtcConfig: RTC_CONFIG,
    maxUsers,
    ...(password ? { password } : {}),
  };
  const strategies = [
    {
      join: joinMqtt,
      sockets: mqttRelaySockets,
      extra: {
        relayConfig: {
          urls: [
            'wss://broker.emqx.io:8084/mqtt',
            'wss://broker.hivemq.com:8884/mqtt',
            'wss://test.mosquitto.org:8081/mqtt',
          ],
        },
      },
    },
    { join: joinNostr, sockets: nostrRelaySockets, extra: {} },
  ];

  for (const strategy of strategies) {
    let room = null;
    try {
      room = strategy.join({ ...base, ...strategy.extra }, roomId);
      const ready = await Promise.race([room.ready.then(() => true), sleep(6000).then(() => false)]);
      if (!ready) throw new Error('room not ready');
      const live = await waitForSignal(strategy.sockets, 4500);
      if (!live) throw new Error('relay unreachable');
      return room;
    } catch {
      try {
        await room?.leave();
      } catch {
        /* 已经关闭 */
      }
    }
  }
  throw new Error('无法连接公共信令网络');
}