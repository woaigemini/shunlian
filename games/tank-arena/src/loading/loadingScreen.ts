/**
 * 坦克对战 · 统一加载界面控制器
 *
 * 设计目标：
 * - 首屏静态可见：HTML 预置 .boot-screen 骨架，模块脚本尚未加载时也能立即显示；
 * - 真实进度：页面把初始化拆成若干阶段，阶段之间让出主线程，本类负责把进度映射到界面；
 * - 统一视觉：进入游戏（boot）与对局开始（battle）共用同一套「战术终端」皮肤；
 * - 可控退场：完成后先充满进度条、再淡出，避免画面闪烁。
 *
 * 本模块不依赖任何游戏模块，可被 menu / beta / index 任意入口复用。
 */

import { LoadingBattle } from './loadingBattle';
import { LoadingAudio } from './loadingAudio';

export type LoadingVariant = 'boot' | 'battle';

export interface LoadingMeta {
  /** 战场名称 */
  map?: string;
  /** 模式（人机 / P2P 联机 等） */
  mode?: string;
  /** 本场出战坦克 */
  vehicle?: string;
}

export interface LoadingShowOptions {
  variant?: LoadingVariant;
  /** 主标题下方的当前模式文案 */
  mode?: string;
  meta?: LoadingMeta;
  tips?: readonly string[];
  /** 最短展示时长（毫秒）；页面初次加载传 0，由真实初始化耗时决定 */
  minVisibleMs?: number;
}

export interface LoadingAttachOptions {
  /** 是否为页面初次加载（初次不强制最短展示时长） */
  initial?: boolean;
  /**
   * 装饰动画级别：
   * - full：完整坦克对射贴图动画（战斗页使用）；
   * - lite：仅保留 HTML 静态构图，不额外请求爆炸 / 残骸等贴图（菜单等短过渡页面使用，
   *   避免十余张非关键贴图与首屏关键脚本抢带宽，也避免拖慢 iframe 的 load 事件）。
   */
  decorations?: 'full' | 'lite';
}

const DEFAULT_TIPS: readonly string[] = [
  '提示 · WASD / 方向键 驾驶 · 鼠标瞄准 · 左键 / 空格 开火',
  '提示 · 四角抢星升阶 · 升阶解锁更强火力',
  '提示 · 按住 Alt 呼出系统鼠标，可点击 HUD 按钮',
  '提示 · 车库中的配装会带入每一场战斗',
  '提示 · P2P 联机通过 WebRTC 直连，不经过游戏服务器',
];

const BOOT_TIPS: readonly string[] = [
  '提示 · 正在唤醒战场核心，请稍候',
  '提示 · WASD / 方向键 驾驶 · 鼠标瞄准 · 左键 / 空格 开火',
  '提示 · 长按右键 / C 蓄力齐射',
  '提示 · 四角抢星升阶 · 升阶解锁更强火力',
  '提示 · 按住 Alt 呼出系统鼠标',
];

const BATTLE_TIPS: readonly string[] = [
  '作战提示 · 车头恒朝屏幕上方，航向由底盘转向控制',
  '作战提示 · 四角星点可升阶，优先控星建立优势',
  '作战提示 · 探测器可提前发现掩体后的目标',
  '作战提示 · 墙体可被重火力击穿，注意侧翼',
  '作战提示 · 按住 Alt 呼出系统鼠标操作 HUD',
];

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 加载界面句柄。
 *
 * 使用方式（页面入口）：
 *   const boot = LoadingScreen.attach();           // 接管 HTML 预置骨架
 *   boot?.setPlan(['读取档案', '绘制场景', ...]);   // 设置阶段总数
 *   boot?.setProgress(0.3, '正在绘制登录场景…', '初始化美术层');
 *   await boot?.nextFrame();                       // 让浏览器真正绘制
 *   await boot?.complete();
 */
