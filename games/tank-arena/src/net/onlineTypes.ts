import type { ChassisIntent } from '../controlDebug/bindings';
import { normalizeNickname } from '../player/nickname';

/** 输入锁步中一帧的本地输入快照 */
export interface OnlineInputSnapshot {
  intent: ChassisIntent;
  mouseAim: { x: number; y: number } | null;
  fireHeld: boolean;
  /** 蓄力键（长按蓄力、松开齐射） */
  chargeHeld: boolean;
  detectorHeld: boolean;
}

/** 联机握手的 hi 消息：携带昵称，供双方 HUD 显示真实玩家名 */
export interface OnlineHandshakeMessage {
  t: 'hi';
  role: 'host' | 'guest';
  nick?: string;
}

/** 构造本机 hi 消息：昵称统一规范化，空昵称不写入消息体 */
export function buildOnlineHi(role: 'host' | 'guest', localNick: string | undefined): OnlineHandshakeMessage {
  const nick = normalizeNickname(localNick ?? '');
  return { t: 'hi', role, ...(nick ? { nick } : {}) };
}

/** 读取对手 hi 消息中的昵称：只接受字符串并规范化为 1–12 个显示字符 */
export function opponentNicknameFrom(raw: unknown): string {
  return normalizeNickname(typeof raw === 'string' ? raw : '');
}

/** 联机状态（用于 beta 页面展示遮罩文案） */
export type OnlineStatus = 'connecting' | 'waiting' | 'syncing' | 'playing' | 'peer-left' | 'error';

/** GameApp 提供给 OnlineBattle 的最小接口（避免相互 import 造成循环依赖） */
export interface OnlineBattleGame {
  /** 推进一个固定步（1/60s）：本地输入作用于己方，远程输入作用于敌方 */
  advanceOnlineStep(local: OnlineInputSnapshot, remote: OnlineInputSnapshot): void;
  /** 地图宽度：远程输入瞄准坐标需要按镜像世界转换 */
  getOnlineMapWidth(): number;
  /** 暂停 / 恢复战场模拟（等待连接时暂停） */
  setOnlinePaused(paused: boolean): void;
  /** 对手离线 / 主动退出：由本机 AI 接管敌方，锁定步对局继续 */
  handleOnlinePeerLeft?(): void;
}
/**
 * 镜像世界中的输入换算：x 轴翻转、转向取反、左右履带互换。
 * 双方地图与基地左右镜像对称，客机以同一张地图的左侧出生点作战，
 * 远端玩家的输入需要先按镜像世界换算，才能对应到本机世界里的敌方坦克。
 */
export function mirrorInput(input: OnlineInputSnapshot, mapWidth: number): OnlineInputSnapshot {
  const intent: ChassisIntent = {
    drive: input.intent.drive,
    turn: -input.intent.turn,
    leftTrack: input.intent.rightTrack,
    rightTrack: input.intent.leftTrack,
  };
  return {
    intent,
    mouseAim: input.mouseAim ? { x: mapWidth - input.mouseAim.x, y: input.mouseAim.y } : null,
    fireHeld: input.fireHeld,
    chargeHeld: input.chargeHeld,
    detectorHeld: input.detectorHeld,
  };
}