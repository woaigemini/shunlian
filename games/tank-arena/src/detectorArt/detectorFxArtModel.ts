/**
 * 探测器扫描 / 接触 / 击毁 / HUD 美术建模层（纯数据 / 纯函数，零 DOM、零随机源）
 *
 * 【模块定位】
 * - 对应 src/turret/detector.ts 的两种探测器（红外 / 雷达）与 Discover 阶段的视觉表现；
 * - 器件本体贴图见 ./detectorArtModel.ts / ./detectorArtTexture.ts；
 *   本文件只描述“探测器工作时看到什么”：扫描幕、扫掠光束、脉冲圆波、接触标记、
 *   击毁爆闪与屏幕 HUD 状态环的参数与确定性粒子；
 * - Canvas 绘制在 ./detectorArtTexture 的扩展函数中，本层不引用 DOM / Canvas / 音频。
 *
 * 【视觉语言（延续精密沙盘）】
 * - 深蓝机械结构 + 陶瓷灰 + 深接缝，只有扫描能量与接触标记使用识别色；
 * - 红外 = 热成像琥珀橙（#FF7A2F / #FDBA74 / #FFF1E0）：方向性扇扫、精确点名；
 * - 雷达 = 电波青（#22D3EE / #67E8F9 / #ECFEFF）：全向圆波、量化圆点、IFF 分色；
 * - 接触按语义分色：敌方玫红 / 友方天蓝 / 中立星金色 / 未知琥珀；星用四角星标记、
 *   基地用六边形标记、车辆用锁定括号（红外）或圆点（雷达）；
 * - 所有粒子 / 碎片均为确定性哈希（同 seed 同结果），P2P 锁步与截图测试可复现。
 *
 * 【平衡/信息口径】
 * - 美术只表达探测器已有的数据：红外画真实距离与目标朝向；
 *   雷达画量化圆点与误差圈；
 * - 星接触用金色四角星而不是敌我色，避免把中立资源误读为敌情；
 * - 击毁爆闪按探测器种类分色，但不影响任何战斗数值。
 */

import { DETECTOR_ART_PALETTE } from './detectorArtModel';
import {
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
  type ContactIff,
  type DetectorKind,
  type DetectorPhase,
  type DetectorTargetClass,
} from '../turret/detector';

/** 探测器特效色板：在器件色板基础上增加接触 / 背景 / 烟尘色 */
export const DETECTOR_FX_PALETTE = {
  structure: DETECTOR_ART_PALETTE.structure,
  mechanical: DETECTOR_ART_PALETTE.mechanical,
  mechanicalHi: DETECTOR_ART_PALETTE.mechanicalHi,
  ceramic: DETECTOR_ART_PALETTE.ceramic,
  ceramicShade: DETECTOR_ART_PALETTE.ceramicShade,
  highlight: DETECTOR_ART_PALETTE.highlight,
  seam: DETECTOR_ART_PALETTE.seam,
  irAccent: DETECTOR_ART_PALETTE.irLens,
  irGlow: DETECTOR_ART_PALETTE.irGlow,
  irCore: DETECTOR_ART_PALETTE.irCore,
  irDeep: DETECTOR_ART_PALETTE.irDeep,
  radarAccent: DETECTOR_ART_PALETTE.radarDish,
  radarGlow: DETECTOR_ART_PALETTE.radarGlow,
  radarCore: DETECTOR_ART_PALETTE.radarCore,
  radarDeep: DETECTOR_ART_PALETTE.radarDeep,
  contactEnemy: '#FB7185',
  contactFriendly: '#38BDF8',
  contactNeutral: '#FACC15',
  contactUnknown: '#FBBF24',
  contactBase: '#FB923C',
  smoke: '#64748B',
  backdrop: '#050B16',
} as const;

/** 探测器特效档案：两种探测器的识别色与绘制基准 */
export interface DetectorFxProfile {
  readonly kind: DetectorKind;
  readonly label: string;
  /** 主识别色 */
  readonly accent: string;
  /** 发光 / 高亮色 */
  readonly glow: string;
  /** 高热 / 高亮核心色 */
  readonly core: string;
  /** 暗部色 */
  readonly deep: string;
  /** 主色的 R,G,B 字符串（供 rgba 拼装） */
  readonly accentRgb: string;
  /** 扫描幕基准透明度（0–1） */
  readonly screenAlpha: number;
  /** 扫掠光束外辉光宽度（屏幕 px） */
  readonly beamGlowWidth: number;
  /** 扫掠光束亮芯宽度（屏幕 px） */
  readonly beamCoreWidth: number;
  /** 接触标记基准半径（屏幕 px） */
  readonly contactRadius: number;
}