export class LoadingScreen {
  private readonly root: HTMLElement;
  private readonly stageEl: HTMLElement | null;
  private readonly detailEl: HTMLElement | null;
  private readonly percentEl: HTMLElement | null;
  private readonly fillEl: HTMLElement | null;
  private readonly sparkEl: HTMLElement | null;
  private readonly stepEl: HTMLElement | null;
  private readonly modeEl: HTMLElement | null;
  private readonly contextEl: HTMLElement | null;
  private readonly mapEl: HTMLElement | null;
  private readonly modeNameEl: HTMLElement | null;
  private readonly vehicleEl: HTMLElement | null;
  private readonly tipEl: HTMLElement | null;
  private readonly errorEl: HTMLElement | null;
  private readonly errorMsgEl: HTMLElement | null;
  private readonly hpFillEl: HTMLElement | null;
  private readonly hpNumberEl: HTMLElement | null;
  private readonly hpNoteEl: HTMLElement | null;
  private readonly battle: LoadingBattle | null;
  /** 加载界面音效：首次用户手势后自动解锁，未解锁时全静默 */
  private readonly audio = new LoadingAudio();

  private target = 0;
  private display = 0;
  private rafId = 0;
  private lastTick = 0;
  private visibleSince = 0;
  private minVisibleMs = 0;
  private completed = false;
  private planTotal = 0;
  private tips: readonly string[] = BOOT_TIPS;
  private tipIndex = 0;
  private tipTimer = 0;
  /** 阶段文案去重：只在阶段变化时播放终端轻响 */
  private lastStageLabel = '';
  /** 展示代次：重新 show 后让上一次未完成的退场流程自动失效 */
  private generation = 0;

  private constructor(root: HTMLElement, decorations: 'full' | 'lite' = 'full') {
    this.root = root;
    const pick = <T extends HTMLElement>(selector: string): T | null => root.querySelector<T>(selector);
    this.stageEl = pick('#boot-stage');
    this.detailEl = pick('#boot-detail');
    this.percentEl = pick('#boot-percent');
    this.fillEl = pick('#boot-fill');
    this.sparkEl = pick('#boot-spark');
    this.stepEl = pick('#boot-step');
    this.modeEl = pick('#boot-mode');
    this.contextEl = pick('#boot-context');
    this.mapEl = pick('#boot-map');
    this.modeNameEl = pick('#boot-mode-name');
    this.vehicleEl = pick('#boot-vehicle');
    this.tipEl = pick('#boot-tip');
    this.errorEl = pick('#boot-error');
    this.errorMsgEl = pick('#boot-error-msg');
    this.hpFillEl = pick('#boot-hp-fill');
    this.hpNumberEl = pick('#boot-hp-number');
    this.hpNoteEl = pick('#boot-hp-note');
    this.battle = decorations === 'full' ? LoadingBattle.attach(root, this.audio) : null;
    pick<HTMLButtonElement>('#boot-retry')?.addEventListener('click', () => window.location.reload());
    this.paint();
  }

  /**
   * 接管页面中预置的加载层。
   * @param selector 加载层选择器
   * @param options 初次加载标记与装饰动画级别
   */
  static attach(selector = '#boot-screen', options: LoadingAttachOptions = {}): LoadingScreen | null {
    if (typeof document === 'undefined') return null;
    const root = document.querySelector<HTMLElement>(selector);
    if (!root) return null;
    const screen = new LoadingScreen(root, options.decorations ?? 'full');
    if (options.initial !== false) screen.show({ minVisibleMs: 0 });
    return screen;
  }

  /** 显示（或再次显示）加载层并重置进度。车库确认后重新进入战场时会再次调用。 */
  show(options: LoadingShowOptions = {}): void {
    this.generation += 1;
    this.stopTipRotation();
    this.root.classList.remove('is-hidden', 'is-leaving', 'is-done', 'is-error');
    this.root.classList.add('is-live');
    this.root.removeAttribute('aria-hidden');
    document.body.classList.add('is-booting');

    if (options.variant) this.root.dataset.variant = options.variant;
    if (options.mode !== undefined) this.setMode(options.mode);
    this.setMeta(options.meta ?? {});

    const variant = this.root.dataset.variant;
    this.tips = options.tips ?? (variant === 'battle' ? BATTLE_TIPS : BOOT_TIPS);
    this.tipIndex = 0;
    this.setTip(this.tips[0] ?? '');
    this.startTipRotation();

    this.completed = false;
    this.lastStageLabel = '';
    this.battle?.resume();
    this.battle?.reset();
    this.target = 0;
    this.display = 0;
    this.paint();
    this.visibleSince = performance.now();
    this.minVisibleMs = Math.max(0, options.minVisibleMs ?? 700);
  }

