/**
 * 2D 坦克 · P2P 联机输入锁步
 *
 * 与「瞬连」共用同一套无服务器原理：
 * - Trystero + 公共 MQTT / Nostr 信令，WebRTC DataChannel 直连；
 * - 6 位房间码命名与瞬连完全一致（table-tank-arena-<code> / shunlian-room:<code>）；
 * - 不经过任何自建服务器。
 *
 * 同步方式：双方各跑一份确定性 GameSim（关闭武器随机散布），按固定 1/60s 步长推进；
 * 每帧把自己的输入发给对方，输入固定延后若干帧生效，从而在两边执行完全相同的输入序列。
 * 地图与基地是左右镜像对称的，因此客机侧用同一张地图、同样的左侧出生点即可，
 * 只需把「远端玩家的输入」做镜像换算（x → 地图宽 - x，转向取反、左右履带互换）。
 */
import type { OnlineBattleGame, OnlineInputSnapshot, OnlineStatus } from './onlineTypes';
import {
  buildOnlineHi,
  mirrorInput,
  opponentNicknameFrom,
  type OnlineHandshakeMessage,
} from './onlineTypes';
import { connectTankRoom, tankPasswordForCode, tankRoomIdForCode, type TankRoom } from './connect';

const ACTION_NAME = 'tanknet';
const STEP = 1 / 60;
/** 本地输入提前发送的帧数：约 133ms，用于吸收网络抖动 */
const INPUT_DELAY = 8;
/** 超过这个时间没有收到对方输入，视为连接异常（仅提示，不判负） */
const WAIT_WARN_MS = 3000;

const EMPTY_INPUT: OnlineInputSnapshot = {
  intent: { drive: 0, turn: 0, leftTrack: 0, rightTrack: 0 },
  mouseAim: null,
  fireHeld: false,
  chargeHeld: false,
  detectorHeld: false,
};

type InputMessage = {
  t: 'i';
  f: number;
  d: number;
  u: number;
  l: number;
  r: number;
  x: number | null;
  y: number | null;
  fw: number;
  /** 蓄力键（1 = 按住） */
  ch: number;
  de: number;
};

type NetMessage =
  | OnlineHandshakeMessage
  | { t: 'hello'; v: number }
  | { t: 'ack' }
  | { t: 'go' }
  | InputMessage
  | { t: 'bye' };

export interface OnlineBattleOptions {
  code: string;
  role: 'host' | 'guest';
  game: OnlineBattleGame;
  /** 本机玩家昵称：随 hi 握手同步给对手 */
  localNick?: string;
  /** 收到对手昵称时回调（HUD 显示 / 页面状态提示） */
  onOpponentName?: (nick: string) => void;
  onStatus?: (status: OnlineStatus, detail?: string) => void;
}