export const DETECTOR_FX_PROFILES: Readonly<Record<DetectorKind, DetectorFxProfile>> = Object.freeze({
  infrared: Object.freeze({
    kind: 'infrared',
    label: '红外扫描',
    accent: DETECTOR_FX_PALETTE.irAccent,
    glow: DETECTOR_FX_PALETTE.irGlow,
    core: DETECTOR_FX_PALETTE.irCore,
    deep: DETECTOR_FX_PALETTE.irDeep,
    accentRgb: '255, 122, 47',
    screenAlpha: 0.28,
    beamGlowWidth: 22,
    beamCoreWidth: 2.2,
    contactRadius: 13,
  }),
  radar: Object.freeze({
    kind: 'radar',
    label: '雷达扫描',
    accent: DETECTOR_FX_PALETTE.radarAccent,
    glow: DETECTOR_FX_PALETTE.radarGlow,
    core: DETECTOR_FX_PALETTE.radarCore,
    deep: DETECTOR_FX_PALETTE.radarDeep,
    accentRgb: '34, 211, 238',
    screenAlpha: 0.22,
    beamGlowWidth: 0,
    beamCoreWidth: 0,
    contactRadius: 10,
  }),
});

/** 全局美术参数（尺寸 / 数量 / 寿命） */
export const DETECTOR_FX_MODEL = {
  /** 红外扇区边缘刻度步长（度） */
  infraredEdgeTickStepDeg: 5,
  /** 扇区距离刻度弧数量（25% / 50% / 75% / 100%） */
  infraredRangeArcCount: 4,
  /** 扫掠光束上的流动节点数 */
  infraredBeamMoteCount: 5,
  /** 扫掠拖尾角宽（弧度） */
  infraredBeamTrailArc: 0.2,
  /** 雷达距离环步长（格）：与 RADAR_DETECTOR_SPEC.rangeStep 一致 */
  radarRangeRingStepCells: RADAR_DETECTOR_SPEC.rangeStep,
  /** 雷达方位辐条步长（度）：比 5° 量化值更疏，避免视觉过密 */
  radarSpokeStepDeg: 15,
  /** 雷达 PPI 扫描线角速度（rad/s） */
  radarSweepLineSpeed: 0.62,
  /** 雷达圆波外辉光宽度（px） */
  radarWaveGlowWidth: 16,
  /** 雷达圆波亮环宽度（px） */
  radarWaveCoreWidth: 2.4,
  /** 接触标记脉冲周期（秒） */
  contactPulsePeriod: 1.1,
  /** 击毁爆闪寿命（秒） */
  destroyLife: 0.72,
  /** 击毁碎片数量 */
  destroyDebrisCount: 14,
  /** 击毁火花数量 */
  destroySparkCount: 22,
  /** HUD 状态环外半径（屏幕 px） */
  wheelRadius: 25,
  /** HUD 状态环刻度数 */
  wheelTickCount: 20,
  /** 红外规格在特效层的引用值（标定校验用） */
  infraredRangeCells: INFRARED_DETECTOR_SPEC.range,
  radarRangeCells: RADAR_DETECTOR_SPEC.range,
} as const;

/** 取某探测器种类特效档案 */
export function detectorFxProfile(kind: DetectorKind): DetectorFxProfile {
  return DETECTOR_FX_PROFILES[kind] ?? DETECTOR_FX_PROFILES.infrared;
}

/** 0–1 呼吸脉冲（确定性） */
export function detectorFxPulse(time: number, seed = 0): number {
  return 0.5 + 0.5 * Math.sin(time * 6.4 + seed * 2.17);
}

/** 探测阶段对应的扫描幕亮度：ready 淡显 / active 全亮 / cooldown 低亮 */
export function detectorPhaseGlow(phase: DetectorPhase): number {
  if (phase === 'active') return 1;
  if (phase === 'cooldown') return 0.26;
  return 0.42;
}

/** 接触语义样式：颜色 + 形状 + 尺寸倍率（目标类别优先于 IFF） */
export interface DetectorContactStyle {
  readonly color: string;
  readonly shape: 'bracket' | 'dot' | 'star' | 'hex';
  readonly sizeScale: number;
  /** 是否为中立资源（星）：UI 可加“·星”标签 */
  readonly neutralResource: boolean;
}

export function detectorContactStyle(
  targetClass: DetectorTargetClass,
  iff: ContactIff,
  kind: DetectorKind,
): DetectorContactStyle {
  if (targetClass === 'star') {
    return {
      color: DETECTOR_FX_PALETTE.contactNeutral,
      shape: 'star',
      sizeScale: 1.15,
      neutralResource: true,
    };
  }
  if (targetClass === 'base') {
    return {
      color: DETECTOR_FX_PALETTE.contactBase,
      shape: 'hex',
      sizeScale: 1.2,
      neutralResource: false,
    };
  }
  const shape = kind === 'infrared' ? 'bracket' : 'dot';
  if (iff === 'enemy') {
    return { color: DETECTOR_FX_PALETTE.contactEnemy, shape, sizeScale: 1, neutralResource: false };
  }
  if (iff === 'friendly') {
    return { color: DETECTOR_FX_PALETTE.contactFriendly, shape, sizeScale: 1, neutralResource: false };
  }
  if (iff === 'neutral') {
    return { color: DETECTOR_FX_PALETTE.contactNeutral, shape: 'dot', sizeScale: 1, neutralResource: true };
  }
  return { color: DETECTOR_FX_PALETTE.contactUnknown, shape, sizeScale: 1, neutralResource: false };
}