  /** 设置阶段总数（用于底部 STAGE 03 / 07 读数）。 */
  setPlan(labels: readonly string[]): void {
    this.planTotal = labels.length;
    if (this.stepEl) {
      this.stepEl.textContent = this.planTotal > 0 ? `01 / ${pad2(this.planTotal)}` : 'BOOT';
    }
  }

  /** 主标题下方的模式文案。 */
  setMode(mode: string): void {
    if (this.modeEl) this.modeEl.textContent = mode;
  }

  /** 作战信息（战场 / 模式 / 出战坦克）。传空对象则隐藏信息区。 */
  setMeta(meta: LoadingMeta): void {
    const hasMeta = Boolean(meta.map || meta.mode || meta.vehicle);
    if (this.contextEl) this.contextEl.hidden = !hasMeta;
    if (this.mapEl) this.mapEl.textContent = meta.map || '—';
    if (this.modeNameEl) this.modeNameEl.textContent = meta.mode || '—';
    if (this.vehicleEl) this.vehicleEl.textContent = meta.vehicle || '—';
  }

  /** 设置进度（0–1）与阶段文案；进度只增不减，避免界面回跳。 */
  setProgress(progress: number, label?: string, detail?: string): void {
    const next = clamp01(progress);
    this.target = Math.max(this.target, next);
    if (label && this.stageEl) {
      if (label !== this.lastStageLabel) {
        if (this.lastStageLabel) this.audio.play('stage-tick', 0.35);
        this.lastStageLabel = label;
      }
      this.stageEl.textContent = label;
    }
    if (detail !== undefined && this.detailEl) this.detailEl.textContent = detail;
    if (this.planTotal > 0 && this.stepEl) {
      const step = Math.max(1, Math.min(this.planTotal, Math.ceil(this.target * this.planTotal)));
      this.stepEl.textContent = `${pad2(step)} / ${pad2(this.planTotal)}`;
    }
    this.ensureAnimating();
  }

  /** 等待浏览器完成若干次绘制（阶段之间让出主线程，保证进度条可见）。 */
  async nextFrame(frames = 2): Promise<void> {
    for (let i = 0; i < frames; i += 1) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  }

  /** 完成加载：充满进度条、等待最短展示时长后淡出。 */
  async complete(label = '准备就绪', detail = ''): Promise<void> {
    if (this.completed) return;
    this.completed = true;
    const gen = this.generation;
    if (label && this.stageEl) this.stageEl.textContent = label;
    if (detail && this.detailEl) this.detailEl.textContent = detail;
    this.target = 1;
    this.ensureAnimating();
    await this.waitSettled();
    // 等待期间若被 show() 重新拉起（车库确认后二次加载），本次退场作废
    if (gen !== this.generation) return;

    // 加载条创意收尾：敌方装甲归零 → 处决弹 → 爆炸 → 残骸
    if (this.battle) {
      await this.battle.victory();
      if (gen !== this.generation) return;
    }

    const remain = this.minVisibleMs - (performance.now() - this.visibleSince);
    if (remain > 0) await new Promise<void>((resolve) => window.setTimeout(resolve, remain));
    if (gen !== this.generation) return;
    await this.nextFrame(1);
    if (gen !== this.generation) return;

    this.root.classList.add('is-done', 'is-leaving');
    this.root.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('is-booting');
    this.stopTipRotation();
    await new Promise<void>((resolve) => window.setTimeout(resolve, 720));
    if (gen !== this.generation) return;
    this.root.classList.add('is-hidden');
    this.root.classList.remove('is-leaving');
    this.battle?.pause();
    // 加载页的炮火 / 爆炸 / 胜利音效到此为止，避免与进入游戏后的音乐、战斗音效叠在一起。
    this.audio.stopAll();
  }