type TankNetAction = {
  send: (msg: NetMessage, options?: { target?: string }) => Promise<void>;
  onMessage: (handler: (msg: NetMessage, context: { peerId: string }) => void) => () => void;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export class OnlineBattle {
  private readonly options: OnlineBattleOptions;
  private room: TankRoom | null = null;
  private net: TankNetAction | null = null;
  private peerId = '';
  private running = false;
  private started = false;
  private acc = 0;
  private frame = 0;
  private readonly localInputs = new Map<number, OnlineInputSnapshot>();
  private readonly remoteInputs = new Map<number, OnlineInputSnapshot>();
  private readonly sentFrames = new Set<number>();
  private helloTimer: ReturnType<typeof setInterval> | null = null;
  private waitSince = 0;
  private lastStatus: OnlineStatus | null = null;
  private opponentNick = '';
  private destroyed = false;

  constructor(options: OnlineBattleOptions) {
    this.options = options;
  }

  /** 开始连接：加入与瞬连相同的房间，等待对方进入 */
  async start(): Promise<void> {
    this.setStatus('connecting');
    try {
      this.room = await connectTankRoom(
        tankRoomIdForCode(this.options.code),
        tankPasswordForCode(this.options.code),
        2,
      );
      const self = await this.room.getSelf();
      this.net = this.room.makeAction<NetMessage>(ACTION_NAME);
      this.net.onMessage((msg, context) => this.handleMessage(msg, context.peerId));
      this.room.onPeerJoin(({ peerId }) => this.handlePeerJoin(peerId));
      this.room.onPeerLeave(() => this.handlePeerLeave());
      this.setStatus('waiting');
      // Host 主动打招呼；Guest 也主动发送 hi，双方都不依赖“谁先进房”
      this.helloTimer = setInterval(() => {
        if (this.started || this.destroyed) return;
        if (this.peerId) this.sendHi();
        void self;
      }, 700);
      if (this.peerId) this.sendHi();
    } catch (error) {
      this.setStatus('error', error instanceof Error ? error.message : '连接失败');
    }
  }

  private setStatus(status: OnlineStatus, detail?: string): void {
    if (this.lastStatus === status && !detail) return;
    this.lastStatus = status;
    this.options.onStatus?.(status, detail);
  }

  private send(msg: NetMessage): void {
    if (!this.peerId || !this.net) return;
    this.net.send(msg, { target: this.peerId }).catch(() => {
      /* 对端暂时不可达 */
    });
  }

  /** 握手消息带上本机昵称，对手收到后即可在 HUD 显示双方名字 */
  private sendHi(): void {
    this.send(buildOnlineHi(this.options.role, this.options.localNick));
  }

  private handlePeerJoin(peerId: string): void {
    this.peerId = peerId;
    this.sendHi();
  }

  /** 记录对手昵称：只接受规范化后的 1–12 字符短文本 */
  private rememberOpponentNick(raw: unknown): void {
    const nick = opponentNicknameFrom(raw);
    if (!nick || nick === this.opponentNick) return;
    this.opponentNick = nick;
    this.options.onOpponentName?.(nick);
  }

  private handlePeerLeave(): void {
    if (this.destroyed) return;
    this.running = false;
    // 对手离开不结束对局：交给本地 GameApp 用 AI 接管敌方，继续打完本局
    this.options.game.handleOnlinePeerLeft?.();
    this.setStatus('peer-left', '对手已离开，AI 接管对局');
  }

  private handleMessage(msg: NetMessage, peerId: string): void {
    if (!msg || typeof msg !== 'object') return;
    this.peerId = peerId;
    switch (msg.t) {
      case 'hi':
        this.rememberOpponentNick(msg.nick);
        this.send({ t: 'hello', v: 1 });
        break;
      case 'hello':
        this.send({ t: 'ack' });
        break;
      case 'ack':
        if (this.options.role !== 'host') break;
        this.send({ t: 'go' });
        this.beginPlay();
        break;
      case 'go':
        if (this.options.role !== 'guest') break;
        this.beginPlay();
        break;
      case 'i':
        if (typeof msg.f === 'number' && Number.isFinite(msg.f)) {
          this.remoteInputs.set(msg.f, {
            intent: {
              drive: Number(msg.d) || 0,
              turn: Number(msg.u) || 0,
              leftTrack: Number(msg.l) || 0,
              rightTrack: Number(msg.r) || 0,
            },
            mouseAim:
              typeof msg.x === 'number' && typeof msg.y === 'number' ? { x: msg.x, y: msg.y } : null,
            fireHeld: msg.fw === 1,
            chargeHeld: msg.ch === 1,
            detectorHeld: msg.de === 1,
          });
        }
        break;
      case 'bye':
        this.handlePeerLeave();
        break;
    }
  }

  /** 双方握手完成：预填前几帧输入，然后一起进入锁步循环 */
  private beginPlay(): void {
    if (this.started || this.destroyed) return;
    this.started = true;
    this.running = true;
    this.acc = 0;
    this.frame = 0;
    this.localInputs.clear();
    this.remoteInputs.clear();
    this.sentFrames.clear();
    if (this.helloTimer) {
      clearInterval(this.helloTimer);
      this.helloTimer = null;
    }
    for (let f = 0; f < INPUT_DELAY; f += 1) {
      this.localInputs.set(f, EMPTY_INPUT);
      this.sentFrames.add(f);
      this.send(this.toMessage(f, EMPTY_INPUT));
    }
    this.options.game.setOnlinePaused(false);
    this.setStatus('playing');
  }

  private toMessage(frame: number, input: OnlineInputSnapshot): InputMessage {
    return {
      t: 'i',
      f: frame,
      d: round2(input.intent.drive),
      u: round2(input.intent.turn),
      l: round2(input.intent.leftTrack),
      r: round2(input.intent.rightTrack),
      x: input.mouseAim ? round2(input.mouseAim.x) : null,
      y: input.mouseAim ? round2(input.mouseAim.y) : null,
      fw: input.fireHeld ? 1 : 0,
      ch: input.chargeHeld ? 1 : 0,
      de: input.detectorHeld ? 1 : 0,
    };
  }

  /** 由 GameApp 每个渲染帧调用：累计固定步长并消费输入缓冲 */
  tick(dt: number, local: OnlineInputSnapshot): void {
    if (!this.running || this.destroyed) return;
    this.acc = Math.min(this.acc + dt, 0.2);
    while (this.acc >= STEP) {
      const frame = this.frame;
      const sendFrame = frame + INPUT_DELAY;
      if (!this.sentFrames.has(sendFrame)) {
        this.sentFrames.add(sendFrame);
        this.localInputs.set(sendFrame, local);
        this.send(this.toMessage(sendFrame, local));
      }
      const localInput = this.localInputs.get(frame) ?? EMPTY_INPUT;
      const remoteInput = this.remoteInputs.get(frame);
      if (!remoteInput) {
        this.acc = 0;
        if (this.waitSince === 0) this.waitSince = Date.now();
        if (Date.now() - this.waitSince > 500) this.setStatus('syncing');
        if (Date.now() - this.waitSince > WAIT_WARN_MS) {
          this.setStatus('syncing', '网络延迟较高，正在等待对手输入');
        }
        return;
      }
      this.waitSince = 0;
      if (this.lastStatus !== 'playing') this.setStatus('playing');
      const mapWidth = this.options.game.getOnlineMapWidth();
      this.options.game.advanceOnlineStep(localInput, mirrorInput(remoteInput, mapWidth));
      this.localInputs.delete(frame);
      this.remoteInputs.delete(frame);
      this.sentFrames.delete(frame);
      this.frame += 1;
      this.acc -= STEP;
    }
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.running = false;
    if (this.helloTimer) {
      clearInterval(this.helloTimer);
      this.helloTimer = null;
    }
    try {
      this.send({ t: 'bye' });
    } catch {
      /* 忽略 */
    }
    try {
      await this.room?.leave();
    } catch {
      /* 忽略 */
    }
  }
}