/** 确定性哈希：返回 [0,1) */
function fxHash(seed: number, index: number): number {
  let h = Math.imul((Math.floor(seed) ^ 0x9e3779b9) >>> 0, 0x85ebca6b) >>> 0;
  h ^= Math.imul(index + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 击毁碎片（确定性）：角度 / 距离 / 尺寸 / 旋转 */
export interface DetectorFxDebris {
  readonly angle: number;
  readonly distance: number;
  readonly size: number;
  readonly spin: number;
  readonly alpha: number;
}

export function detectorFxDebris(
  kind: DetectorKind,
  seed: number,
  count = DETECTOR_FX_MODEL.destroyDebrisCount,
): DetectorFxDebris[] {
  const n = Math.max(0, Math.round(count));
  const out: DetectorFxDebris[] = [];
  for (let i = 0; i < n; i += 1) {
    const a = (i / Math.max(1, n)) * Math.PI * 2 + fxHash(seed + (kind === 'infrared' ? 3 : 11), i) * 0.55;
    out.push({
      angle: a,
      distance: 16 + fxHash(seed + 7, i) * 44,
      size: 1.6 + fxHash(seed + 13, i) * 3.4,
      spin: (fxHash(seed + 19, i) * 2 - 1) * 5.2,
      alpha: 0.55 + fxHash(seed + 23, i) * 0.45,
    });
  }
  return out;
}

/** 击毁火花（确定性）：角度 / 长度 / 宽度 */
export interface DetectorFxSpark {
  readonly angle: number;
  readonly length: number;
  readonly width: number;
  readonly alpha: number;
}

export function detectorFxSparks(
  kind: DetectorKind,
  seed: number,
  count = DETECTOR_FX_MODEL.destroySparkCount,
): DetectorFxSpark[] {
  const n = Math.max(0, Math.round(count));
  const out: DetectorFxSpark[] = [];
  for (let i = 0; i < n; i += 1) {
    out.push({
      angle: fxHash(seed + (kind === 'infrared' ? 31 : 37), i) * Math.PI * 2,
      length: 8 + fxHash(seed + 41, i) * 34,
      width: 0.8 + fxHash(seed + 43, i) * 1.7,
      alpha: 0.45 + fxHash(seed + 47, i) * 0.5,
    });
  }
  return out;
}

/** HUD 状态环进度：active 用探测剩余时间，cooldown 用冷却进度，ready 为 1（满环待机） */
export interface DetectorWheelArc {
  readonly progress: number;
  readonly mode: 'ready' | 'active' | 'cooldown' | 'destroyed';
}

export function detectorWheelArc(
  phase: DetectorPhase,
  activeLeft: number,
  maxActiveTime: number,
  cooldownLeft: number,
  cooldown: number,
  destroyed = false,
): DetectorWheelArc {
  if (destroyed) return { progress: 0, mode: 'destroyed' };
  if (phase === 'active') {
    const max = Math.max(1e-6, maxActiveTime);
    return { progress: Math.min(1, Math.max(0, activeLeft / max)), mode: 'active' };
  }
  if (phase === 'cooldown') {
    const max = Math.max(1e-6, cooldown);
    return { progress: Math.min(1, Math.max(0, 1 - cooldownLeft / max)), mode: 'cooldown' };
  }
  return { progress: 1, mode: 'ready' };
}
/* ───────── 探测视野（战术屏） ───────── */

/**
 * 探测视野战术屏参数：
 * - 只在玩家主动打开探测视野时显示，不在普通战斗视角围绕坦克绘制扫描；
 * - 面板以玩家探测器为圆心，把红外 80 格 / 雷达 60 格压缩到屏幕中央的圆形战术屏；
 * - 外框 24 齿、每 15° 方位刻度，内部保留距离环与扫描幕。
 */
export const DETECTOR_SCOPE_MODEL = {
  /** 扫描内容占面板半径比例（留出边框） */
  contentScale: 0.9,
  /** 外框齿数 */
  bezelTickCount: 24,
  /** 方位刻度步长（度） */
  bearingStepDeg: 15,
  /** 面板外全屏暗化透明底 */
  dimAlpha: 0.46,
  /** 面板最小 / 最大半径（屏幕 px） */
  minRadius: 118,
  maxRadius: 360,
  /** 半径相对屏幕短边的比例（为顶部标题 / 底部状态文字留空间） */
  radiusViewMin: 0.37,
  /** 半径相对屏幕宽边的比例 */
  radiusViewWidth: 0.3,
} as const;

/** 探测视野状态文字：探测中剩余时间 / 冷却剩余 / 待机 + 接触数 */
export function detectorScopeStatusText(
  phase: DetectorPhase,
  activeLeft: number,
  cooldownLeft: number,
  contacts: number,
): string {
  const n = Math.max(0, Math.round(contacts));
  if (phase === 'active') return `探测中 ${Math.max(0, activeLeft).toFixed(1)}s · 接触 ${n}`;
  if (phase === 'cooldown') return `冷却 ${Math.max(0, cooldownLeft).toFixed(1)}s · 接触 ${n}`;
  return `待机 · 接触 ${n}`;
}