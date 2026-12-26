/**
 * 墙体受击 / 摧毁美术建模（纯数据 + 纯函数，零 DOM / 零外部资产依赖）
 *
 * 为 7 种墙体材质（木箱栅栏 / 冰晶薄墙 / 沙袋工事 / 砖石墙 / 合金防爆墙 / 岩石山体墙 / 堡垒承重墙）
 * 建立各自独立的「受击 → 受损贴图 → 摧毁崩塌 → 残骸贴花」视觉语言：
 *
 * 1. 受击（hit）：
 *    - 瞬时：材质专属的冲击闪光 + 碎屑 / 火星 / 粉尘粒子（木刺、冰晶、沙粒、砖屑、钢花、岩块、混凝土屑与钢筋火星）；
 *    - 残留：命中点留下材质专属弹痕（劈裂 / 霜裂 / 沙渍 / 凹坑 / 熔痕 / 岩裂 / 碎爆坑），按墙体累计（控制器管理上限）；
 *    - 档位：墙体 HP 比例跨过 2/3 与 1/3 时切换为「受损 / 濒毁」贴图（wallDamageLevel）。
 * 2. 摧毁（destroy）：
 *    - 崩塌：材质色闪光 + 冲击环 + 大块残骸抛射（带自转 / 阻力 / 淡出）+ 延迟翻涌的烟尘团 + 金属火星（钢 / 承重墙）；
 *    - 残骸贴花：沿原墙体走向散落碎块与尘渍（rubble），永久保留在破口处直到本局重置；
 *    - 含少量延迟烟尘（delay）与方向偏置（沿墙体法线向两侧崩开，受炮弹入射方向轻微带偏）。
 *
 * 3. 平衡表达（与 wallBalance 数值同阶）：
 *    - 越厚重的墙体：受击碎片更少更小、闪光更弱；摧毁时残骸块更大、烟尘更浓、冲击环更大、余震更久；
 *    - 武器威力映射：机枪 0.55（小碎屑、轻弹痕）→ 轻炮 0.8 → 标准炮 1.0 → 重炮 1.45（大闪光、多碎块、大弹痕）。
 */

import type { MapWall } from '../mapModel';
import { getWallSpec } from '../mapTerrain';
import type { WeaponKind } from '../weapons/types';
import { WALL_ART_MODELS } from './mapArtModel';

export type WallFxKey = 'wood' | 'ice-wall' | 'sandbag' | 'brick' | 'steel' | 'rock' | 'bastion';

/** 7 种墙体材质的固定展示顺序（与 WALL_ART_ORDER 一致） */
export const WALL_FX_KEYS: readonly WallFxKey[] = [
  'wood',
  'ice-wall',
  'sandbag',
  'brick',
  'steel',
  'rock',
  'bastion',
];

/** 四种武器对墙体受击表现的威力倍率（与 weapons 域单发伤害 / 口径同阶） */
export const WALL_HIT_WEAPON_POWER: Readonly<Record<WeaponKind, number>> = {
  'machine-gun': 0.55,
  'light-cannon': 0.8,
  'standard-cannon': 1.0,
  'heavy-cannon': 1.45,
};

/* ───────────────────────── 受损档位 ───────────────────────── */

/** 墙体 HP 比例阈值：> 2/3 完好（0 档），> 1/3 受损（1 档），≤ 1/3 濒毁（2 档） */
export const WALL_DAMAGE_RATIOS = Object.freeze({ damaged: 2 / 3, critical: 1 / 3 } as const);

/** 墙体 HP 比例 → 受损贴图档位 0 / 1 / 2（与 WALL_ART_MODELS[].damageStates.level 对齐） */
export function wallDamageLevel(hp: number, maxHp: number): 0 | 1 | 2 {
  if (!(Number.isFinite(maxHp) && maxHp > 0) || !(Number.isFinite(hp) && hp > 0)) return 2;
  const ratio = hp / maxHp;
  if (ratio > WALL_DAMAGE_RATIOS.damaged) return 0;
  if (ratio > WALL_DAMAGE_RATIOS.critical) return 1;
  return 2;
}

/** 墙体当前 HP 比例（夹紧 0–1，便于血条 / 受击强度计算） */
export function wallDamageRatio(hp: number, maxHp: number): number {
  if (!(Number.isFinite(maxHp) && maxHp > 0) || !(Number.isFinite(hp) && hp > 0)) return 0;
  return Math.min(1, hp / maxHp);
}

/* ───────────────────────── 粒子 / 闪光 / 弹痕数据 ───────────────────────── */

export type WallParticleShape =
  | 'splinter' // 木刺 / 木片（细长尖条）
  | 'shard' // 冰晶碎片（棱角菱形）
  | 'granule' // 沙粒（小圆点）
  | 'chip' // 砖块 / 混凝土碎块（不规则多边形）
  | 'chunk' // 岩石大块（厚实多边形）
  | 'plate' // 金属板片 / 布片 / 钢筋条
  | 'spark' // 火星 / 炽热碎屑（短划痕）
  | 'dust'; // 烟尘团（圆形软团，随时间膨胀淡出）

export type WallHitMarkKind = 'splinter' | 'frost' | 'sand' | 'crater' | 'scorch' | 'fracture' | 'shatter';

