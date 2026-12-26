/**
 * 探测器特异性（DetectorSpecifics）定义
 *
 * 【模块定位】
 * 与炮台特异性（./spec.ts 的 TurretSpecifics）同构：把“底盘 / 桥接层需要知道的探测器属性”
 * 全部收口在本文件，由桥接层（src/bridge/chassisDetectorBridge.ts）负责与底盘耦合。
 * - 探测器固定在炮台转盘上（不与某一座炮塔绑定、不占炮塔位），因此它的特异性直接压到转盘与整车上：
 *   · mass：探测器自身总质量（吨，含天线 / 扫描头 / 支架）——与炮塔同口径压到整车总重；
 *   · inertiaFactor：转盘等效惯量系数 I_fac —— J_det = kJt · I_fac · M_det（kJt = 0.8 与 traverse.ts 一致）；
 *   · powerDraw：核心功耗（PU）—— 从分给转盘的全部炮塔输入功率中扣除，按各炮塔功率占比等比例缩减；
 *   · mountType：探测器在转盘上的挂载座圈类型（默认 'universal'），与底盘挂载座的匹配规则同炮塔座圈
 *     （底盘座 === 探测器座，或任一方为 'universal' 即可兼容）；
 *   · maxHp / defense / hitRadius：独立耐久度（HP）、抗穿防御（DEF）与受弹半径（格）——探测器可被敌方炮弹打掉，
 *     受弹圆以转盘中心为圆心，被打掉后停止探测并从转盘上脱落（质量 / 惯量 / 核心功耗一并卸除）；
 *   · keyBinding / maxActiveTime / cooldown：按键系统的特异性——探测按键（默认 'KeyF'，按下去才探测、按住持续）、
 *     单次最长持续探测时间（红外 2.0s / 雷达 2.5s）与停止后的冷却（红外 3.0s / 雷达 4.5s）；
 *   · range / contactHold 与红外（halfAngleDeg / sweepSpeed）、雷达（pulseInterval / waveSpeed /
 *     rangeStep / azimuthStepDeg）各自的探测参数。
 *
 * 【与炮台特异性的对应关系】
 * - TurretSpecifics（./spec.ts）        → DetectorSpecifics（本文件）
 * - resolveTurretSpec                   → resolveDetectorSpec（按 kind 取默认规格补齐并清洗非法值，幂等）
 * - TURRET_PRESETS                      → DETECTOR_PRESETS（'infrared-standard' / 'radar-standard'）
 * - connectChassisTurrets（bridge）      → connectChassisDetector（bridge，见 chassisDetectorBridge.ts）
 * - UnitSlotAssembly / UnitBlueprint.slots → UnitBlueprint.detector（src/unit/assembly.ts）
 *
 * 【默认值来源】
 * 未给出的字段按 kind 回退到 ./detector.ts 的基准规格：
 * - 红外 INFRARED_DETECTOR_SPEC：0.08t / I_fac 1.0 / 0.010 PU / HP 60 / DEF 40 / 受弹半径 0.28 格 /
 *   ±30° / 80 格 / 光速往复 / 记忆 0.5s / 无 IFF / 'KeyF' 按住 2.0s / 冷却 3.0s；
 * - 雷达 RADAR_DETECTOR_SPEC：0.20t / I_fac 1.05 / 0.025 PU / HP 100 / DEF 40 / 受弹半径 0.36 格 /
 *   360° / 60 格 / 1.0s 脉冲 / 记忆 2.0s / 有 IFF / 'KeyF' 按住 2.5s / 冷却 4.5s。
 * 负质量 / 负功耗 / 负射程 / 负耐久 / 负防御 / 负冷却等非法值按 0 截断；半角限制在 [0°, 180°]；
 * 受弹半径限制在 [0, 0.85] 格（不得超过坦克车体命中判定半径）；脉冲间隔与量化步长下限 0.01；
 * 最长持续探测时间下限 0.05s；空按键绑定回退默认 'KeyF'。
 *
 * 【模块边界】
 * - 属于炮台模块（src/turret/），禁止 import '../chassis/*' 或 '../bridge/*'；
 * - 纯数据 + 纯函数，无 DOM / Canvas / Audio，可在 Node 直接测试；
 * - 探测逻辑本身见 ./detector.ts；本文件只表达“特异性 → 补齐默认值后的标准规格”。
 */

import {
  DETECTOR_DEFAULT_KEY_BINDING,
  DETECTOR_HIT_RADIUS_LIMIT,
  DETECTOR_LIGHT_SPEED,
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
  type DetectorKind,
  type DetectorSpec,
  type InfraredDetectorSpec,
  type RadarDetectorSpec,
} from './detector';

/** 通用挂载座圈标识（与底盘 / 炮台约定的共同字面量值，无需跨目录 import） */
export const DETECTOR_UNIVERSAL_MOUNT = 'universal';

/** 判断任意值是否为合法探测器种类（供蓝图解析 / 外部输入校验使用） */
export function isDetectorKind(value: unknown): value is DetectorKind {
  return value === 'infrared' || value === 'radar';
}

