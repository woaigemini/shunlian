/**
 * 触屏虚拟摇杆 + 战斗按键（横屏优先）。
 *
 * 背景：战斗页原本只有键盘 WASD / 鼠标操作，手机 / 平板进入战斗后无法移动。
 * 本模块在粗指针设备上创建：
 * - 左下虚拟摇杆：推杆 → 与键盘一致的 ChassisIntent（前进 / 后退 / 左右转向）；
 * - 右下开火键：按住 → 复用主炮开火；
 * - 开火键上方「蓄力 / 探测 / 视野」辅助键：补齐右键蓄力、F 探测、V 探测视野；
 * - 触摸画布其它区域仍由游戏原有的 canvas 指针事件负责瞄准与开火。
 *
 * 布局按横屏游戏设计：摇杆与开火键贴底，辅助键横排于开火键上方；尺寸随视口高度缩放，
 * 并避开刘海 / 底部手势条安全区。车库选择期间由 CSS（body.garage-select-open）整体隐藏。
 */

import type { ChassisIntent } from '../controlDebug/bindings';

export interface TouchSensitivity {
  /** 摇杆前后 / 左右输出倍率 */
  move: number;
  /** 摇杆转向输出倍率 */
  turn: number;
  /** 摇杆死区（0–0.3） */
  deadzone: number;
}

export interface TouchControlsOptions {
  onIntent: (intent: ChassisIntent | null) => void;
  onFire: (held: boolean) => void;
  /** 长按蓄力（等价鼠标右键 / C） */
  onCharge?: (held: boolean) => void;
  /** 按住探测器扫掠（等价 F） */
  onDetector?: (held: boolean) => void;
  /** 点按切换探测视野（等价 V） */
  onDetectorVision?: () => void;
  /** 炮塔转向按钮：-1 左转 / +1 右转 / 0 松开 */
  onTurretTurn?: (direction: -1 | 0 | 1) => void;
  /** 摇杆灵敏度 */
  sensitivity?: Partial<TouchSensitivity>;
}

const STYLE_ID = 'ta-touch-style';

