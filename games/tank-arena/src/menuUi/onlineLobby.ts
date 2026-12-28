/**
 * 坦克对战 · 菜单联机大厅（P2P）
 *
 * 两种进入方式：
 * 1. 快速匹配：进入公共大厅 `lobby-v3-tank-arena`，通过 hi/pair 消息配对；
 * 2. 房间码：双方加入 `table-tank-arena-<code>`，看到对方进入后直接进入战场。
 *
 * 配对完成后由菜单跳转到 beta.html?online=1&code=...&role=host|guest，
 * 战斗页会重新加入同一个 WebRTC 房间，开始输入锁步对战。
 */
import type { TankRoom } from '../net/connect';
import { normalizeNickname } from '../player/nickname';
import { normalizeTankCode } from './tankCode';

export { normalizeTankCode } from './tankCode';

export type OnlinePhase = 'idle' | 'searching' | 'waiting';

type StatusTone = 'muted' | 'ok' | 'error';
type ToastTone = 'ok' | 'info' | 'warn';

interface LobbyMessage {
  t: 'hi' | 'pair' | 'pair-ok';
  nick?: string;
  code?: string;
}

export interface TankOnlineLobbyOptions {
  getNick: () => string;
  onPhaseChange: (phase: OnlinePhase) => void;
  onStatus: (text: string, tone?: StatusTone) => void;
  onWaitStatus: (text: string, tone?: StatusTone) => void;
  onRoomCode: (code: string) => void;
  onToast: (text: string, tone?: ToastTone) => void;
  /** 进入战场：opponentNick 为大厅中同步到的对手昵称（房间码模式可能为空，由战斗页握手补全） */
  onLaunch: (code: string, role: 'host' | 'guest', opponentNick?: string) => void;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LOBBY_ROOM = 'lobby-v3-tank-arena';

function makeCode(): string {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}


export class TankOnlineLobby {
  private readonly options: TankOnlineLobbyOptions;
  phase: OnlinePhase = 'idle';
  private lobbyRoom: TankRoom | null = null;
  private lobbyAction: { send: (msg: LobbyMessage, options?: { target?: string }) => Promise<void> } | null = null;
  private waitRoom: TankRoom | null = null;
  private selfId = '';
  private readonly peers = new Map<string, { nick: string; seen: number }>();
  private pairing = false;
  private pairTimer = 0;
  private heartbeat = 0;
  private roomCode = '';

  constructor(options: TankOnlineLobbyOptions) {
    this.options = options;
  }

  /** 快速匹配：接入公共大厅并寻找对手 */
  async startQuickMatch(): Promise<void> {
    this.cancel(true);
    this.setPhase('searching');
    this.options.onStatus('正在接入公共信令…');
    this.options.onToast('正在接入公共大厅…', 'info');

    try {
      const net = await import('../net/connect');
      const room = await net.connectTankRoom(LOBBY_ROOM, '', 128);
      if (this.phase !== 'searching') {
        void room.leave().catch(() => {});
        return;
      }
      this.lobbyRoom = room;
      const self = await room.getSelf();
      this.selfId = self.peerId;
      const action = room.makeAction('tanklobby');
      this.lobbyAction = {
        send: (msg, options) => action.send(msg as never, options).catch(() => {}),
      };
      action.onMessage((raw: unknown, context: { peerId: string }) => {
        this.handleMessage(raw as LobbyMessage, context.peerId);
      });
      room.onPeerJoin(({ peerId }: { peerId: string }) => {
        this.peers.set(peerId, { nick: '玩家', seen: Date.now() });
        this.send({ t: 'hi', nick: this.options.getNick() }, peerId);
      });
      room.onPeerLeave(({ peerId }: { peerId: string }) => {
        this.peers.delete(peerId);
      });
      const sayHi = (): void => this.send({ t: 'hi', nick: this.options.getNick() });
      sayHi();
      this.heartbeat = window.setInterval(() => {
        sayHi();
        this.maybePair();
      }, 1500);
      this.options.onStatus('已接入公共大厅 · 正在寻找同样在等的人…', 'ok');
      this.options.onToast('已进入公共大厅 · 等待对手…', 'info');
    } catch (error) {
      this.setPhase('idle');
      this.options.onStatus(error instanceof Error ? error.message : '公共信令连接失败，请稍后重试', 'error');
      this.options.onToast('联机信令连接失败，请稍后重试', 'warn');
    }
  }

  /** 创建房间：生成房间码并等待朋友 */
  async createRoom(): Promise<void> {
    await this.openRoom(makeCode(), true);
  }

  /** 加入房间 */
  async joinRoom(rawCode: string): Promise<void> {
    const code = normalizeTankCode(rawCode);
    if (code.length !== 6) {
      this.options.onStatus('请输入 6 位房间码', 'error');
      this.options.onToast('请输入 6 位房间码', 'warn');
      return;
    }
    await this.openRoom(code, false);
  }

  /** 取消匹配 / 等待 */
  cancel(silent = false): void {
    const active = this.phase !== 'idle';
    this.resetRuntime();
    this.roomCode = '';
    this.setPhase('idle');
    if (!silent && active) this.options.onToast('已取消联机匹配', 'warn');
  }