/** 两种探测器共享的特异性输入字段（除 id、kind 外均可缺省，由 resolveDetectorSpec 补默认值） */
interface DetectorSpecificsCommon {
  /** 探测器特异性标识（型号或配置 ID） */
  readonly id: string;
  /** 显示名称（可选，缺省用该种类基准名称） */
  readonly name?: string;
  /** 探测器自身总质量，吨（含扫描头 / 天线 / 支架） */
  readonly mass?: number;
  /** 转盘等效惯量系数 I_fac，默认取该种类基准值（红外 1.0 / 雷达 1.05） */
  readonly inertiaFactor?: number;
  /** 核心功耗（PU），默认取该种类基准值（红外 0.010 / 雷达 0.025） */
  readonly powerDraw?: number;
  /** 转盘挂载座圈类型，默认 'universal'（专用座圈如 'heavy-ring' 需底盘同类型或通用适配） */
  readonly mountType?: string;
  /** 独立耐久度上限（HP），默认取该种类基准值（红外 60 / 雷达 100）；归零即被打掉 */
  readonly maxHp?: number;
  /** 抗穿防御值 DEF，默认取该种类基准值（40） */
  readonly defense?: number;
  /** 受弹判定半径（格），默认取该种类基准值（红外 0.28 / 雷达 0.36），限制在 [0, 0.85] */
  readonly hitRadius?: number;
  /** 探测距离（格），默认取该种类基准值（红外 80 / 雷达 60） */
  readonly range?: number;
  /** 接触记忆时间（秒），默认取该种类基准值（红外 0.5 / 雷达 2.0） */
  readonly contactHold?: number;
  /** 探测按键绑定（KeyboardEvent.code 风格），默认 'KeyF'；按下去才探测、按住持续 */
  readonly keyBinding?: string;
  /** 单次按下最长持续探测时间（秒），默认取该种类基准值（红外 2.0 / 雷达 2.5），下限 0.05 */
  readonly maxActiveTime?: number;
  /** 停止探测后的冷却时间（秒），默认取该种类基准值（红外 3.0 / 雷达 4.5） */
  readonly cooldown?: number;
}

/** 红外探测器特异性输入：转盘朝向 ±halfAngleDeg 扇区、光速往复扫掠 */
export interface InfraredDetectorSpecifics extends DetectorSpecificsCommon {
  readonly kind: 'infrared';
  /** 扫描扇区半角（度），默认 30（视场 60°） */
  readonly halfAngleDeg?: number;
  /** 光束往复扫掠速度（格/秒），默认光速 c */
  readonly sweepSpeed?: number;
}

/** 雷达探测器特异性输入：360° 圆波脉冲辐射、极坐标量化圆点 */
export interface RadarDetectorSpecifics extends DetectorSpecificsCommon {
  readonly kind: 'radar';
  /** 圆波脉冲间隔（秒），默认 1.0 */
  readonly pulseInterval?: number;
  /** 圆波辐射速度（格/秒），默认光速 c */
  readonly waveSpeed?: number;
  /** 距离量化步长（格），默认 4 */
  readonly rangeStep?: number;
  /** 方位量化步长（度），默认 5 */
  readonly azimuthStepDeg?: number;
}

/** 探测器特异性输入（按 kind 区分的可辨识联合；缺省字段由 resolveDetectorSpec 补齐） */
export type DetectorSpecifics = InfraredDetectorSpecifics | RadarDetectorSpecifics;

/**
 * 补齐默认值后的标准探测器特异性：
 * 与 ./detector.ts 的 DetectorSpec 完全一致（全部字段必有确定值），
 * 可直接用于 stepDetector、evaluatePlatformWithDetector 与桥接层 connectChassisDetector。
 */
export type ResolvedDetectorSpecifics = DetectorSpec;