export interface WallParticleGroupSpec {
  readonly shape: WallParticleShape;
  /** 威力 1.0 时的基准生成数量（实际按武器威力缩放） */
  readonly count: number;
  readonly colors: readonly string[];
  /** 粒径（格）：细长形状为长边，圆形为直径 */
  readonly size: readonly [number, number];
  /** 长宽比范围（缺省 1:1） */
  readonly aspect?: readonly [number, number];
  /** 初速（格/秒） */
  readonly speed: readonly [number, number];
  /** 寿命（秒） */
  readonly life: readonly [number, number];
  /** 速度阻力系数（1/秒，越大减速越快） */
  readonly drag?: number;
  /** 出现延迟范围（秒，缺省 0） */
  readonly delay?: readonly [number, number];
  /** 尺寸随进度膨胀倍率（烟尘用：0 = 不膨胀，1.3 = 终态为初态 2.3 倍） */
  readonly grow?: number;
}

export type WallRubbleChunkShape = 'plank' | 'shard' | 'sack' | 'brick' | 'plate' | 'rock' | 'slab';

export interface WallRubbleSpec {
  /** 残骸贴花上的碎块数量（沿原墙体走向散布） */
  readonly chunks: number;
  /** 残骸碎块的形状语言（与受击碎屑同源但更大、更贴地） */
  readonly chunkShape: WallRubbleChunkShape;
  /** 残骸碎块尺寸（长边，格） */
  readonly chunkSize: readonly [number, number];
  /** 残骸碎块长宽比 */
  readonly chunkAspect: readonly [number, number];
  /** 碎块向墙体两侧外扩的散布半径（格） */
  readonly spread: number;
  readonly colors: readonly string[];
  /** 地面尘渍 / 焦痕浓度 0–1 */
  readonly scorch: number;
  /** 余烬点数（钢 / 承重墙残留火星） */
  readonly embers: number;
}

export interface WallFxProfile {
  readonly key: WallFxKey;
  readonly name: string;
  readonly hit: {
    readonly flashRadius: number;
    readonly flashLife: number;
    readonly flashColor: string;
    readonly coreColor: string;
    readonly markKind: WallHitMarkKind;
    readonly markRadius: number;
    readonly groups: readonly WallParticleGroupSpec[];
  };
  readonly destroy: {
    readonly flashRadius: number;
    readonly flashLife: number;
    readonly flashColor: string;
    readonly coreColor: string;
    readonly shockRadius: number;
    readonly shockLife: number;
    readonly shockColor: string;
    readonly groups: readonly WallParticleGroupSpec[];
    readonly rubble: WallRubbleSpec;
  };
}

export interface WallParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  size: number;
  aspect: number;
  shape: WallParticleShape;
  color: string;
  highlight: string;
  life: number;
  drag: number;
  grow: number;
  delay: number;
  age: number;
}

export interface WallFlash {
  x: number;
  y: number;
  radius: number;
  life: number;
  color: string;
  coreColor: string;
  age: number;
}

export interface WallShock {
  x: number;
  y: number;
  radius: number;
  life: number;
  color: string;
  lineWidth: number;
  age: number;
}

export interface WallHitMark {
  /** 所属墙体材质（绘制时读取材质色板） */
  key: WallFxKey;
  x: number;
  y: number;
  radius: number;
  kind: WallHitMarkKind;
  rot: number;
  seed: number;
  color: string;
  accent: string;
  age: number;
}

export interface WallRubbleRecord {
  readonly wallId: string;
  readonly wallType: number;
  readonly key: WallFxKey;
  /** 残骸贴花沿原墙体走向展开的几何（格） */
  readonly shape: 'capsule' | 'circle' | 'rect';
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly length: number;
  readonly thickness: number;
  readonly radius: number;
  readonly footprint: number;
  readonly seed: number;
  /** 残骸贴花存活时间（秒）：永久保留（Infinity），便于渲染裁剪与测试断言 */
  age: number;
}

/* ───────────────────────── 确定性伪随机 ───────────────────────── */