  /** 生成邀请链接：打开游戏菜单并自动加入房间 */
  inviteLinkForCode(code: string): string {
    const url = new URL(location.href);
    url.hash = '';
    url.search = '';
    url.searchParams.set('screen', 'online');
    url.searchParams.set('code', code);
    const from = new URLSearchParams(location.search).get('from');
    if (from) url.searchParams.set('from', from);
    return url.toString();
  }

  destroy(): void {
    this.resetRuntime();
  }

  private setPhase(phase: OnlinePhase): void {
    this.phase = phase;
    this.options.onPhaseChange(phase);
  }

  private resetRuntime(): void {
    window.clearInterval(this.heartbeat);
    window.clearTimeout(this.pairTimer);
    this.heartbeat = 0;
    this.pairTimer = 0;
    const lobbyRoom = this.lobbyRoom;
    const waitRoom = this.waitRoom;
    this.lobbyRoom = null;
    this.lobbyAction = null;
    this.waitRoom = null;
    this.selfId = '';
    this.peers.clear();
    this.pairing = false;
    if (lobbyRoom) void lobbyRoom.leave().catch(() => {});
    if (waitRoom) void waitRoom.leave().catch(() => {});
  }

  private send(msg: LobbyMessage, target?: string): void {
    if (!this.lobbyAction) return;
    void this.lobbyAction.send(msg, target ? { target } : undefined).catch(() => {});
  }

  private maybePair(): void {
    if (this.phase !== 'searching' || this.pairing || !this.selfId) return;
    const now = Date.now();
    const candidates = [...this.peers.entries()]
      .filter(([id, peer]) => id !== this.selfId && now - peer.seen < 9000 && this.selfId < id)
      .map(([id]) => id)
      .sort();
    if (candidates.length === 0) return;

    this.pairing = true;
    const target = candidates[0];
    window.setTimeout(() => {
      if (!this.pairing || this.phase !== 'searching') return;
      const code = makeCode();
      this.roomCode = code;
      this.send({ t: 'pair', code }, target);
      this.pairTimer = window.setTimeout(() => {
        if (!this.pairing || this.phase !== 'searching') return;
        this.pairing = false;
        this.maybePair();
      }, 2600);
    }, 280);
  }

  private handleMessage(msg: LobbyMessage, peerId: string): void {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'hi') {
      const nick = normalizeNickname(String(msg.nick || '')) || '玩家';
      this.peers.set(peerId, { nick, seen: Date.now() });
      this.maybePair();
      return;
    }
    if (msg.t === 'pair') {
      if (this.phase !== 'searching' || this.pairing) return;
      const code = normalizeTankCode(msg.code || '');
      if (code.length !== 6) return;
      this.pairing = true;
      this.roomCode = code;
      const opponentNick = this.peers.get(peerId)?.nick;
      this.send({ t: 'pair-ok', code }, peerId);
      this.options.onStatus(
        `已找到对手${opponentNick ? ` ${opponentNick}` : ''} · 房间 ${code} · 正在进入战场…`,
        'ok',
      );
      window.setTimeout(() => this.launch(code, 'guest', opponentNick), 220);
      return;
    }
    if (msg.t === 'pair-ok') {
      if (!this.pairing || this.phase !== 'searching') return;
      const code = normalizeTankCode(msg.code || '');
      if (code.length !== 6 || code !== this.roomCode) return;
      const opponentNick = this.peers.get(peerId)?.nick;
      this.options.onStatus(
        `对手${opponentNick ? ` ${opponentNick}` : ''} 已连接 · 房间 ${code} · 正在进入战场…`,
        'ok',
      );
      window.setTimeout(() => this.launch(code, 'host', opponentNick), 140);
    }
  }

  private async openRoom(code: string, created: boolean): Promise<void> {
    this.cancel(true);
    this.setPhase('waiting');
    this.roomCode = code;
    this.options.onRoomCode(code);
    this.options.onWaitStatus(created ? '房间已创建 · 正在接入公共信令…' : '正在加入房间…');

    try {
      const net = await import('../net/connect');
      const room = await net.connectTankRoom(net.tankRoomIdForCode(code), net.tankPasswordForCode(code), 2);
      if (this.phase !== 'waiting' || this.roomCode !== code) {
        void room.leave().catch(() => {});
        return;
      }
      this.waitRoom = room;
      const self = await room.getSelf();
      room.onPeerJoin(({ peerId }: { peerId: string }) => {
        if (this.phase !== 'waiting' || this.roomCode !== code) return;
        const role = self.peerId < peerId ? 'host' : 'guest';
        this.options.onWaitStatus('对手已进入房间 · 正在进入战场…', 'ok');
        window.setTimeout(() => this.launch(code, role), 260);
      });
      this.options.onWaitStatus(created ? '房间已创建 · 等待朋友加入…' : '已进入房间 · 等待朋友加入…', 'ok');
    } catch (error) {
      this.setPhase('idle');
      this.options.onStatus(error instanceof Error ? error.message : '进入房间失败，请稍后重试', 'error');
      this.options.onToast('进入房间失败，请稍后重试', 'warn');
    }
  }

  private launch(code: string, role: 'host' | 'guest', opponentNick?: string): void {
    this.resetRuntime();
    this.options.onLaunch(code, role, opponentNick);
  }
}