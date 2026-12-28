/**
 * 游戏数值与机制统一入口（供测试 / 调试 agent）
 *
 * 【定位】
 * - 本文件只做「聚合导出 + 元数据注册」，不实现任何玩法逻辑、不改变游戏行为；
 * - 星阶系统、炮台蓄力、副武器协同、反向换挡、战斗车库选择锁定、人机作战程序与神经网络 AI 七套机制的常量与纯函数，
 *   都可以从这里一处获取，避免测试代码跨 `src/game`、`src/garage`、`src/turret`、`src/weapons`、
 *   `src/controlDebug` 等目录逐个翻找；
 * - `MECHANIC_REGISTRY` 提供机制 ID、中文名、参数对象、源码路径与对应测试文件，
 *   调试台、快照脚本与后续 agent 可以直接遍历读取，不需要硬编码参数口径。
 *
 * 【使用方式】
 * - 代码：`import { STAR_RULES, TURRET_CHARGE_RULES, applySecondaryWeaponRules } from './src/game/mechanics'`
 * - 命令行快照：`node scripts/mechanics-snapshot.mjs`（输出全部机制参数 JSON）
 * - 可视化调试：`npm run dev` 后打开 `/mechanics-debug.html`
 *
 * 【边界】
 * - 只允许依赖纯逻辑模块（不引用 DOM / Canvas / Web Audio）；
 * - 不改变任何源模块的导出与行为，属于只读聚合层。
 */

import { DEFAULT_REVERSE_SHIFT_FEEL } from '../controlDebug/vehicleSim';
import { BOT_DIFFICULTIES, BOT_TACTICS } from './bot/tactics';
import { NEURAL_STYLES } from './bot/neural/styles';
import {
  TURRET_CHARGE_HIT_VULNERABILITY,
  TURRET_CHARGE_MAGAZINE,
  TURRET_CHARGE_MIN_HOLD,
  TURRET_CHARGE_MOVE_DEBUFF,
  TURRET_CHARGE_RULES,
} from '../turret/charge';
import { SECONDARY_WEAPON_RULES } from '../weapons/secondary';
import { GARAGE_BATTLE_RULES } from './garageBattle';
import { STAR_OVERDRIVE, STAR_PER_LEVEL, STAR_RULES } from './starSystem';

/* ───────────── 统一导出：机制常量 / 纯函数 / 类型 ───────────── */

export * from './starSystem';
export * from './garageBattle';
export * from '../turret/charge';
export * from '../weapons/secondary';
export * from './bot/tactics';
export * from './bot/neural/styles';
export { DEFAULT_REVERSE_SHIFT_FEEL } from '../controlDebug/vehicleSim';
export type {
  ReverseShiftFeel,
  ReverseShiftState,
} from '../controlDebug/vehicleSim';

/* ───────────── 机制注册表 ───────────── */

/** 机制唯一标识（调试页锚点、快照 JSON、测试断言共用） */
export type MechanicId =
  | 'star-system'
  | 'turret-charge'
  | 'secondary-weapon'
  | 'reverse-shift'
  | 'garage-battle-lock'
  | 'bot-programs'
  | 'neural-ai';

/** 机制分类：成长经济 / 火力控制 / 装载构筑 / 底盘操控 / 人机 AI */
export type MechanicCategory = 'progression' | 'fire-control' | 'loadout' | 'handling' | 'ai';

export interface MechanicDescriptor {
  readonly id: MechanicId;
  /** 中文机制名（调试台标题与报告使用） */
  readonly name: string;
  readonly category: MechanicCategory;
  /** 一句话说明机制作用与调参位置 */
  readonly summary: string;
  /** 该机制全部可调参数的入口对象（与源模块常量保持同一引用） */
  readonly params: Readonly<Record<string, unknown>>;
  /** 源码文件（相对项目根目录） */
  readonly sourceFile: string;
  /** 覆盖该机制的测试文件（相对项目根目录） */
  readonly testFiles: readonly string[];
  /** mechanics-debug.html 内的卡片锚点 */
  readonly debugAnchor: string;
}

/**
 * 全部新增机制的中央注册表。
 *
 * 注意：`params` 中的对象全部直接引用源模块常量（不是拷贝），
 * 因此测试 / 调试页读到的永远是游戏运行时同一份数值口径。
 */
