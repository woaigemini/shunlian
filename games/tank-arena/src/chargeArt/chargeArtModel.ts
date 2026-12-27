/**
 * 炮台蓄力美术建模层（纯数据 / 纯函数，零 DOM、零外部依赖）
 *
 * 视觉语言与现有「精密沙盘」一致：
 * - 深蓝机械结构 + 陶瓷灰金属边 + 黄铜弹壳强调；
 * - 不额外引入激光 / 电磁等专属炮台美术，只表现常规炮弹的装药压力、炮口热流、
 *   金属蓄力环、黄铜弹丸与机械棘轮；
 * - 三种蓄力弹种各有自己的轮廓语义：
 *     pellet（机枪 / 轻炮）：小弹丸、多而密的绿/金色火星；
 *     salvo（标准炮）：中等弹丸、青蓝色齐射环；
 *     ap（重炮）：大质量穿甲弹、橙白色重击核心与更重的冲击环。
 *
 * 本文件只提供色板、参数与确定性粒子数据；Canvas 绘制在 ./chargeArtTexture。
 */

export type ChargeArtVisual = 'pellet' | 'salvo' | 'ap';

/** 炮台蓄力美术色板：与武器 / 底盘 / 基地共用深蓝机械 + 黄铜 + 高亮陶瓷语言 */
export const CHARGE_ART_PALETTE = {
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  brass: '#D8AE54',
  brassShade: '#9E7A32',
  white: '#FFFFFF',
  hot: '#FFF7C2',
  gold: '#FBBF24',
  smoke: '#94A3B8',
  danger: '#FB7185',
} as const;

export interface ChargeArtProfile {
  /** 弹种键 */
  readonly key: ChargeArtVisual;
  /** 中文短名（调试 / 预览用） */
  readonly label: string;
  /** 蓄力炮口核心光球半径（本地像素单位） */
  readonly coreRadius: number;
  /** 蓄力压力环基准半径（本地像素单位） */
  readonly ringRadius: number;
  /** 释放爆闪 / 冲击环最大半径（本地像素单位） */
  readonly burstRadius: number;
  /** 释放扇形火光半角（弧度） */
  readonly flashArc: number;
  /** 炮口汇聚黄铜粒子数 */
  readonly moteCount: number;
  /** 释放火花条数 */
  readonly sparkCount: number;
  /** 飞行弹体光环半径（本地像素单位） */
  readonly shellAuraRadius: number;
  /** 满蓄脉冲幅度倍率 */
  readonly pulseScale: number;
}

export const CHARGE_ART_PROFILES: Readonly<Record<ChargeArtVisual, ChargeArtProfile>> = Object.freeze({
  pellet: Object.freeze({
    key: 'pellet',
    label: '散布弹幕',
    coreRadius: 5.4,
    ringRadius: 16,
    burstRadius: 34,
    flashArc: 0.56,
    moteCount: 9,
    sparkCount: 20,
    shellAuraRadius: 12,
    pulseScale: 0.82,
  }),
  salvo: Object.freeze({
    key: 'salvo',
    label: '标准齐射',
    coreRadius: 6.4,
    ringRadius: 18.5,
    burstRadius: 40,
    flashArc: 0.42,
    moteCount: 7,
    sparkCount: 15,
    shellAuraRadius: 14,
    pulseScale: 1,
  }),
  ap: Object.freeze({
    key: 'ap',
    label: '穿甲重击',
    coreRadius: 8.2,
    ringRadius: 21.5,
    burstRadius: 48,
    flashArc: 0.3,
    moteCount: 6,
    sparkCount: 11,
    shellAuraRadius: 18,
    pulseScale: 1.18,
  }),
});

export const CHARGE_ART_MODEL = {
  /** HUD 蓄力环外半径（屏幕像素） */
  wheelRadius: 21,
  /** HUD 蓄力环刻度数 */
  wheelTickCount: 12,
  /** 炮口压力环层数 */
  auraRingCount: 3,
  /** 单次释放特效基准寿命（秒） */
  releaseLife: 0.34,
  /** 单次释放最多绘制的火花数（性能上限） */
  maxSparks: 24,
} as const;

/** 取某弹种的视觉参数；未知回退标准齐射 */
export function chargeArtProfile(visual: ChargeArtVisual): ChargeArtProfile {
  return CHARGE_ART_PROFILES[visual] ?? CHARGE_ART_PROFILES.salvo;
}