function nonNeg(value: number): number {
  return Math.max(0, value);
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nonEmptyOr(value: string | undefined, fallback: string): string {
  return value !== undefined && value.length > 0 ? value : fallback;
}

/** 取某探测器种类的基准规格（默认值来源） */
export function defaultDetectorSpecOf(kind: DetectorKind): DetectorSpec {
  return kind === 'infrared' ? INFRARED_DETECTOR_SPEC : RADAR_DETECTOR_SPEC;
}

/**
 * 将探测器特异性输入规范化为完整字段（幂等：重复调用结果不变）。
 * - 缺省字段按 kind 回退到基准规格；
 * - 质量 / 惯量系数 / 功耗 / 耐久 / 防御 / 射程 / 记忆时间 / 速度按非负截断；
 * - 受弹半径限制在 [0, 0.85] 格；红外半角限制在 [0°, 180°]；雷达脉冲间隔与量化步长下限 0.01、方位步长限制在 [0.01°, 180°]；
 * - 敌我识别能力由种类固有决定（红外 hasIff=false、雷达 hasIff=true），不可通过输入篡改。
 */
export function resolveDetectorSpec(specifics: DetectorSpecifics): ResolvedDetectorSpecifics {
  const mountType = nonEmptyOr(specifics.mountType, DETECTOR_UNIVERSAL_MOUNT);
  const keyBinding = nonEmptyOr(specifics.keyBinding, DETECTOR_DEFAULT_KEY_BINDING);

  if (specifics.kind === 'infrared') {
    const d: InfraredDetectorSpec = INFRARED_DETECTOR_SPEC;
    return {
      id: specifics.id,
      kind: 'infrared',
      name: nonEmptyOr(specifics.name, d.name),
      mass: nonNeg(finiteOr(specifics.mass, d.mass)),
      inertiaFactor: nonNeg(finiteOr(specifics.inertiaFactor, d.inertiaFactor)),
      powerDraw: nonNeg(finiteOr(specifics.powerDraw, d.powerDraw)),
      mountType,
      maxHp: nonNeg(finiteOr(specifics.maxHp, d.maxHp)),
      defense: nonNeg(finiteOr(specifics.defense, d.defense)),
      hitRadius: clamp(finiteOr(specifics.hitRadius, d.hitRadius), 0, DETECTOR_HIT_RADIUS_LIMIT),
      range: nonNeg(finiteOr(specifics.range, d.range)),
      halfAngleDeg: clamp(finiteOr(specifics.halfAngleDeg, d.halfAngleDeg), 0, 180),
      sweepSpeed: nonNeg(finiteOr(specifics.sweepSpeed, d.sweepSpeed)),
      contactHold: nonNeg(finiteOr(specifics.contactHold, d.contactHold)),
      hasIff: false,
      keyBinding,
      maxActiveTime: Math.max(0.05, finiteOr(specifics.maxActiveTime, d.maxActiveTime)),
      cooldown: nonNeg(finiteOr(specifics.cooldown, d.cooldown)),
    };
  }

  const d: RadarDetectorSpec = RADAR_DETECTOR_SPEC;
  return {
    id: specifics.id,
    kind: 'radar',
    name: nonEmptyOr(specifics.name, d.name),
    mass: nonNeg(finiteOr(specifics.mass, d.mass)),
    inertiaFactor: nonNeg(finiteOr(specifics.inertiaFactor, d.inertiaFactor)),
    powerDraw: nonNeg(finiteOr(specifics.powerDraw, d.powerDraw)),
    mountType,
    maxHp: nonNeg(finiteOr(specifics.maxHp, d.maxHp)),
    defense: nonNeg(finiteOr(specifics.defense, d.defense)),
    hitRadius: clamp(finiteOr(specifics.hitRadius, d.hitRadius), 0, DETECTOR_HIT_RADIUS_LIMIT),
    range: nonNeg(finiteOr(specifics.range, d.range)),
    pulseInterval: Math.max(0.01, finiteOr(specifics.pulseInterval, d.pulseInterval)),
    waveSpeed: nonNeg(finiteOr(specifics.waveSpeed, d.waveSpeed)),
    rangeStep: Math.max(0.01, finiteOr(specifics.rangeStep, d.rangeStep)),
    azimuthStepDeg: clamp(finiteOr(specifics.azimuthStepDeg, d.azimuthStepDeg), 0.01, 180),
    contactHold: nonNeg(finiteOr(specifics.contactHold, d.contactHold)),
    hasIff: true,
    keyBinding,
    maxActiveTime: Math.max(0.05, finiteOr(specifics.maxActiveTime, d.maxActiveTime)),
    cooldown: nonNeg(finiteOr(specifics.cooldown, d.cooldown)),
  };
}

/**
 * 探测器特异性预设（与 TURRET_PRESETS 对应，供机库 / 调试台 / 后续界面直接选用）。
 * 两个预设的数值即设计标定基准：红外轻而精准、雷达全向且带敌我识别但更重更耗电。
 */
export const DETECTOR_PRESETS: Readonly<Record<string, DetectorSpecifics>> = Object.freeze({
  'infrared-standard': Object.freeze({
    id: 'infrared-standard',
    kind: 'infrared' as const,
    name: '标准红外探测器',
    mass: 0.08,
    inertiaFactor: 1.0,
    powerDraw: 0.01,
    mountType: DETECTOR_UNIVERSAL_MOUNT,
    maxHp: 60,
    defense: 40,
    hitRadius: 0.28,
    range: 80,
    halfAngleDeg: 30,
    sweepSpeed: DETECTOR_LIGHT_SPEED,
    contactHold: 0.5,
    keyBinding: DETECTOR_DEFAULT_KEY_BINDING,
    maxActiveTime: 2.0,
    cooldown: 3.0,
  }),
  'radar-standard': Object.freeze({
    id: 'radar-standard',
    kind: 'radar' as const,
    name: '标准雷达探测器',
    mass: 0.2,
    inertiaFactor: 1.05,
    powerDraw: 0.025,
    mountType: DETECTOR_UNIVERSAL_MOUNT,
    maxHp: 100,
    defense: 40,
    hitRadius: 0.36,
    range: 60,
    pulseInterval: 1.0,
    waveSpeed: DETECTOR_LIGHT_SPEED,
    rangeStep: 4,
    azimuthStepDeg: 5,
    contactHold: 2.0,
    keyBinding: DETECTOR_DEFAULT_KEY_BINDING,
    maxActiveTime: 2.5,
    cooldown: 4.5,
  }),
});