  /** 加载失败：停住进度并展示错误与重试入口。 */
  fail(message: string, detail = ''): void {
    this.stopTipRotation();
    this.root.classList.add('is-error');
    this.root.classList.remove('is-live');
    this.root.setAttribute('aria-hidden', 'false');
    document.body.classList.remove('is-booting');
    if (this.stageEl) this.stageEl.textContent = message;
    if (this.detailEl) this.detailEl.textContent = detail || '请检查浏览器控制台后重试';
    if (this.errorEl) this.errorEl.hidden = false;
    if (this.errorMsgEl) this.errorMsgEl.textContent = detail || '加载过程中发生异常，请重新加载页面。';
    this.battle?.halt();
    this.audio.stopAll();
  }

  /** 页面卸载：停止加载页音效与动画，避免残留在下一个页面里 */
  dispose(): void {
    this.audio.stopAll();
    this.audio.dispose();
    this.battle?.pause();
    this.stopTipRotation();
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /* ───────────────────────── 内部实现 ───────────────────────── */

  private ensureAnimating(): void {
    if (this.rafId) return;
    this.lastTick = performance.now();
    this.rafId = requestAnimationFrame(this.step);
  }

  private readonly step = (now: number): void => {
    this.rafId = 0;
    const dt = Math.min(0.2, Math.max(0, (now - this.lastTick) / 1000));
    this.lastTick = now;
    // 指数逼近：进度条平滑追随真实目标值
    const ease = 1 - Math.exp(-dt * 9);
    this.display += (this.target - this.display) * ease;
    if (Math.abs(this.target - this.display) < 0.0008) this.display = this.target;
    this.paint();
    if (this.display !== this.target) this.rafId = requestAnimationFrame(this.step);
  };

  private paint(): void {
    const pct = this.display * 100;
    if (this.fillEl) this.fillEl.style.width = `${pct.toFixed(2)}%`;
    if (this.sparkEl) {
      this.sparkEl.style.left = `${pct.toFixed(2)}%`;
      this.sparkEl.style.opacity = pct > 0.8 ? '1' : '0';
    }
    if (this.percentEl) this.percentEl.textContent = pad2(Math.round(pct));

    // 创意进度条：加载进度上升 = 敌方装甲被打空
    const hp = Math.max(0, Math.round(100 - pct));
    if (this.hpFillEl) {
      this.hpFillEl.style.width = `${Math.max(0, 100 - pct).toFixed(2)}%`;
      this.hpFillEl.dataset.level = hp > 55 ? 'ok' : hp > 25 ? 'warn' : 'danger';
    }
    if (this.hpNumberEl) this.hpNumberEl.textContent = pad2(hp);
    if (this.hpNoteEl) {
      this.hpNoteEl.textContent =
        hp <= 0
          ? '目标击毁 · TARGET DESTROYED'
          : hp <= 33
            ? '装甲濒危 · CRITICAL'
            : hp <= 66
              ? '装甲受损 · DAMAGED'
              : '装甲完整 · SUPPRESSING';
    }
    this.battle?.setHealthRatio(hp / 100);
  }

  private async waitSettled(): Promise<void> {
    const started = performance.now();
    while (this.display < this.target - 0.002 && performance.now() - started < 900) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    this.display = this.target;
    this.paint();
  }

  private setTip(text: string): void {
    if (this.tipEl) this.tipEl.textContent = text;
  }

  private startTipRotation(): void {
    this.stopTipRotation();
    if (!this.tipEl || this.tips.length < 2) return;
    this.tipTimer = window.setInterval(() => {
      this.tipIndex = (this.tipIndex + 1) % this.tips.length;
      const el = this.tipEl;
      if (!el) return;
      el.classList.remove('is-swap');
      // 强制重排以重启动画
      void el.offsetWidth;
      el.textContent = this.tips[this.tipIndex];
      el.classList.add('is-swap');
    }, 3600);
  }

  private stopTipRotation(): void {
    if (this.tipTimer) {
      window.clearInterval(this.tipTimer);
      this.tipTimer = 0;
    }
  }
}