const TOUCH_STYLE = `
body.ta-touch-mode .beta-detector,
body.ta-touch-mode .game-hint {
  display: none !important;
}

.ta-touch-layer {
  --ta-stick: clamp(104px, 30vh, 136px);
  --ta-fire: clamp(78px, 23vh, 100px);
  --ta-edge-x: max(16px, env(safe-area-inset-right));
  --ta-edge-y: max(12px, env(safe-area-inset-bottom));
  position: fixed;
  inset: 0;
  z-index: 30;
  pointer-events: none;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  font-family: "Microsoft YaHei", system-ui, sans-serif;
}

body.garage-select-open .ta-touch-layer,
body.ta-touch-hidden .ta-touch-layer {
  display: none !important;
}

.ta-touch-stick {
  position: absolute;
  left: max(16px, env(safe-area-inset-left));
  bottom: var(--ta-edge-y);
  width: var(--ta-stick);
  height: var(--ta-stick);
  border-radius: 50%;
  pointer-events: auto;
  touch-action: none;
  background: radial-gradient(circle at 50% 45%, rgba(56, 189, 248, 0.18), rgba(5, 12, 20, 0.55) 68%);
  border: 1px solid rgba(125, 211, 252, 0.55);
  box-shadow: 0 0 24px rgba(14, 165, 233, 0.22), inset 0 0 22px rgba(56, 189, 248, 0.12);
}

.ta-touch-stick-ring {
  position: absolute;
  inset: 12%;
  border-radius: 50%;
  border: 1px dashed rgba(125, 211, 252, 0.28);
  pointer-events: none;
}

.ta-touch-knob {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 42%;
  height: 42%;
  margin-left: -21%;
  margin-top: -21%;
  border-radius: 50%;
  background: radial-gradient(circle at 38% 30%, rgba(224, 242, 254, 0.95), rgba(56, 189, 248, 0.75) 52%, rgba(14, 116, 144, 0.9));
  border: 1px solid rgba(186, 230, 253, 0.9);
  box-shadow: 0 4px 16px rgba(2, 8, 20, 0.55);
  pointer-events: none;
  will-change: transform;
}

.ta-touch-stick-label {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 8%;
  text-align: center;
  font-size: 10px;
  letter-spacing: 2px;
  color: rgba(125, 211, 252, 0.8);
  pointer-events: none;
}

.ta-touch-fire {
  position: absolute;
  right: var(--ta-edge-x);
  bottom: var(--ta-edge-y);
  width: var(--ta-fire);
  height: var(--ta-fire);
  border-radius: 50%;
  pointer-events: auto;
  touch-action: none;
  cursor: pointer;
  border: 1px solid rgba(251, 113, 133, 0.8);
  color: #fff1f2;
  font-size: clamp(14px, 2.4vh, 17px);
  font-weight: 700;
  letter-spacing: 2px;
  background: radial-gradient(circle at 50% 38%, rgba(251, 113, 133, 0.95), rgba(159, 18, 57, 0.9) 68%);
  box-shadow: 0 0 26px rgba(244, 63, 94, 0.35), inset 0 0 20px rgba(255, 255, 255, 0.18);
}

.ta-touch-fire:active {
  filter: brightness(1.12);
}

.ta-touch-aux {
  position: absolute;
  right: var(--ta-edge-x);
  bottom: calc(var(--ta-edge-y) + var(--ta-fire) + 10px);
  display: flex;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none;
}

.ta-touch-aux-btn {
  pointer-events: auto;
  touch-action: none;
  cursor: pointer;
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  padding: 0;
  border-radius: 14px;
  border: 1px solid rgba(125, 211, 252, 0.45);
  background: linear-gradient(180deg, rgba(12, 30, 52, 0.92), rgba(6, 15, 28, 0.92));
  color: #cdeafd;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 1px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35), inset 0 0 16px rgba(56, 189, 248, 0.08);
}

.ta-touch-aux-btn:active,
.ta-touch-aux-btn.is-active {
  border-color: rgba(125, 211, 252, 0.9);
  background: linear-gradient(180deg, rgba(14, 116, 144, 0.92), rgba(8, 47, 73, 0.92));
  color: #f0f9ff;
}

.ta-touch-aux-btn[hidden] {
  display: none !important;
}

.ta-touch-charge {
  border-color: rgba(251, 191, 36, 0.55);
  color: #fde68a;
}

.ta-touch-charge:active,
.ta-touch-charge.is-active {
  border-color: rgba(251, 191, 36, 0.9);
  background: linear-gradient(180deg, rgba(146, 64, 14, 0.92), rgba(69, 26, 3, 0.92));
}

.ta-touch-vision {
  border-color: rgba(94, 241, 192, 0.5);
  color: #a7f3d0;
}

.ta-touch-vision.is-active {
  border-color: rgba(94, 241, 192, 0.95);
  background: linear-gradient(180deg, rgba(6, 95, 70, 0.92), rgba(4, 47, 46, 0.92));
  color: #ecfdf5;
}

/* 炮塔转向：开火键左侧的双箭头按键 */
.ta-touch-turret {
  position: absolute;
  right: calc(var(--ta-edge-x) + var(--ta-fire) + 10px);
  bottom: var(--ta-edge-y);
  display: flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.ta-touch-turret-label {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + 3px);
  text-align: center;
  color: rgba(125, 211, 252, 0.75);
  font-size: 9px;
  letter-spacing: 2px;
  pointer-events: none;
}

.ta-touch-turret-btn {
  pointer-events: auto;
  touch-action: none;
  cursor: pointer;
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid rgba(125, 211, 252, 0.5);
  background: linear-gradient(180deg, rgba(12, 30, 52, 0.9), rgba(6, 15, 28, 0.9));
  color: #bae6fd;
  font-size: 19px;
  line-height: 1;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35), inset 0 0 16px rgba(56, 189, 248, 0.08);
}

.ta-touch-turret-btn:active,
.ta-touch-turret-btn.is-active {
  border-color: rgba(125, 211, 252, 0.95);
  background: linear-gradient(180deg, rgba(14, 116, 144, 0.92), rgba(8, 47, 73, 0.92));
  color: #f0f9ff;
}

/* 低高度横屏：再压一档尺寸，避免按键遮挡视野 */
@media (max-height: 440px) and (orientation: landscape) {
  .ta-touch-layer {
    --ta-stick: clamp(96px, 28vh, 118px);
    --ta-fire: clamp(72px, 22vh, 88px);
  }

  .ta-touch-aux-btn {
    width: 46px;
    height: 46px;
    border-radius: 12px;
    font-size: 11px;
  }

  .ta-touch-turret-btn {
    width: 46px;
    height: 46px;
    font-size: 17px;
  }
}

/* 极窄竖屏兜底：避免摇杆与炮塔键相碰 */
@media (max-width: 380px) and (orientation: portrait) {
  .ta-touch-turret-btn {
    width: 44px;
    height: 44px;
    font-size: 16px;
  }
}
`;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  parent?.appendChild(node);
  return node;
}

function injectStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = TOUCH_STYLE;
  document.head.appendChild(style);
}

export class TouchControls {
  private readonly root: HTMLDivElement;
  private readonly stick: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private readonly aux: HTMLDivElement;
  private readonly fire: HTMLButtonElement;
  private readonly charge: HTMLButtonElement;
  private readonly detector: HTMLButtonElement;
  private readonly vision: HTMLButtonElement;
  private readonly turretGroup: HTMLDivElement;
  private readonly turretLeft: HTMLButtonElement;
  private readonly turretRight: HTMLButtonElement;
  private readonly options: TouchControlsOptions;
  private sensitivity: TouchSensitivity = { move: 1, turn: 1, deadzone: 0.12 };
  private stickPointer: number | null = null;
  private firePointer: number | null = null;
  private chargePointer: number | null = null;
  private detectorPointer: number | null = null;
  private visionPointer: number | null = null;
  private turretLeftPointer: number | null = null;
  private turretRightPointer: number | null = null;

  constructor(parent: HTMLElement, options: TouchControlsOptions) {
    this.options = options;
    this.sensitivity = { ...this.sensitivity, ...options.sensitivity };
    document.body.classList.add('ta-touch-mode');
    injectStyle();

    this.root = el('div', 'ta-touch-layer');

    this.stick = el('div', 'ta-touch-stick', this.root);
    this.stick.setAttribute('aria-hidden', 'true');
    el('div', 'ta-touch-stick-ring', this.stick);
    this.knob = el('div', 'ta-touch-knob', this.stick);
    const stickLabel = el('span', 'ta-touch-stick-label', this.stick);
    stickLabel.textContent = '移动';

    this.aux = el('div', 'ta-touch-aux', this.root);
    this.charge = this.buildButton('ta-touch-aux-btn ta-touch-charge', '蓄力', '长按蓄力齐射');
    this.detector = this.buildButton('ta-touch-aux-btn ta-touch-detector', '探测', '按住探测器扫掠');
    this.detector.hidden = true;
    this.vision = this.buildButton('ta-touch-aux-btn ta-touch-vision', '视野', '切换探测视野');
    this.vision.hidden = true;

    this.fire = el('button', 'ta-touch-fire', this.root);
    this.fire.type = 'button';
    this.fire.textContent = '开火';
    this.fire.setAttribute('aria-label', '开火');

    this.turretGroup = el('div', 'ta-touch-turret', this.root);
    this.turretGroup.setAttribute('role', 'group');
    this.turretGroup.setAttribute('aria-label', '炮塔转向');
    const turretLabel = el('span', 'ta-touch-turret-label', this.turretGroup);
    turretLabel.textContent = '炮塔';
    this.turretLeft = el('button', 'ta-touch-turret-btn ta-touch-turret-left', this.turretGroup);
    this.turretLeft.type = 'button';
    this.turretLeft.textContent = '◀';
    this.turretLeft.setAttribute('aria-label', '炮塔左转');
    this.turretLeft.title = '炮塔左转';
    this.turretRight = el('button', 'ta-touch-turret-btn ta-touch-turret-right', this.turretGroup);
    this.turretRight.type = 'button';
    this.turretRight.textContent = '▶';
    this.turretRight.setAttribute('aria-label', '炮塔右转');
    this.turretRight.title = '炮塔右转';

    this.bindStick();
    this.bindHold(this.fire, 'fire');
    this.bindHold(this.charge, 'charge');
    this.bindHold(this.detector, 'detector');
    this.bindTurret();
    this.vision.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.visionPointer !== null) return;
      this.visionPointer = event.pointerId;
      this.vision.setPointerCapture(event.pointerId);
      this.options.onDetectorVision?.();
    });
    const releaseVision = (event: PointerEvent): void => {
      if (event.pointerId !== this.visionPointer) return;
      this.visionPointer = null;
    };
    this.vision.addEventListener('pointerup', releaseVision);
    this.vision.addEventListener('pointercancel', releaseVision);
    this.vision.addEventListener('lostpointercapture', releaseVision);
    this.vision.addEventListener('contextmenu', (event) => event.preventDefault());
    this.fire.addEventListener('contextmenu', (event) => event.preventDefault());

    parent.appendChild(this.root);
  }

  private buildButton(className: string, text: string, ariaLabel: string): HTMLButtonElement {
    const button = el('button', className, this.aux);
    button.type = 'button';
    button.textContent = text;
    button.setAttribute('aria-label', ariaLabel);
    return button;
  }

  /** 探测器可用状态：未安装 / 已被击毁时隐藏对应触屏按键 */
  setDetectorState(installed: boolean, visionActive: boolean): void {
    this.detector.hidden = !installed;
    this.vision.hidden = !installed;
    this.vision.classList.toggle('is-active', installed && visionActive);
    this.vision.setAttribute('aria-pressed', installed && visionActive ? 'true' : 'false');
    if (!installed && this.detectorPointer !== null) {
      this.detectorPointer = null;
      this.options.onDetector?.(false);
    }
  }

  /** 重置摇杆与按键状态（退出战斗 / 切换激活状态时调用） */
  reset(): void {
    this.stickPointer = null;
    this.firePointer = null;
    this.chargePointer = null;
    this.detectorPointer = null;
    this.visionPointer = null;
    this.turretLeftPointer = null;
    this.turretRightPointer = null;
    this.knob.style.transform = 'translate(0, 0)';
    this.fire.classList.remove('is-active');
    this.charge.classList.remove('is-active');
    this.detector.classList.remove('is-active');
    this.turretLeft.classList.remove('is-active');
    this.turretRight.classList.remove('is-active');
    this.options.onIntent(null);
    this.options.onFire(false);
    this.options.onCharge?.(false);
    this.options.onDetector?.(false);
    this.options.onTurretTurn?.(0);
  }

  destroy(): void {
    this.reset();
    this.root.remove();
    document.body.classList.remove('ta-touch-mode');
  }

  /** 更新摇杆灵敏度（菜单 / 战斗内设置即时生效） */
  setSensitivity(next: Partial<TouchSensitivity>): void {
    this.sensitivity = { ...this.sensitivity, ...next };
  }

  private bindStick(): void {
    const update = (event: PointerEvent): void => {
      const rect = this.stick.getBoundingClientRect();
      const knb = this.knob.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const dx = event.clientX - centerX;
      const dy = event.clientY - centerY;
      const length = Math.hypot(dx, dy);
      const max = Math.max(1, rect.width / 2 - knb.width / 2 + 4);
      const clamped = length > max ? max / length : 1;
      const x = dx * clamped;
      const y = dy * clamped;
      this.knob.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;

      const deadZone = rect.width * this.sensitivity.deadzone;
      if (length < deadZone) {
        this.options.onIntent(null);
        return;
      }
      const forward = Math.max(-1, Math.min(1, (-dy / max) * this.sensitivity.move));
      const turn = Math.max(-1, Math.min(1, (dx / max) * this.sensitivity.turn));
      this.options.onIntent({
        drive: forward,
        turn,
        leftTrack: Math.max(-1, Math.min(1, forward + turn)),
        rightTrack: Math.max(-1, Math.min(1, forward - turn)),
      });
    };

    this.stick.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.stickPointer !== null) return;
      this.stickPointer = event.pointerId;
      this.stick.setPointerCapture(event.pointerId);
      update(event);
    });
    this.stick.addEventListener('pointermove', (event) => {
      if (event.pointerId !== this.stickPointer) return;
      event.preventDefault();
      update(event);
    });
    const release = (event: PointerEvent): void => {
      if (event.pointerId !== this.stickPointer) return;
      this.stickPointer = null;
      this.knob.style.transform = 'translate(0, 0)';
      this.options.onIntent(null);
    };
    this.stick.addEventListener('pointerup', release);
    this.stick.addEventListener('pointercancel', release);
    this.stick.addEventListener('lostpointercapture', release);
  }

  private bindHold(button: HTMLButtonElement, kind: 'fire' | 'charge' | 'detector'): void {
    const held = (): boolean => {
      if (kind === 'fire') return this.firePointer !== null;
      if (kind === 'charge') return this.chargePointer !== null;
      return this.detectorPointer !== null;
    };
    const set = (pointerId: number | null): void => {
      if (kind === 'fire') this.firePointer = pointerId;
      else if (kind === 'charge') this.chargePointer = pointerId;
      else this.detectorPointer = pointerId;
      button.classList.toggle('is-active', pointerId !== null);
      if (kind === 'fire') this.options.onFire(pointerId !== null);
      else if (kind === 'charge') this.options.onCharge?.(pointerId !== null);
      else this.options.onDetector?.(pointerId !== null);
    };

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (held()) return;
      button.setPointerCapture(event.pointerId);
      set(event.pointerId);
    });
    const release = (event: PointerEvent): void => {
      const pointer = kind === 'fire' ? this.firePointer : kind === 'charge' ? this.chargePointer : this.detectorPointer;
      if (event.pointerId !== pointer) return;
      set(null);
    };
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  private bindTurret(): void {
    const update = (): void => {
      const left = this.turretLeftPointer !== null;
      const right = this.turretRightPointer !== null;
      this.turretLeft.classList.toggle('is-active', left);
      this.turretRight.classList.toggle('is-active', right);
      const direction = ((right ? 1 : 0) - (left ? 1 : 0)) as -1 | 0 | 1;
      this.options.onTurretTurn?.(direction);
    };
    const bind = (button: HTMLButtonElement, side: 'left' | 'right'): void => {
      let pointer: number | null = null;
      button.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (pointer !== null) return;
        pointer = event.pointerId;
        button.setPointerCapture(event.pointerId);
        if (side === 'left') this.turretLeftPointer = pointer;
        else this.turretRightPointer = pointer;
        update();
      });
      const release = (event: PointerEvent): void => {
        if (event.pointerId !== pointer) return;
        pointer = null;
        if (side === 'left') this.turretLeftPointer = null;
        else this.turretRightPointer = null;
        update();
      };
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
      button.addEventListener('contextmenu', (event) => event.preventDefault());
    };
    bind(this.turretLeft, 'left');
    bind(this.turretRight, 'right');
  }
}