/** 0–1 呼吸脉冲（带相位，保证不同炮塔不同步） */
export function chargeArtPulse(time: number, seed = 0): number {
  return 0.5 + 0.5 * Math.sin(time * 7.4 + seed * 2.3);
}

/** 确定性 [0,1) 哈希，替代随机源，保证同输入逐帧可复现 */
export function chargeArtHash(seed: number, index: number): number {
  const value = Math.sin(seed * 127.1 + index * 311.7 + 19.19) * 43758.5453;
  return value - Math.floor(value);
}

export interface ChargeArtMote {
  /** 绕炮口的方位角（弧度） */
  readonly angle: number;
  /** 到炮口中心的距离（本地像素单位） */
  readonly radius: number;
  /** 粒子半径 */
  readonly size: number;
  /** 不透明度 0–1 */
  readonly alpha: number;
  /** 用于在黄铜 / 弹种色之间交替 */
  readonly brass: boolean;
}

/** 炮口蓄力时向中心汇聚的黄铜粒子（progress 越大越靠近炮口核心） */
export function chargeArtMotes(
  visual: ChargeArtVisual,
  progress: number,
  time: number,
  seed: number,
): ChargeArtMote[] {
  const profile = chargeArtProfile(visual);
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  const out: ChargeArtMote[] = [];
  for (let i = 0; i < profile.moteCount; i += 1) {
    const h = chargeArtHash(seed + i * 7.3, i);
    const angle = seed * 1.7 + (i * Math.PI * 2) / profile.moteCount + time * (0.55 + h * 0.5);
    const radius = Math.max(2.4, profile.ringRadius * (1.02 - p * 0.82) + Math.sin(time * 2.7 + i) * 1.6);
    out.push({
      angle,
      radius,
      size: 0.95 + h * 1.15,
      alpha: (0.28 + p * 0.62) * (0.72 + h * 0.28),
      brass: i % 3 !== 0,
    });
  }
  return out;
}

export type ChargeArtSparkTone = 'hot' | 'accent' | 'brass';

export interface ChargeArtSpark {
  /** 相对炮口轴线的偏角（弧度） */
  readonly angle: number;
  /** 最大飞行距离（本地像素单位） */
  readonly distance: number;
  /** 线宽 */
  readonly width: number;
  /** 寿命倍率 0–1 */
  readonly life: number;
  readonly tone: ChargeArtSparkTone;
}

/** 释放瞬间的扇形火花：不同弹种数量、距离与重量感不同，全部确定性可复现 */
export function chargeArtSparks(visual: ChargeArtVisual, shots: number, seed: number): ChargeArtSpark[] {
  const profile = chargeArtProfile(visual);
  const count = Math.min(
    CHARGE_ART_MODEL.maxSparks,
    Math.max(6, Math.round(profile.sparkCount + Math.min(8, Math.max(0, shots - 4) * 0.25))),
  );
  const out: ChargeArtSpark[] = [];
  for (let i = 0; i < count; i += 1) {
    const h = chargeArtHash(seed + i * 13.7, i * 3.1);
    const spread = profile.flashArc * (0.9 + h * 0.2);
    const t = count <= 1 ? 0.5 : i / (count - 1);
    const angle = -spread + t * spread * 2 + (h - 0.5) * spread * 0.28;
    out.push({
      angle,
      distance: profile.burstRadius * (0.52 + h * 0.58),
      width: (visual === 'ap' ? 2.4 : visual === 'salvo' ? 1.5 : 1.1) * (0.7 + h * 0.6),
      life: 0.5 + h * 0.45,
      tone: i % 5 === 0 ? 'hot' : i % 2 === 0 ? 'brass' : 'accent',
    });
  }
  return out;
}

/** HUD 中心弹丸数的短格式（避免超过三位数把环撑破） */
export function chargeArtShotsLabel(shots: number): string {
  const n = Math.max(0, Math.round(Number.isFinite(shots) ? shots : 0));
  return n >= 100 ? '99+' : String(n);
}

/** HUD 冷却棘轮角度：随恢复进度从 -120° 转到 +120° */
export function chargeArtCooldownNeedle(progress: number): number {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
  return (-120 + 240 * p) * (Math.PI / 180);
}