export const MECHANIC_REGISTRY: readonly MechanicDescriptor[] = Object.freeze([
  Object.freeze({
    id: 'star-system',
    name: '星阶系统',
    category: 'progression',
    summary:
      '地图四角星位成对刷新；拾取每颗星获得 1 级本局永久加成（最高 3 星），死亡全部掉落；满星溢出转为 30s 星辉超载。',
    params: Object.freeze({
      rules: STAR_RULES,
      perLevel: STAR_PER_LEVEL,
      overdrive: STAR_OVERDRIVE,
    }),
    sourceFile: 'src/game/starSystem.ts',
    testFiles: ['tests/starSystem.test.ts'],
    debugAnchor: 'mech-star-system',
  }),
  Object.freeze({
    id: 'turret-charge',
    name: '炮台蓄力齐射',
    category: 'fire-control',
    summary:
      '按住蓄力键整平台一起充能，蓄力期间车体移速 ×0.55、受击伤害 ×1.50；松开释放各自弹幕，蓄力弹库与普通弹匣分离，释放后进入平台共享冷却。',
    params: Object.freeze({
      magazine: TURRET_CHARGE_MAGAZINE,
      minHold: TURRET_CHARGE_MIN_HOLD,
      moveDebuff: TURRET_CHARGE_MOVE_DEBUFF,
      hitVulnerability: TURRET_CHARGE_HIT_VULNERABILITY,
      weapons: TURRET_CHARGE_RULES,
    }),
    sourceFile: 'src/turret/charge.ts',
    testFiles: ['tests/chargeShot.test.ts'],
    debugAnchor: 'mech-turret-charge',
  }),
  Object.freeze({
    id: 'secondary-weapon',
    name: '副武器协同',
    category: 'loadout',
    summary:
      '副炮位可自由安装任何武器（仅受座圈质量上限约束）；副武器射速 / 散布受效率削弱，同时主武器按副武器数量吃协同惩罚。',
    params: Object.freeze({
      rules: SECONDARY_WEAPON_RULES,
    }),
    sourceFile: 'src/weapons/secondary.ts',
    testFiles: ['tests/secondaryWeapon.test.ts', 'tests/unitAssembly.test.ts'],
    debugAnchor: 'mech-secondary-weapon',
  }),
  Object.freeze({
    id: 'reverse-shift',
    name: '反向换挡顿挫',
    category: 'handling',
    summary:
      '行驶中突然反打方向时先增强制动、停稳后短暂停顿再反向给油，避免无缝倒车；只影响驾驶手感，不改变极速与加速度上限。',
    params: Object.freeze({
      feel: DEFAULT_REVERSE_SHIFT_FEEL,
    }),
    sourceFile: 'src/controlDebug/vehicleSim.ts',
    testFiles: ['tests/controlDebug.test.ts', 'tests/reverseShiftArt.test.ts'],
    debugAnchor: 'mech-reverse-shift',
  }),
  Object.freeze({
    id: 'bot-programs',
    name: '人机作战程序',
    category: 'ai',
    summary:
      '人机对战 1v1 / 2v2 / 3v3 的 AI 行为库：12 套作战程序（推进 / 直冲基地 / 集火 / 守家 / 绕侧 / 蓄力 / 抢星等）与 4 档操作水平；所有 AI 共用同一套 BotController，仅参数不同。',
    params: Object.freeze({
      tactics: BOT_TACTICS,
      difficulties: BOT_DIFFICULTIES,
    }),
    sourceFile: 'src/game/bot/tactics.ts',
    testFiles: ['tests/bot.test.ts'],
    debugAnchor: 'mech-bot-programs',
  }),
  Object.freeze({
    id: 'neural-ai',
    name: '神经网络 AI',
    category: 'ai',
    summary:
      '5 种独立风格的神经网络人机 AI（侵略者 / 狙击手 / 游击者 / 堡垒 / 机会主义者）：网络按战场特征选择作战程序，每场战斗以胜利 +1 / 失败 -1 为奖励做 REINFORCE 更新，权重与战绩持久化到 localStorage。',
    params: Object.freeze({
      styles: NEURAL_STYLES,
    }),
    sourceFile: 'src/game/bot/neural/styles.ts',
    testFiles: ['tests/neural.test.ts'],
    debugAnchor: 'mech-neural-ai',
  }),
  Object.freeze({
    id: 'garage-battle-lock',
    name: '战斗车库选择锁定',
    category: 'loadout',
    summary:
      '每场战斗前选择 1 个完整车库（6 台：3 轻/装甲 + 2 中 + 1 重）；确认后生成本场整车库锁定快照，战斗按顺序一次上一辆、阵亡 4 秒补下一辆，6 台耗尽为止。',
    params: Object.freeze({
      rules: GARAGE_BATTLE_RULES,
    }),
    sourceFile: 'src/game/garageBattle.ts',
    testFiles: ['tests/garageBattle.test.ts'],
    debugAnchor: 'mech-garage-battle-lock',
  }),
]);

/** 按机制 ID 查询注册信息；不存在返回 undefined */
export function mechanicById(id: MechanicId): MechanicDescriptor | undefined {
  return MECHANIC_REGISTRY.find((mechanic) => mechanic.id === id);
}

/* ───────────── 机器可读快照 ───────────── */

export interface MechanicsSnapshotEntry {
  readonly id: MechanicId;
  readonly name: string;
  readonly category: MechanicCategory;
  readonly summary: string;
  readonly sourceFile: string;
  readonly testFiles: readonly string[];
  readonly params: Record<string, unknown>;
}

export interface MechanicsSnapshot {
  /** 快照结构版本：后续字段变更时递增，供外部脚本兼容判断 */
  readonly schema: 1;
  /** 机制数量（便于快速校验快照完整性） */
  readonly count: number;
  readonly mechanics: readonly MechanicsSnapshotEntry[];
}

/**
 * 生成可直接 `JSON.stringify` 的机制参数快照。
 * 输出保持确定性（不含时间戳 / 随机数），便于在测试中做逐字段对比与 diff。
 */
export function createMechanicsSnapshot(): MechanicsSnapshot {
  const mechanics = MECHANIC_REGISTRY.map((mechanic): MechanicsSnapshotEntry => ({
    id: mechanic.id,
    name: mechanic.name,
    category: mechanic.category,
    summary: mechanic.summary,
    sourceFile: mechanic.sourceFile,
    testFiles: mechanic.testFiles,
    params: mechanic.params as Record<string, unknown>,
  }));
  return Object.freeze({
    schema: 1 as const,
    count: mechanics.length,
    mechanics: Object.freeze(mechanics),
  });
}

/** 输出给人工 / 日志阅读的机制参数摘要（每行一条） */
export function formatMechanicsSummary(): string {
  return MECHANIC_REGISTRY.map(
    (mechanic) => `[${mechanic.id}] ${mechanic.name} · ${mechanic.summary}（源码：${mechanic.sourceFile}）`,
  ).join('\n');
}