/** mulberry32：同种子逐粒子可复现（测试与预览一致） */
export function wallFxRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 字符串 id → 32 位种子（FNV-1a），保证同一段墙残骸贴花每局一致 */
export function hashWallSeed(text: string, salt = 0): number {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ───────────────────────── 七种材质受击 / 摧毁美术配方 ───────────────────────── */

const C = WALL_ART_MODELS;
const wood = C['wood'];
const ice = C['ice-wall'];
const sand = C['sandbag'];
const brick = C['brick'];
const steel = C['steel'];
const rock = C['rock'];
const bastion = C['bastion'];

export const WALL_FX_PROFILES: Readonly<Record<WallFxKey, WallFxProfile>> = Object.freeze({
  wood: {
    key: 'wood',
    name: '木箱栅栏',
    hit: {
      flashRadius: 0.3,
      flashLife: 0.08,
      flashColor: wood.highlightColor,
      coreColor: '#fff4d6',
      markKind: 'splinter',
      markRadius: 0.3,
      groups: [
        {
          shape: 'splinter',
          count: 5,
          colors: [wood.highlightColor, wood.baseColor, wood.altColor, wood.accentColor],
          size: [0.22, 0.42],
          aspect: [2.4, 3.6],
          speed: [1.6, 3.6],
          life: [0.28, 0.5],
          drag: 4.4,
        },
        {
          shape: 'dust',
          count: 2,
          colors: ['#d9b27a', '#c69a5f'],
          size: [0.26, 0.4],
          speed: [0.45, 1.1],
          life: [0.3, 0.46],
          drag: 2.4,
          grow: 0.9,
        },
      ],
    },
    destroy: {
      flashRadius: 1.0,
      flashLife: 0.14,
      flashColor: wood.highlightColor,
      coreColor: '#fff8e0',
      shockRadius: 1.5,
      shockLife: 0.32,
      shockColor: wood.highlightColor,
      groups: [
        {
          shape: 'splinter',
          count: 15,
          colors: [wood.highlightColor, wood.baseColor, wood.altColor, wood.accentColor],
          size: [0.28, 0.66],
          aspect: [2.2, 3.6],
          speed: [2.0, 4.8],
          life: [0.5, 0.9],
          drag: 3.8,
        },
        {
          shape: 'chip',
          count: 4,
          colors: [wood.baseColor, wood.altColor, wood.accentColor],
          size: [0.24, 0.46],
          aspect: [1.2, 2.0],
          speed: [1.6, 3.6],
          life: [0.46, 0.78],
          drag: 3.8,
        },
        {
          shape: 'dust',
          count: 6,
          colors: ['#d9b27a', '#c69a5f', '#b8894d'],
          size: [0.4, 0.72],
          speed: [0.45, 1.3],
          life: [0.5, 0.86],
          drag: 2.2,
          grow: 1.3,
        },
        {
          shape: 'dust',
          count: 2,
          colors: ['#d9b27a'],
          size: [0.34, 0.56],
          speed: [0.2, 0.6],
          life: [0.55, 0.9],
          drag: 2.0,
          grow: 1.5,
          delay: [0.12, 0.28],
        },
      ],
      rubble: {
        chunks: 12,
        chunkShape: 'plank',
        chunkSize: [0.24, 0.56],
        chunkAspect: [2.2, 3.4],
        spread: 0.5,
        colors: [wood.highlightColor, wood.baseColor, wood.altColor, wood.accentColor],
        scorch: 0.22,
        embers: 0,
      },
    },
  },

  'ice-wall': {
    key: 'ice-wall',
    name: '冰晶薄墙',
    hit: {
      flashRadius: 0.42,
      flashLife: 0.1,
      flashColor: ice.accentColor,
      coreColor: '#ffffff',
      markKind: 'frost',
      markRadius: 0.32,
      groups: [
        {
          shape: 'shard',
          count: 7,
          colors: [ice.highlightColor, ice.accentColor, ice.baseColor, ice.altColor],
          size: [0.16, 0.34],
          aspect: [1.3, 2.2],
          speed: [1.8, 4.0],
          life: [0.3, 0.55],
          drag: 3.4,
        },
        {
          shape: 'spark',
          count: 3,
          colors: ['#ffffff', '#bae6fd', '#e0f7ff'],
          size: [0.08, 0.14],
          speed: [3.0, 5.6],
          life: [0.14, 0.24],
          drag: 6.0,
        },
        {
          shape: 'dust',
          count: 3,
          colors: ['#cdefff', '#e6f8ff', '#9fdcf7'],
          size: [0.28, 0.44],
          speed: [0.45, 1.1],
          life: [0.28, 0.44],
          drag: 2.4,
          grow: 1.0,
        },
      ],
    },
    destroy: {
      flashRadius: 1.15,
      flashLife: 0.15,
      flashColor: ice.accentColor,
      coreColor: '#ffffff',
      shockRadius: 1.7,
      shockLife: 0.36,
      shockColor: ice.baseColor,
      groups: [
        {
          shape: 'shard',
          count: 18,
          colors: [ice.highlightColor, ice.accentColor, ice.baseColor, ice.altColor],
          size: [0.22, 0.56],
          aspect: [1.3, 2.4],
          speed: [2.4, 5.6],
          life: [0.48, 0.88],
          drag: 3.2,
        },
        {
          shape: 'spark',
          count: 6,
          colors: ['#ffffff', '#bae6fd'],
          size: [0.08, 0.15],
          speed: [3.4, 6.4],
          life: [0.16, 0.3],
          drag: 5.6,
        },
        {
          shape: 'dust',
          count: 7,
          colors: ['#cdefff', '#e6f8ff', '#9fdcf7'],
          size: [0.4, 0.72],
          speed: [0.45, 1.25],
          life: [0.45, 0.82],
          drag: 2.3,
          grow: 1.3,
        },
      ],
      rubble: {
        chunks: 15,
        chunkShape: 'shard',
        chunkSize: [0.2, 0.46],
        chunkAspect: [1.3, 2.2],
        spread: 0.64,
        colors: [ice.highlightColor, ice.accentColor, ice.baseColor, ice.altColor],
        scorch: 0.14,
        embers: 0,
      },
    },
  },

  sandbag: {
    key: 'sandbag',
    name: '沙袋工事',
    hit: {
      flashRadius: 0.38,
      flashLife: 0.09,
      flashColor: sand.highlightColor,
      coreColor: '#fff7dc',
      markKind: 'sand',
      markRadius: 0.32,
      groups: [
        {
          shape: 'granule',
          count: 11,
          colors: [sand.baseColor, sand.highlightColor, sand.accentColor, sand.altColor],
          size: [0.07, 0.15],
          speed: [1.8, 4.2],
          life: [0.24, 0.48],
          drag: 4.6,
        },
        {
          shape: 'dust',
          count: 3,
          colors: ['#e2c384', '#d4a74a', '#c9b37e'],
          size: [0.32, 0.5],
          speed: [0.45, 1.15],
          life: [0.34, 0.5],
          drag: 2.3,
          grow: 1.1,
        },
      ],
    },
    destroy: {
      flashRadius: 1.2,
      flashLife: 0.14,
      flashColor: sand.highlightColor,
      coreColor: '#fff9e2',
      shockRadius: 1.7,
      shockLife: 0.34,
      shockColor: sand.baseColor,
      groups: [
        {
          shape: 'granule',
          count: 22,
          colors: [sand.baseColor, sand.highlightColor, sand.accentColor, sand.altColor],
          size: [0.1, 0.24],
          speed: [2.0, 4.6],
          life: [0.44, 0.8],
          drag: 4.0,
        },
        {
          shape: 'plate',
          count: 6,
          colors: ['#b98b3e', '#a67a32', sand.accentColor],
          size: [0.24, 0.44],
          aspect: [1.4, 2.2],
          speed: [1.4, 3.0],
          life: [0.42, 0.7],
          drag: 3.6,
        },
        {
          shape: 'dust',
          count: 8,
          colors: ['#e2c384', '#d4a74a', '#c9b37e'],
          size: [0.42, 0.78],
          speed: [0.45, 1.3],
          life: [0.5, 0.9],
          drag: 2.2,
          grow: 1.35,
        },
      ],
      rubble: {
        chunks: 16,
        chunkShape: 'sack',
        chunkSize: [0.2, 0.38],
        chunkAspect: [1.2, 1.8],
        spread: 0.56,
        colors: [sand.highlightColor, sand.baseColor, sand.altColor, sand.accentColor],
        scorch: 0.16,
        embers: 0,
      },
    },
  },

  brick: {
    key: 'brick',
    name: '砖石墙',
    hit: {
      flashRadius: 0.44,
      flashLife: 0.09,
      flashColor: brick.highlightColor,
      coreColor: '#fff2e6',
      markKind: 'crater',
      markRadius: 0.34,
      groups: [
        {
          shape: 'chip',
          count: 7,
          colors: [brick.baseColor, brick.altColor, brick.highlightColor, brick.seamColor],
          size: [0.15, 0.32],
          aspect: [1.1, 2.0],
          speed: [1.8, 4.0],
          life: [0.3, 0.55],
          drag: 4.0,
        },
        {
          shape: 'dust',
          count: 4,
          colors: ['#f8b4a0', '#d8c6b2', '#c98d7f'],
          size: [0.34, 0.58],
          speed: [0.5, 1.25],
          life: [0.38, 0.6],
          drag: 2.2,
          grow: 1.2,
        },
      ],
    },
    destroy: {
      flashRadius: 1.35,
      flashLife: 0.15,
      flashColor: brick.highlightColor,
      coreColor: '#fff6ee',
      shockRadius: 1.9,
      shockLife: 0.36,
      shockColor: brick.highlightColor,
      groups: [
        {
          shape: 'chip',
          count: 20,
          colors: [brick.baseColor, brick.altColor, brick.highlightColor, brick.seamColor],
          size: [0.22, 0.5],
          aspect: [1.1, 2.1],
          speed: [2.0, 4.6],
          life: [0.5, 0.9],
          drag: 3.6,
        },
        {
          shape: 'dust',
          count: 8,
          colors: ['#f8b4a0', '#d8c6b2', '#c98d7f', '#b77b6c'],
          size: [0.44, 0.8],
          speed: [0.45, 1.3],
          life: [0.55, 0.95],
          drag: 2.1,
          grow: 1.4,
        },
        {
          shape: 'dust',
          count: 3,
          colors: ['#d8c6b2', '#c98d7f'],
          size: [0.38, 0.62],
          speed: [0.2, 0.6],
          life: [0.6, 1.0],
          drag: 2.0,
          grow: 1.6,
          delay: [0.14, 0.3],
        },
      ],
      rubble: {
        chunks: 18,
        chunkShape: 'brick',
        chunkSize: [0.18, 0.36],
        chunkAspect: [1.3, 2.2],
        spread: 0.58,
        colors: [brick.baseColor, brick.altColor, brick.highlightColor, brick.seamColor],
        scorch: 0.26,
        embers: 0,
      },
    },
  },

  steel: {
    key: 'steel',
    name: '合金防爆墙',
    hit: {
      flashRadius: 0.48,
      flashLife: 0.08,
      flashColor: steel.accentColor,
      coreColor: '#ffffff',
      markKind: 'scorch',
      markRadius: 0.3,
      groups: [
        {
          shape: 'spark',
          count: 11,
          colors: ['#fff8dc', '#fde68a', steel.accentColor, '#fb923c'],
          size: [0.09, 0.16],
          speed: [3.8, 7.6],
          life: [0.16, 0.32],
          drag: 5.2,
        },
        {
          shape: 'plate',
          count: 3,
          colors: [steel.baseColor, steel.altColor, steel.highlightColor],
          size: [0.14, 0.26],
          aspect: [1.2, 2.2],
          speed: [1.6, 3.2],
          life: [0.3, 0.5],
          drag: 4.2,
        },
        {
          shape: 'dust',
          count: 2,
          colors: ['#94a3b8', '#64748b'],
          size: [0.24, 0.38],
          speed: [0.45, 1.05],
          life: [0.3, 0.46],
          drag: 2.6,
          grow: 0.9,
        },
      ],
    },
    destroy: {
      flashRadius: 1.55,
      flashLife: 0.16,
      flashColor: steel.accentColor,
      coreColor: '#ffffff',
      shockRadius: 2.1,
      shockLife: 0.4,
      shockColor: steel.accentColor,
      groups: [
        {
          shape: 'plate',
          count: 16,
          colors: [steel.baseColor, steel.altColor, steel.highlightColor, steel.accentColor],
          size: [0.24, 0.58],
          aspect: [1.2, 2.4],
          speed: [2.2, 5.2],
          life: [0.55, 0.95],
          drag: 3.4,
        },
        {
          shape: 'spark',
          count: 16,
          colors: ['#fff8dc', '#fde68a', steel.accentColor, '#fb923c'],
          size: [0.09, 0.17],
          speed: [4.0, 8.2],
          life: [0.2, 0.45],
          drag: 4.8,
        },
        {
          shape: 'dust',
          count: 6,
          colors: ['#64748b', '#475569', '#94a3b8'],
          size: [0.38, 0.66],
          speed: [0.45, 1.2],
          life: [0.5, 0.86],
          drag: 2.3,
          grow: 1.3,
        },
      ],
      rubble: {
        chunks: 20,
        chunkShape: 'plate',
        chunkSize: [0.24, 0.52],
        chunkAspect: [1.3, 2.4],
        spread: 0.56,
        colors: [steel.baseColor, steel.altColor, steel.highlightColor, steel.accentColor],
        scorch: 0.42,
        embers: 6,
      },
    },
  },

  rock: {
    key: 'rock',
    name: '岩石山体墙',
    hit: {
      flashRadius: 0.4,
      flashLife: 0.09,
      flashColor: rock.highlightColor,
      coreColor: '#ffffff',
      markKind: 'fracture',
      markRadius: 0.34,
      groups: [
        {
          shape: 'chunk',
          count: 7,
          colors: [rock.baseColor, rock.altColor, rock.highlightColor, rock.accentColor],
          size: [0.18, 0.38],
          aspect: [1.15, 1.8],
          speed: [1.6, 3.6],
          life: [0.35, 0.6],
          drag: 4.0,
        },
        {
          shape: 'dust',
          count: 5,
          colors: ['#94a3b8', '#cbd5e1', '#64748b'],
          size: [0.34, 0.58],
          speed: [0.45, 1.2],
          life: [0.4, 0.64],
          drag: 2.0,
          grow: 1.3,
        },
      ],
    },
    destroy: {
      flashRadius: 1.7,
      flashLife: 0.17,
      flashColor: rock.highlightColor,
      coreColor: '#ffffff',
      shockRadius: 2.3,
      shockLife: 0.42,
      shockColor: rock.highlightColor,
      groups: [
        {
          shape: 'chunk',
          count: 24,
          colors: [rock.baseColor, rock.altColor, rock.highlightColor, rock.accentColor],
          size: [0.26, 0.66],
          aspect: [1.1, 1.9],
          speed: [1.8, 4.4],
          life: [0.55, 1.0],
          drag: 3.4,
        },
        {
          shape: 'dust',
          count: 12,
          colors: ['#94a3b8', '#cbd5e1', '#64748b', '#7c8ba1'],
          size: [0.5, 0.95],
          speed: [0.4, 1.25],
          life: [0.6, 1.05],
          drag: 1.9,
          grow: 1.5,
        },
        {
          shape: 'dust',
          count: 4,
          colors: ['#94a3b8', '#cbd5e1'],
          size: [0.42, 0.7],
          speed: [0.2, 0.55],
          life: [0.7, 1.1],
          drag: 1.8,
          grow: 1.7,
          delay: [0.16, 0.36],
        },
      ],
      rubble: {
        chunks: 22,
        chunkShape: 'rock',
        chunkSize: [0.28, 0.6],
        chunkAspect: [1.1, 1.7],
        spread: 0.72,
        colors: [rock.baseColor, rock.altColor, rock.highlightColor, rock.accentColor],
        scorch: 0.26,
        embers: 0,
      },
    },
  },

  bastion: {
    key: 'bastion',
    name: '堡垒承重墙',
    hit: {
      flashRadius: 0.46,
      flashLife: 0.09,
      flashColor: bastion.highlightColor,
      coreColor: '#ffffff',
      markKind: 'shatter',
      markRadius: 0.34,
      groups: [
        {
          shape: 'chip',
          count: 7,
          colors: [bastion.baseColor, bastion.altColor, bastion.highlightColor, bastion.accentColor],
          size: [0.16, 0.34],
          aspect: [1.1, 1.9],
          speed: [1.8, 3.8],
          life: [0.32, 0.55],
          drag: 4.0,
        },
        {
          shape: 'spark',
          count: 5,
          colors: ['#fff8dc', '#fde68a', '#fb923c'],
          size: [0.08, 0.14],
          speed: [3.4, 6.6],
          life: [0.15, 0.28],
          drag: 5.2,
        },
        {
          shape: 'dust',
          count: 4,
          colors: ['#cbd5e1', '#94a3b8', '#e2e8f0'],
          size: [0.34, 0.56],
          speed: [0.45, 1.2],
          life: [0.36, 0.58],
          drag: 2.2,
          grow: 1.2,
        },
      ],
    },
    destroy: {
      flashRadius: 1.85,
      flashLife: 0.18,
      flashColor: bastion.highlightColor,
      coreColor: '#ffffff',
      shockRadius: 2.5,
      shockLife: 0.44,
      shockColor: bastion.highlightColor,
      groups: [
        {
          shape: 'chip',
          count: 18,
          colors: [bastion.baseColor, bastion.altColor, bastion.highlightColor, bastion.accentColor],
          size: [0.24, 0.56],
          aspect: [1.1, 2.0],
          speed: [2.0, 4.8],
          life: [0.55, 0.95],
          drag: 3.5,
        },
        {
          shape: 'plate',
          count: 6,
          colors: ['#1e293b', '#334155', '#64748b'],
          size: [0.26, 0.5],
          aspect: [3.0, 4.6],
          speed: [2.0, 4.0],
          life: [0.5, 0.85],
          drag: 3.4,
        },
        {
          shape: 'spark',
          count: 10,
          colors: ['#fff8dc', '#fde68a', '#fb923c'],
          size: [0.08, 0.16],
          speed: [3.6, 7.4],
          life: [0.18, 0.4],
          drag: 4.9,
        },
        {
          shape: 'dust',
          count: 10,
          colors: ['#cbd5e1', '#94a3b8', '#e2e8f0', '#b4c3d4'],
          size: [0.48, 0.9],
          speed: [0.4, 1.25],
          life: [0.6, 1.05],
          drag: 2.0,
          grow: 1.45,
        },
      ],
      rubble: {
        chunks: 24,
        chunkShape: 'slab',
        chunkSize: [0.26, 0.56],
        chunkAspect: [1.2, 2.1],
        spread: 0.68,
        colors: [bastion.baseColor, bastion.altColor, bastion.highlightColor, bastion.accentColor],
        scorch: 0.34,
        embers: 3,
      },
    },
  },
});

/** 按材质 key 取受击 / 摧毁配方（未知 key 回退砖石墙） */
export function wallFxProfileOfKey(key: string): WallFxProfile {
  return WALL_FX_PROFILES[key as WallFxKey] ?? WALL_FX_PROFILES.brick;
}

/** 按数值墙体类型（WALL_*）取配方；0 / 未知返回 null */
export function wallFxProfileOfWallType(wallType: number): WallFxProfile | null {
  if (!wallType) return null;
  const spec = getWallSpec(wallType);
  if (!spec) return null;
  return wallFxProfileOfKey(spec.key);
}

/* ───────────────────────── 墙体几何 → 残骸贴花几何 ───────────────────────── */

export interface WallFxGeometry {
  readonly shape: 'capsule' | 'circle' | 'rect';
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly length: number;
  readonly thickness: number;
  readonly radius: number;
  readonly footprint: number;
}

/** 把地图墙体几何规整为残骸贴花可用的中心 / 走向 / 长度 / 厚度（格） */
export function wallFxGeometryOf(wall: MapWall): WallFxGeometry {
  if (wall.shape === 'capsule') {
    const dx = wall.x2 - wall.x1;
    const dy = wall.y2 - wall.y1;
    const length = Math.hypot(dx, dy);
    return {
      shape: 'capsule',
      x: (wall.x1 + wall.x2) / 2,
      y: (wall.y1 + wall.y2) / 2,
      angle: length > 1e-6 ? Math.atan2(dy, dx) : 0,
      length,
      thickness: wall.thickness,
      radius: wall.thickness / 2,
      footprint: length / 2 + wall.thickness * 0.5 + 1.1,
    };
  }
  if (wall.shape === 'circle') {
    return {
      shape: 'circle',
      x: wall.x,
      y: wall.y,
      angle: 0,
      length: wall.radius * 2,
      thickness: wall.radius * 2,
      radius: wall.radius,
      footprint: wall.radius + 1.35,
    };
  }
  const rot = ((wall.rotationDeg ?? 0) * Math.PI) / 180;
  const long = Math.max(wall.w, wall.h);
  const short = Math.min(wall.w, wall.h);
  return {
    shape: 'rect',
    x: wall.x + wall.w / 2,
    y: wall.y + wall.h / 2,
    angle: wall.w >= wall.h ? rot : rot + Math.PI / 2,
    length: long,
    thickness: short,
    radius: Math.min(wall.cornerRadius ?? 0.2, short / 2),
    footprint: long / 2 + short * 0.5 + 1.0,
  };
}

/* ───────────────────────── 粒子生成（确定性） ───────────────────────── */

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function pick<T>(list: readonly T[], rng: () => number): T {
  const i = Math.min(list.length - 1, Math.floor(rng() * list.length));
  return list[Math.max(0, i)]!;
}

/** 同组颜色配对高光色：取 list[0]（约定每组的首个颜色为主高光 / 亮面） */
function highlightOf(colors: readonly string[]): string {
  return colors[0] ?? '#ffffff';
}

function normalizeDir(dirX: number | undefined, dirY: number | undefined): { x: number; y: number } {
  const lx = Number.isFinite(dirX ?? 0) ? (dirX ?? 0) : 0;
  const ly = Number.isFinite(dirY ?? 0) ? (dirY ?? 0) : 0;
  const len = Math.hypot(lx, ly);
  if (len < 1e-6) return { x: 0, y: 0 };
  return { x: lx / len, y: ly / len };
}

interface SpawnGroupOptions {
  readonly countScale: number;
  readonly sizeScale: number;
  readonly speedScale: number;
  /** 单体中心（格） */
  readonly x: number;
  readonly y: number;
  /** 每个粒子的发射方向角（弧度为基准方向；喷射散布在 group 内部加抖动） */
  readonly angleBase: number | null;
  /** 非空时：以该轴为基准，每个粒子随机向轴的两侧法向之一喷射（± spreadHalfAngle 抖动） */
  readonly flipAxis: number | null;
  /** 方向抖动半角（弧度）；angleBase 为 null 时使用全圆均匀分布 */
  readonly spreadHalfAngle: number;
  /** 额外位置抖动半径（格） */
  readonly jitterRadius: number;
}

function emitGroup(group: WallParticleGroupSpec, opts: SpawnGroupOptions, rng: () => number): WallParticle[] {
  const out: WallParticle[] = [];
  const baseCount = Math.max(0, group.count * opts.countScale);
  const count = Math.max(group.count > 0 ? 1 : 0, Math.round(baseCount));
  const aspectRange = group.aspect ?? [1, 1];
  const drag = group.drag ?? 3.6;
  const delayRange = group.delay ?? [0, 0];
  const grow = group.grow ?? 0;

  for (let i = 0; i < count; i += 1) {
    const angle =
      opts.flipAxis !== null
        ? opts.flipAxis + (rng() < 0.5 ? 0 : Math.PI) + (rng() * 2 - 1) * opts.spreadHalfAngle
        : opts.angleBase === null
          ? rng() * Math.PI * 2
          : opts.angleBase + (rng() * 2 - 1) * opts.spreadHalfAngle;
    const speed = lerp(group.speed[0], group.speed[1], rng()) * opts.speedScale;
    const jitter = opts.jitterRadius * Math.sqrt(rng());
    const jitterAngle = rng() * Math.PI * 2;
    const life = lerp(group.life[0], group.life[1], rng());
    const shape = group.shape;
    const elongated =
      shape === 'splinter' || shape === 'shard' || shape === 'chip' || shape === 'chunk' || shape === 'plate';
    const size = lerp(group.size[0], group.size[1], rng()) * opts.sizeScale;
    const aspect = elongated ? lerp(aspectRange[0], aspectRange[1], rng()) : 1;
    const colors = group.colors;
    const color = pick(colors, rng);
    const particle: WallParticle = {
      x: opts.x + Math.cos(jitterAngle) * jitter,
      y: opts.y + Math.sin(jitterAngle) * jitter,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      rot: shape === 'spark' ? angle : rng() * Math.PI * 2,
      vrot:
        shape === 'spark' || shape === 'granule' || shape === 'dust'
          ? 0
          : (rng() * 2 - 1) * (5 + rng() * 8),
      size,
      aspect,
      shape,
      color,
      highlight: highlightOf(colors),
      life,
      drag,
      grow,
      delay: delayRange[1] > 0 ? lerp(delayRange[0], delayRange[1], rng()) : 0,
      age: 0,
    };
    out.push(particle);
  }
  return out;
}

export interface WallImpactSpawnParams {
  readonly key: WallFxKey;
  readonly x: number;
  readonly y: number;
  /** 炮弹入射方向单位向量（缺省为无方向） */
  readonly dirX?: number;
  readonly dirY?: number;
  /** 武器威力倍率（默认 1；见 WALL_HIT_WEAPON_POWER） */
  readonly power?: number;
  readonly seed: number;
  /** 是否附带命中点弹痕（默认 true） */
  readonly withMark?: boolean;
}

export interface WallImpactSpawn {
  readonly flash: WallFlash;
  readonly hitMark: WallHitMark | null;
  readonly particles: WallParticle[];
}

/** 生成一次墙体受击的瞬时闪光 / 碎屑 / 粉尘与弹痕（纯函数，同种子结果确定） */
export function spawnWallImpactFx(params: WallImpactSpawnParams): WallImpactSpawn {
  const profile = wallFxProfileOfKey(params.key);
  const rng = wallFxRng(params.seed);
  const power = clamp(params.power ?? 1, 0.45, 1.6);
  const countScale = 0.55 + 0.45 * power;
  const sizeScale = 0.72 + 0.28 * power;
  const speedScale = 0.72 + 0.3 * power;
  const dir = normalizeDir(params.dirX, params.dirY);
  // 碎屑主要沿炮弹来向的反方向（背溅）与两侧飞散；无方向时全向飞散
  const hasDir = Math.hypot(dir.x, dir.y) > 1e-6;
  const backAngle = hasDir ? Math.atan2(-dir.y, -dir.x) : null;

  const particles: WallParticle[] = [];
  let emittedAnyChip = false;
  for (const group of profile.hit.groups) {
    const isDust = group.shape === 'dust';
    // 碎屑统一背溅（±78°），烟尘全向慢散
    const spawn = emitGroup(
      group,
      {
        countScale,
        sizeScale: group.shape === 'dust' ? 0.82 + 0.18 * power : sizeScale,
        speedScale,
        x: params.x,
        y: params.y,
        angleBase: isDust ? null : (backAngle ?? null),
        flipAxis: null,
        spreadHalfAngle: 1.36,
        jitterRadius: isDust ? 0.16 : 0.1,
      },
      rng,
    );
    if (!isDust && spawn.length > 0) emittedAnyChip = true;
    particles.push(...spawn);
  }
  // 兜底：即使配方异常也要有可见碎屑（不改变正常配置）
  if (!emittedAnyChip) {
    particles.push({
      x: params.x,
      y: params.y,
      vx: -dir.x * 2.4,
      vy: -dir.y * 2.4,
      rot: 0,
      vrot: 4,
      size: 0.2,
      aspect: 1.4,
      shape: 'chip',
      color: '#cbd5e1',
      highlight: '#f8fafc',
      life: 0.35,
      drag: 4,
      grow: 0,
      delay: 0,
      age: 0,
    });
  }

  const model = WALL_ART_MODELS[params.key];
  const hitMark: WallHitMark | null =
    params.withMark === false
      ? null
      : {
          key: params.key,
          x: params.x,
          y: params.y,
          radius: profile.hit.markRadius * (0.62 + 0.38 * power),
          kind: profile.hit.markKind,
          rot: hasDir ? Math.atan2(dir.y, dir.x) + Math.PI / 2 : rng() * Math.PI * 2,
          seed: params.seed >>> 0,
          color: model.seamColor,
          accent: model.highlightColor,
          age: 0,
        };

  return {
    flash: {
      x: params.x,
      y: params.y,
      radius: profile.hit.flashRadius * (0.62 + 0.38 * power),
      life: profile.hit.flashLife,
      color: profile.hit.flashColor,
      coreColor: profile.hit.coreColor,
      age: 0,
    },
    hitMark,
    particles,
  };
}

export interface WallDestructionSpawnParams {
  readonly key: WallFxKey;
  readonly geometry: WallFxGeometry;
  /** 命中 / 爆心（格）；缺省取墙体几何中心 */
  readonly x?: number;
  readonly y?: number;
  readonly dirX?: number;
  readonly dirY?: number;
  /** 武器威力倍率（默认 1） */
  readonly power?: number;
  readonly seed: number;
}

export interface WallDestructionSpawn {
  readonly flash: WallFlash;
  readonly shock: WallShock;
  readonly particles: WallParticle[];
  /** 从爆心扩散到全部粒子消散的最长时长（秒） */
  readonly duration: number;
}

/** 生成一次墙体摧毁的闪光 / 冲击环 / 碎块 / 烟尘 / 火星（沿原墙体走向向两侧崩开，受入射方向带偏） */
export function spawnWallDestructionFx(params: WallDestructionSpawnParams): WallDestructionSpawn {
  const profile = wallFxProfileOfKey(params.key);
  const rng = wallFxRng(params.seed);
  const geo = params.geometry;
  const power = clamp(params.power ?? 1, 0.7, 1.5);
  const countScale = 0.8 + 0.2 * power;
  const sizeScale = 0.86 + 0.14 * power;
  const speedScale = 0.85 + 0.15 * power;
  const bx = params.x ?? geo.x;
  const by = params.y ?? geo.y;
  const dir = normalizeDir(params.dirX, params.dirY);

  const particles: WallParticle[] = [];
  for (const group of profile.destroy.groups) {
    const isDust = group.shape === 'dust';
    const delayed = (group.delay?.[1] ?? 0) > 0;
    // 崩落碎块沿墙体轴线向两侧法向随机喷出，烟尘全向膨胀；延迟烟尘落在墙体附近
    const spawn = emitGroup(
      group,
      {
        countScale,
        sizeScale: isDust ? sizeScale * 0.92 : sizeScale,
        speedScale,
        x: isDust && delayed ? geo.x + (rng() - 0.5) * geo.length * 0.5 : bx,
        y: isDust && delayed ? geo.y + (rng() - 0.5) * geo.length * 0.5 : by,
        angleBase: null,
        flipAxis: isDust ? null : geo.angle,
        spreadHalfAngle: 0.85,
        jitterRadius: isDust ? 0.2 : 0.05,
      },
      rng,
    );
    for (const p of spawn) {
      // 沿墙体长轴分布发射点（胶囊 / 矩形），圆形柱则在半径内散布
      if (!isDust) {
        if (geo.shape === 'circle') {
          const a = rng() * Math.PI * 2;
          const r = geo.radius * Math.sqrt(rng()) * 0.8;
          p.x = geo.x + Math.cos(a) * r;
          p.y = geo.y + Math.sin(a) * r;
        } else {
          const t = (rng() * 2 - 1) * (geo.length / 2) * 0.85;
          const side = (rng() * 2 - 1) * geo.thickness * 0.3;
          p.x = geo.x + Math.cos(geo.angle) * t - Math.sin(geo.angle) * side;
          p.y = geo.y + Math.sin(geo.angle) * t + Math.cos(geo.angle) * side;
        }
        // 入射方向轻微带偏：沿炮弹方向追加 18% 速度（0 入射则无影响）
        if (Math.hypot(dir.x, dir.y) > 1e-6) {
          p.vx += dir.x * 0.9 * power;
          p.vy += dir.y * 0.9 * power;
        }
      }
      particles.push(p);
    }
  }

  // 让一部分碎块/烟尘从破口附近（命中点）附近发出，而不是全部集中在墙体中点
  const hitJitter = Math.min(geo.length * 0.35, 2.2);
  for (const p of particles) {
    if (rng() < 0.5) {
      p.x += (bx - geo.x) * 0.7 + (rng() - 0.5) * hitJitter * 0.4;
      p.y += (by - geo.y) * 0.7 + (rng() - 0.5) * hitJitter * 0.4;
    }
  }

  let maxLife = 0;
  for (const p of particles) {
    maxLife = Math.max(maxLife, p.delay + p.life);
  }

  return {
    flash: {
      x: bx,
      y: by,
      radius: profile.destroy.flashRadius * (0.85 + 0.15 * power),
      life: profile.destroy.flashLife,
      color: profile.destroy.flashColor,
      coreColor: profile.destroy.coreColor,
      age: 0,
    },
    shock: {
      x: bx,
      y: by,
      radius: profile.destroy.shockRadius * (0.88 + 0.12 * power),
      life: profile.destroy.shockLife,
      color: profile.destroy.shockColor,
      lineWidth: 0.2,
      age: 0,
    },
    particles,
    duration: Math.max(profile.destroy.shockLife, maxLife, profile.destroy.flashLife),
  };
}
