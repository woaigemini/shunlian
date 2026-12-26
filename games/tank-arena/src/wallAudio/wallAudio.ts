/**
 * 墙体受击 / 摧毁音效合成模块（纯 TypeScript 程序化声学模型，无 DOM 依赖）
 *
 * 【设计依据（src/mapTerrain.ts · WALL_SPECS）】
 * 7 种墙体全部可破坏、4 种武器对每种墙体都能造成伤害（DEF 上限 178 < 机枪穿深 105 / 0.4 = 262.5）：
 * - 木箱栅栏  DEF 30  / HP 75    · 空腔木板脆响，击穿后木板劈裂
 * - 冰晶薄墙  DEF 60  / HP 110   · 玻璃质高模态脆鸣，破碎为高频碎冰瀑布
 * - 沙袋工事  DEF 175 / HP 420   · 软体吸能闷响，无金属余振，塌落后沙粒倾泻
 * - 砖石墙    DEF 178 / HP 520   · 硬壳脆裂 + 砖砌中频闷响 + 碎砖滚落
 * - 合金防爆墙 DEF 178 / HP 1000  · 非谐波金属模态「哐—」长余振，撕裂后钢板下滑音与坠落
 * - 岩石山体墙 DEF 178 / HP 10000 · 粗粝石面闷击 + 次低频体感，崩毁为巨石滚落与山体余震
 * - 堡垒承重墙 DEF 178 / HP 12000 · 最深混凝土闷爆 + 钢筋低鸣，垮塌伴随板裂、二次内爆与长时余震
 *
 * 【与武器口径联动】
 * 受击声由「材质层 + 武器口径层」两层构成：武器层取 WEAPON_CATALOG 的伤害 / 口径推算威力
 * （机枪 0.20 → 轻炮 0.43 → 标准炮 0.68 → 重炮 1.00），决定瞬态亮度、低频下潜、时长与碎屑量；
 * 伤害比例（damage / 武器满伤）决定强度缩放，伤害为 0 / 未击穿时降级为短促跳弹（软擦弹）声。
 *
 * 同一套离线渲染函数同时用于：Node 烘焙 WAV（scripts/bake-wall-audio.mjs）、浏览器实时试听 /
 * 游戏内播放（wallAudioPlayer.ts）与自动化测试；全部随机量来自固定种子 PRNG，逐采样可复现。
 */

import { WALL_SPECS, type WallSpec } from '../mapTerrain';
import { WEAPON_CATALOG, WEAPON_ORDER, getWeaponSpec } from '../weapons/catalog';
import { evaluateHit } from '../weapons/formulas';
import type { WeaponKind } from '../weapons/types';

export const WALL_AUDIO_SAMPLE_RATE = 44100;

/** 墙体材质键（与 WALL_SPECS.key 一致），按设计耐久从轻到重排序 */
export type WallMaterialKey = 'wood' | 'ice-wall' | 'sandbag' | 'brick' | 'steel' | 'rock' | 'bastion';

export const WALL_MATERIAL_ORDER: readonly WallMaterialKey[] = [
  'wood',
  'ice-wall',
  'sandbag',
  'brick',
  'steel',
  'rock',
  'bastion',
];

export const WALL_WEAPON_ORDER: readonly WeaponKind[] = [...WEAPON_ORDER];

export interface RenderedWallAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  duration: number;
}

/* ───────────────────────── 材质 / 武器声学画像 ───────────────────────── */

export interface WallAudioProfile {
  readonly key: WallMaterialKey;
  readonly wallId: number;
  readonly label: string;
  /** 来自 WALL_SPECS.defense / hp */
  readonly defense: number;
  readonly hp: number;
  /** 归一化硬度（DEF / 200） */
  readonly hardness: number;
  /** 归一化质量（ln(HP / 75) / ln(12000 / 75)） */
  readonly mass: number;
  /** 受击声基准时长（秒，标准炮 1.0 倍率时） */
  readonly hitDuration: number;
  /** 受击声归一化峰值 */
  readonly hitPeak: number;
  /** 材质主质感频率（Hz：空腔 / 玻璃模态 / 软体 / 砖体 / 钢板 / 岩体 / 混凝土） */
  readonly hitToneHz: number;
  /** 摧毁声总时长（秒） */
  readonly destroyDuration: number;
  /** 摧毁声归一化峰值 */
  readonly destroyPeak: number;
  /** 摧毁主低频下潜起点（Hz） */
  readonly destroyLowHz: number;
  /** 次低频体感基频（Hz） */
  readonly destroySubHz: number;
  /** 声学一句话 */
  readonly note: string;
}

interface WallProfileTuning {
  readonly hitDuration: number;
  readonly hitPeak: number;
  readonly hitToneHz: number;
  readonly destroyDuration: number;
  readonly destroyPeak: number;
  readonly destroyLowHz: number;
  readonly destroySubHz: number;
  readonly note: string;
}

const PROFILE_TUNING: Readonly<Record<WallMaterialKey, WallProfileTuning>> = Object.freeze({
  wood: {
    hitDuration: 0.3,
    hitPeak: 0.8,
    hitToneHz: 190,
    destroyDuration: 0.85,
    destroyPeak: 0.88,
    destroyLowHz: 120,
    destroySubHz: 62,
    note: '空腔木板闷响 + 劈裂脆响，摧毁为多米诺式木板断裂哗啦',
  },
  'ice-wall': {
    hitDuration: 0.34,
    hitPeak: 0.82,
    hitToneHz: 2100,
    destroyDuration: 0.95,
    destroyPeak: 0.9,
    destroyLowHz: 190,
    destroySubHz: 95,
    note: '玻璃质高模态脆鸣 + 冰晶崩裂瞬态，摧毁为高频碎冰瀑布',
  },
  sandbag: {
    hitDuration: 0.28,
    hitPeak: 0.72,
    hitToneHz: 92,
    destroyDuration: 0.95,
    destroyPeak: 0.84,
    destroyLowHz: 84,
    destroySubHz: 48,
    note: '软体吸能闷响（无金属余振），摧毁为三连塌落闷响 + 沙粒倾泻',
  },
  brick: {
    hitDuration: 0.42,
    hitPeak: 0.84,
    hitToneHz: 230,
    destroyDuration: 1.4,
    destroyPeak: 0.9,
    destroyLowHz: 104,
    destroySubHz: 52,
    note: '硬壳脆裂 + 砖砌中频闷响 + 灰尘碎屑，摧毁为碎砖滚落与低余震',
  },
  steel: {
    hitDuration: 0.55,
    hitPeak: 0.86,
    hitToneHz: 520,
    destroyDuration: 1.8,
    destroyPeak: 0.93,
    destroyLowHz: 88,
    destroySubHz: 42,
    note: '非谐波金属模态「哐—」长余振，摧毁为钢板爆破撕裂下滑音与坠落',
  },
  rock: {
    hitDuration: 0.5,
    hitPeak: 0.86,
    hitToneHz: 118,
    destroyDuration: 2.3,
    destroyPeak: 0.94,
    destroyLowHz: 62,
    destroySubHz: 28,
    note: '粗粝石面闷击 + 次低频体感，摧毁为山体崩裂、巨石滚落与长余震',
  },
  bastion: {
    hitDuration: 0.6,
    hitPeak: 0.88,
    hitToneHz: 96,
    destroyDuration: 2.6,
    destroyPeak: 0.95,
    destroyLowHz: 70,
    destroySubHz: 24,
    note: '最深混凝土闷爆 + 钢筋低鸣，摧毁为板裂、二次内爆与长时低频余震',
  },
});

function buildWallAudioProfiles(): Record<WallMaterialKey, WallAudioProfile> {
  const out = {} as Record<WallMaterialKey, WallAudioProfile>;
  const maxLog = Math.log(12000 / 75);
  for (const key of WALL_MATERIAL_ORDER) {
    const spec = WALL_SPECS.find((s) => s.key === key);
    if (!spec) throw new Error(`墙体声学画像缺少墙体规格：${key}`);
    const tune = PROFILE_TUNING[key];
    out[key] = Object.freeze({
      ...tune,
      key,
      wallId: spec.id,
      label: spec.name,
      defense: spec.defense,
      hp: spec.hp,
      hardness: Math.min(1, Math.max(0, spec.defense / 200)),
      mass: Math.min(1, Math.max(0, Math.log(spec.hp / 75) / maxLog)),
    });
  }
  return out;
}

export const WALL_AUDIO_PROFILES: Readonly<Record<WallMaterialKey, WallAudioProfile>> = Object.freeze(
  buildWallAudioProfiles(),
);

export const WALL_AUDIO_PROFILE_LIST: readonly WallAudioProfile[] = WALL_MATERIAL_ORDER.map(
  (key) => WALL_AUDIO_PROFILES[key],
);

const SPEC_BY_ID = new Map<number, WallSpec>(WALL_SPECS.map((s) => [s.id, s]));

/** 墙体数值 ID → 材质键（未知 ID 返回 null，不落回岩石） */
export function wallMaterialKeyOf(wallId: number): WallMaterialKey | null {
  const spec = SPEC_BY_ID.get(wallId);
  if (!spec) return null;
  return (WALL_MATERIAL_ORDER as readonly string[]).includes(spec.key) ? (spec.key as WallMaterialKey) : null;
}

/** 按墙体数值 ID 取声学画像；未知 ID 返回 null */
export function getWallAudioProfile(wallId: number): WallAudioProfile | null {
  const key = wallMaterialKeyOf(wallId);
  return key ? WALL_AUDIO_PROFILES[key] : null;
}

/** 按墙体数值 ID 取声学画像；未知 ID 回退砖石墙（保证播放不崩溃） */
export function wallAudioProfileOf(wallId: number): WallAudioProfile {
  return getWallAudioProfile(wallId) ?? WALL_AUDIO_PROFILES.brick;
}

export interface WeaponImpactProfile {
  readonly key: WeaponKind;
  readonly label: string;
  /** 归一化威力（sqrt(单发伤害 / 520)）：机枪 0.20 / 轻炮 0.43 / 标准炮 0.68 / 重炮 1.00 */
  readonly power: number;
  /** 时长倍率（相对材质基准时长） */
  readonly durationScale: number;
  /** 撞击瞬态中心频率（Hz） */
  readonly transientHz: number;
  /** 低频下潜起点（Hz） */
  readonly lowHz: number;
  /** 碎屑 / 二次崩落量倍率 */
  readonly crackle: number;
  /** 游戏内默认播放增益 */
  readonly gain: number;
}

export const WALL_WEAPON_IMPACT: Readonly<Record<WeaponKind, WeaponImpactProfile>> = Object.freeze({
  'machine-gun': {
    key: 'machine-gun',
    label: WEAPON_CATALOG['machine-gun'].name,
    power: Math.sqrt(WEAPON_CATALOG['machine-gun'].damage / WEAPON_CATALOG['heavy-cannon'].damage),
    durationScale: 0.42,
    transientHz: 3300,
    lowHz: 150,
    crackle: 0.15,
    gain: 0.42,
  },
  'light-cannon': {
    key: 'light-cannon',
    label: WEAPON_CATALOG['light-cannon'].name,
    power: Math.sqrt(WEAPON_CATALOG['light-cannon'].damage / WEAPON_CATALOG['heavy-cannon'].damage),
    durationScale: 0.7,
    transientHz: 2500,
    lowHz: 125,
    crackle: 0.4,
    gain: 0.58,
  },
  'standard-cannon': {
    key: 'standard-cannon',
    label: WEAPON_CATALOG['standard-cannon'].name,
    power: Math.sqrt(WEAPON_CATALOG['standard-cannon'].damage / WEAPON_CATALOG['heavy-cannon'].damage),
    durationScale: 1,
    transientHz: 1900,
    lowHz: 98,
    crackle: 0.75,
    gain: 0.74,
  },
  'heavy-cannon': {
    key: 'heavy-cannon',
    label: WEAPON_CATALOG['heavy-cannon'].name,
    power: Math.sqrt(WEAPON_CATALOG['heavy-cannon'].damage / WEAPON_CATALOG['heavy-cannon'].damage),
    durationScale: 1.45,
    transientHz: 1300,
    lowHz: 64,
    crackle: 1,
    gain: 0.9,
  },
});

export const WALL_AUDIO_BRIEF = Object.freeze({
  title: '墙体受击与摧毁音效',
  style: '精密沙盘 (Precision Sandbox)：按材质区分受击质感与塌毁形态，与武器 / 炮塔 / 基地音效同源',
  rule: '7 种墙体全部可破坏、无免疫：受击声 = 材质层 + 武器口径层；摧毁声按材质呈现塌毁形态与耐久重量',
  sampleRate: WALL_AUDIO_SAMPLE_RATE,
  materials: WALL_MATERIAL_ORDER.map((key) => {
    const p = WALL_AUDIO_PROFILES[key];
    return {
      key,
      wallId: p.wallId,
      label: p.label,
      defense: p.defense,
      hp: p.hp,
      hitDuration: p.hitDuration,
      destroyDuration: p.destroyDuration,
      note: p.note,
    };
  }),
});

/* ───────────────────────── 弹道结算 → 受击音效输入 ───────────────────────── */

export interface WallHitAudioClassification {
  readonly wallId: number;
  readonly material: WallMaterialKey;
  readonly weaponId: WeaponKind;
  readonly weaponLabel: string;
  /** 0 距离 / 给定距离按 evaluateHit 结算的实际伤害 */
  readonly damage: number;
  readonly penetrated: boolean;
  readonly blocked: boolean;
  readonly penetrationRatio: number;
  /** 伤害占武器满伤比例（0–1） */
  readonly damageRatio: number;
  /** 受击强度（0 = 未击穿 / 跳弹；0.5–1 为有效命中） */
  readonly strength: number;
}

/** 用真实弹道公式把「墙体 + 武器 + 距离」映射成受击音效输入 */
export function classifyWallHitAudio(
  wallId: number,
  weaponId: WeaponKind,
  distance = 0,
): WallHitAudioClassification {
  const profile = wallAudioProfileOf(wallId);
  const weapon = getWeaponSpec(weaponId);
  const hit = evaluateHit(weapon, profile.defense, { distance });
  const damage = Number.isFinite(hit.damage) ? Math.max(0, hit.damage) : 0;
  const damageRatio = weapon.damage > 0 ? clamp(damage / weapon.damage, 0, 1) : 0;
  const strength = damage <= 0 ? 0 : clamp(0.5 + 0.5 * Math.sqrt(damageRatio), 0.5, 1);
  return {
    wallId: profile.wallId,
    material: profile.key,
    weaponId,
    weaponLabel: weapon.name,
    damage,
    penetrated: hit.penetrated,
    blocked: hit.blocked,
    penetrationRatio: hit.penetrationRatio,
    damageRatio,
    strength,
  };
}

/* ───────────────────────── 时长与素材索引 ───────────────────────── */

export type WallAudioClipKind = 'hit' | 'destroy';

/** 某墙体被某武器命中时的受击声时长（秒） */
export function wallHitDuration(wallId: number, weaponId: WeaponKind): number {
  const profile = wallAudioProfileOf(wallId);
  return clamp(profile.hitDuration * WALL_WEAPON_IMPACT[weaponId].durationScale, 0.12, 1.1);
}

/** 某墙体被摧毁时的摧毁声时长（秒） */
export function wallDestroyDuration(wallId: number): number {
  return wallAudioProfileOf(wallId).destroyDuration;
}

export interface WallBakedClipInfo {
  readonly id: string;
  readonly kind: WallAudioClipKind;
  readonly wallId: number;
  readonly wallKey: WallMaterialKey;
  readonly weaponId: WeaponKind | null;
  readonly label: string;
  readonly file: string;
  readonly drivenBy: string;
  readonly note: string;
}

export function wallClipId(kind: WallAudioClipKind, wallKey: WallMaterialKey, weaponId?: WeaponKind | null): string {
  return kind === 'hit' ? `${wallKey}-hit-${weaponId ?? 'standard-cannon'}` : `${wallKey}-destroy`;
}

function buildBakedClips(): WallBakedClipInfo[] {
  const out: WallBakedClipInfo[] = [];
  for (const key of WALL_MATERIAL_ORDER) {
    const profile = WALL_AUDIO_PROFILES[key];
    for (const weaponId of WALL_WEAPON_ORDER) {
      const weapon = getWeaponSpec(weaponId);
      const duration = clamp(profile.hitDuration * WALL_WEAPON_IMPACT[weaponId].durationScale, 0.12, 1.1);
      out.push({
        id: wallClipId('hit', key, weaponId),
        kind: 'hit',
        wallId: profile.wallId,
        wallKey: key,
        weaponId,
        label: `${profile.label} · 受击（${weapon.name}）`,
        file: `${key}-hit-${weaponId}.wav`,
        drivenBy: `WALL_SPECS ${key}（DEF ${profile.defense} / HP ${profile.hp}）× ${weapon.name}（单发 ${weapon.damage} / 穿深 ${weapon.penetration}）`,
        note: `${profile.note}；受击时长 ${duration.toFixed(2)}s`,
      });
    }
    out.push({
      id: wallClipId('destroy', key),
      kind: 'destroy',
      wallId: profile.wallId,
      wallKey: key,
      weaponId: null,
      label: `${profile.label} · 被摧毁`,
      file: `${key}-destroy.wav`,
      drivenBy: `WALL_SPECS ${key} HP ${profile.hp} 归零`,
      note: `${profile.note}；摧毁时长 ${profile.destroyDuration.toFixed(2)}s`,
    });
  }
  return out;
}

/** 烘焙素材清单（7 材质 × 4 武器受击 + 7 材质摧毁 = 35 个） */
export const WALL_BAKED_CLIPS: readonly WallBakedClipInfo[] = buildBakedClips();

/* ───────────────────────── 受击渲染 ───────────────────────── */

export interface WallHitRenderOptions {
  readonly wallId: number;
  /** 命中武器，缺省按标准炮 */
  readonly weaponId?: WeaponKind;
  /** 本次实际伤害；缺省按 0 距离 evaluateHit 计算 */
  readonly damage?: number;
  readonly penetrated?: boolean;
  readonly blocked?: boolean;
  readonly sampleRate?: number;
  /** 同材质同武器微变化种子（默认 0，保证烘焙与播放逐采样一致） */
  readonly variantSeed?: number;
}

export interface WallDestroyRenderOptions {
  readonly wallId: number;
  readonly sampleRate?: number;
  readonly variantSeed?: number;
}

 interface HitCtx {
  readonly sr: number;
  readonly at: (sec: number) => number;
  readonly pool: FxPool;
  readonly wp: WeaponImpactProfile;
  readonly strength: number;
  readonly profile: WallAudioProfile;
  readonly seed: number;
  readonly partial: boolean;
}

const WEAPON_SEED: Readonly<Record<WeaponKind, number>> = Object.freeze({
  'machine-gun': 1,
  'light-cannon': 2,
  'standard-cannon': 3,
  'heavy-cannon': 4,
});

function paintWoodHit(c: HitCtx): void {
  const { sr, pool, at, wp, strength, profile, seed } = c;
  const f = profile.hitToneHz;
  const p = Math.max(0.2, wp.power);
  // 1. 空木箱腔体闷响
  pool.tone(0, sr, f * 1.9 * (0.8 + 0.2 * p), f * 1.1, 0.035, 0.055 + 0.03 * p, 0.55 + 0.3 * p, 0);
  pool.clank(
    0,
    sr,
    [
      { f: f * 1.05, tau: 0.09 + 0.04 * p, w: 0.55 },
      { f: f * 1.72, tau: 0.055, w: 0.36 },
      { f: f * 2.65, tau: 0.03, w: 0.22 },
    ],
    0.42 + 0.2 * p,
    0,
    seed + 11,
    0.003,
  );
  // 2. 木板劈裂脆响
  pool.noise(0, sr, 0.14, wp.transientHz * 1.05, 1.1, 0.01 + 0.008 * p, 0.34 + 0.36 * strength, 'blast', -0.05, seed + 12);
  // 3. 断板爆裂（炮类 / 重击）
  if (wp.power >= 0.4) {
    pool.noise(at(0.006), sr, 0.18, 760, 0.85, 0.045 + 0.03 * p, 0.3 + 0.32 * p, 'blast', 0.06, seed + 13);
  }
  // 4. 木屑飞散
  if (wp.crackle > 0.2) {
    const n = wp.power >= 0.65 ? 3 : 2;
    for (let i = 0; i < n; i += 1) {
      pool.clank(
        at(0.05 + i * 0.045 + (i % 2) * 0.02),
        sr,
        [
          { f: 620 + i * 170, tau: 0.02, w: 0.55 },
          { f: 1250 + i * 240, tau: 0.012, w: 0.4 },
        ],
        0.12 * (0.5 + wp.crackle * 0.6) * (1 - i * 0.18),
        i % 2 === 0 ? -0.18 : 0.2,
        seed + 20 + i,
        0.0015,
      );
    }
  }
}

function paintIceHit(c: HitCtx): void {
  const { sr, pool, at, wp, strength, profile, seed, partial } = c;
  const f = profile.hitToneHz;
  const p = Math.max(0.2, wp.power);
  // 1. 玻璃质脆鸣（高模态短余振）
  pool.clank(
    0,
    sr,
    [
      { f: f * 0.92, tau: 0.028 + 0.02 * p, w: 0.55 },
      { f: f * 1.47, tau: 0.022, w: 0.44 },
      { f: f * 2.08, tau: 0.016, w: 0.34 },
      { f: f * 2.92, tau: 0.01, w: 0.22 },
    ],
    0.45 + 0.25 * strength,
    -0.04,
    seed + 21,
    0.0015,
  );
  // 2. 冰晶崩裂瞬态
  pool.noise(
    0,
    sr,
    0.08,
    Math.min(9000, wp.transientHz * 1.5),
    1.3,
    0.005 + 0.004 * p,
    0.32 + 0.36 * strength,
    'blast',
    0.05,
    seed + 22,
  );
  // 3. 低体感敲击
  pool.tone(0, sr, 130, 82, 0.03, 0.04, 0.2 + 0.16 * p, 0);
  // 4. 碎冰飞溅
  const chips = wp.power >= 0.65 ? 4 : wp.power >= 0.4 ? 2 : 0;
  for (let i = 0; i < chips; i += 1) {
    const t = 0.03 + i * 0.032 + i * i * 0.004;
    pool.clank(
      at(t),
      sr,
      [
        { f: 2300 + i * 430, tau: 0.016, w: 0.55 },
        { f: 3600 + i * 560, tau: 0.01, w: 0.4 },
        { f: 5200 + i * 400, tau: 0.006, w: 0.25 },
      ],
      (0.22 + wp.crackle * 0.25) * (1 - i * 0.16),
      i % 2 === 0 ? 0.22 : -0.2,
      seed + 30 + i,
      0.001,
    );
  }
  // 5. 冰体内部裂纹（重击 / 未完全击穿）
  if (wp.power >= 0.65 || partial) {
    pool.noise(at(0.008), sr, 0.16, 3200, 1.0, 0.03, 0.2 + 0.2 * p, 'blast', 0, seed + 25);
  }
}

function paintSandbagHit(c: HitCtx): void {
  const { sr, pool, at, wp, strength, profile, seed } = c;
  const f = profile.hitToneHz;
  const p = Math.max(0.2, wp.power);
  // 1. 软体闷响（无余振）
  pool.tone(0, sr, f * 1.35, f * 0.62, 0.045, 0.075 + 0.04 * p, 0.7 + 0.25 * p, 0);
  // 2. 麻布 / 沙土吸能噪声
  pool.noise(0, sr, 0.14, 330 + 30 * p, 0.7, 0.04 + 0.025 * p, 0.34 + 0.3 * strength, 'blast', 0, seed + 31);
  // 3. 炮类：沙粒震落 + 袋体挤压
  if (wp.power >= 0.4) {
    pool.noise(at(0.045), sr, 0.16, 1900, 0.9, 0.035, 0.1 + 0.12 * p, 'blast', 0.06, seed + 32);
    pool.clank(
      0,
      sr,
      [
        { f: 148, tau: 0.06, w: 0.5 },
        { f: 262, tau: 0.04, w: 0.3 },
      ],
      0.18 + 0.18 * p,
      -0.04,
      seed + 33,
      0.004,
    );
  }
}

function paintBrickHit(c: HitCtx): void {
  const { sr, pool, at, wp, strength, profile, seed } = c;
  const f = profile.hitToneHz;
  const p = Math.max(0.2, wp.power);
  // 1. 硬质砖面脆裂
  pool.noise(0, sr, 0.06, 2250, 1.2, 0.006 + 0.004 * p, 0.46 + 0.34 * strength, 'blast', 0.04, seed + 41);
  // 2. 砖体闷响 + 砖砌模态
  pool.tone(0, sr, f * 1.55, f * 0.82, 0.035, 0.05 + 0.03 * p, 0.55 + 0.28 * p, 0);
  pool.clank(
    0,
    sr,
    [
      { f, tau: 0.075, w: 0.5 },
      { f: f * 1.62, tau: 0.05, w: 0.38 },
      { f: f * 2.85, tau: 0.028, w: 0.25 },
    ],
    0.3 + 0.22 * p,
    0,
    seed + 42,
    0.0025,
  );
  // 3. 灰尘与碎屑
  pool.noise(at(0.012), sr, 0.2, 1150, 0.9, 0.05 + 0.03 * p, 0.16 + 0.2 * p, 'blast', -0.05, seed + 43);
  if (wp.power >= 0.4) {
    const chips = wp.power >= 0.65 ? 3 : 2;
    for (let i = 0; i < chips; i += 1) {
      pool.clank(
        at(0.05 + i * 0.05),
        sr,
        [
          { f: 540 + i * 130, tau: 0.02, w: 0.5 },
          { f: 1180 + i * 210, tau: 0.012, w: 0.36 },
        ],
        0.16 * (0.6 + wp.crackle * 0.5) * (1 - i * 0.2),
        i % 2 === 0 ? 0.22 : -0.2,
        seed + 50 + i,
        0.0015,
      );
    }
  }
}

function paintSteelHit(c: HitCtx): void {
  const { sr, pool, at, wp, strength, profile, seed, partial } = c;
  const f = profile.hitToneHz;
  const p = Math.max(0.2, wp.power);
  // 1. 高模态金属板撞击「哐—」
  pool.clank(
    0,
    sr,
    [
      { f: f * 0.72, tau: 0.16 + 0.06 * p, w: 0.5 },
      { f: f * 1.18, tau: 0.12 + 0.05 * p, w: 0.44 },
      { f: f * 1.93, tau: 0.085, w: 0.36 },
      { f: f * 2.86, tau: 0.05, w: 0.27 },
      { f: f * 4.35, tau: 0.028, w: 0.18 },
    ],
    0.5 + 0.3 * strength,
    -0.03,
    seed + 61,
    0.0015,
  );
  // 2. 撞击瞬态
  pool.noise(0, sr, 0.05, 2700, 1.3, 0.006, 0.34 + 0.3 * strength, 'blast', 0.05, seed + 62);
  // 3. 板面低频震体
  pool.tone(0, sr, wp.lowHz * 1.6, wp.lowHz * 0.72, 0.05, 0.08 + 0.05 * p, 0.34 + 0.4 * p, 0);
  // 4. 钢板震颤余音
  if (wp.power >= 0.4) {
    pool.noise(at(0.015), sr, 0.26, 680, 2.0, 0.1 + 0.05 * p, 0.14 + 0.16 * p, 'scrape', 0.04, seed + 63);
  }
  // 5. 重击 / 未完全击穿：板面二次闷响
  if (wp.power >= 0.65 || partial) {
    pool.clank(
      at(0.11),
      sr,
      [
        { f: f * 1.18, tau: 0.07, w: 0.6 },
        { f: f * 1.93, tau: 0.045, w: 0.42 },
      ],
      0.18 * Math.max(0.5, wp.crackle),
      0.12,
      seed + 64,
      0.001,
    );
  }
}

function paintRockHit(c: HitCtx): void {
  const { sr, pool, at, wp, strength, profile, seed } = c;
  const f = profile.hitToneHz;
  const p = Math.max(0.2, wp.power);
  // 1. 厚重岩石闷击
  pool.tone(0, sr, f * 1.55, f * 0.66, 0.05, 0.09 + 0.05 * p, 0.72 + 0.25 * p, 0);
  if (wp.power >= 0.6) pool.tone(0, sr, 54, 34, 0.18, 0.24, 0.34 + 0.3 * p, 0);
  // 2. 粗粝石面碎裂噪声
  pool.noise(0, sr, 0.1, 760 + 120 * p, 1.3, 0.02 + 0.012 * p, 0.32 + 0.3 * strength, 'blast', 0.03, seed + 71);
  // 3. 岩体模态（低沉短余振）
  pool.clank(
    0,
    sr,
    [
      { f: f * 0.9, tau: 0.075, w: 0.55 },
      { f: f * 1.48, tau: 0.05, w: 0.38 },
      { f: f * 2.25, tau: 0.03, w: 0.24 },
    ],
    0.3 + 0.24 * p,
    0,
    seed + 72,
    0.004,
  );
  // 4. 碎石滚落
  if (wp.power >= 0.4) {
    pool.noise(at(0.05), sr, 0.22, 1450, 0.85, 0.05, 0.12 + 0.14 * p, 'blast', -0.06, seed + 73);
    const chunks = wp.power >= 0.65 ? 3 : 2;
    for (let i = 0; i < chunks; i += 1) {
      pool.clank(
        at(0.07 + i * 0.055),
        sr,
        [
          { f: 190 + i * 46, tau: 0.028, w: 0.55 },
          { f: 430 + i * 90, tau: 0.018, w: 0.38 },
        ],
        0.12 * wp.crackle * (1 - i * 0.2),
        i % 2 ? 0.2 : -0.18,
        seed + 80 + i,
        0.002,
      );
    }
  }
}

function paintBastionHit(c: HitCtx): void {
  const { sr, pool, at, wp, strength, profile, seed } = c;
  const f = profile.hitToneHz;
  const p = Math.max(0.2, wp.power);
  // 1. 重型混凝土闷爆
  pool.tone(0, sr, f * 1.35, f * 0.58, 0.06, 0.12 + 0.06 * p, 0.78 + 0.2 * p, 0);
  if (wp.power >= 0.4) pool.tone(0, sr, 46, 28, 0.2, 0.28, 0.3 + 0.32 * p, 0);
  // 2. 混凝土硬壳脆裂
  pool.noise(0, sr, 0.055, 1780, 1.25, 0.006 + 0.004 * p, 0.42 + 0.3 * strength, 'blast', 0.03, seed + 91);
  // 3. 钢筋 / 金属内衬低鸣
  pool.clank(
    0,
    sr,
    [
      { f: f * 4.2, tau: 0.11, w: 0.45 },
      { f: f * 7.4, tau: 0.07, w: 0.34 },
      { f: f * 11.1, tau: 0.04, w: 0.22 },
    ],
    0.2 + 0.2 * p,
    0,
    seed + 92,
    0.002,
  );
  // 4. 混凝土内部碎裂 + 灰屑
  pool.clank(
    0,
    sr,
    [
      { f: f * 1.02, tau: 0.09, w: 0.5 },
      { f: f * 1.9, tau: 0.055, w: 0.36 },
    ],
    0.26 + 0.2 * p,
    0,
    seed + 93,
    0.004,
  );
  pool.noise(at(0.02), sr, 0.22, 520, 0.8, 0.06 + 0.03 * p, 0.15 + 0.16 * p, 'scrape', -0.04, seed + 94);
  if (wp.power >= 0.65) {
    for (let i = 0; i < 3; i += 1) {
      pool.clank(
        at(0.08 + i * 0.055),
        sr,
        [
          { f: 300 + i * 70, tau: 0.024, w: 0.52 },
          { f: 720 + i * 140, tau: 0.015, w: 0.36 },
        ],
        0.11 * wp.crackle * (1 - i * 0.2),
        i % 2 ? 0.2 : -0.18,
        seed + 100 + i,
        0.0015,
      );
    }
  }
}

const HIT_PAINTERS: Readonly<Record<WallMaterialKey, (c: HitCtx) => void>> = Object.freeze({
  wood: paintWoodHit,
  'ice-wall': paintIceHit,
  sandbag: paintSandbagHit,
  brick: paintBrickHit,
  steel: paintSteelHit,
  rock: paintRockHit,
  bastion: paintBastionHit,
});

/** 未击穿 / 0 伤害的短促跳弹（保留材质表层辨识度，但无贯穿低频） */
function renderWallSoftHit(sr: number, profile: WallAudioProfile, wp: WeaponImpactProfile, variantSeed: number): RenderedWallAudio {
  const duration = 0.14;
  const pool = new FxPool();
  const seed = profile.wallId * 131 + WEAPON_SEED[wp.key] * 17 + variantSeed * 7 + 500;
  const bright = profile.key === 'ice-wall' || profile.key === 'steel' ? 1.25 : 0.85;
  pool.noise(0, sr, 0.05, Math.min(9000, wp.transientHz * bright), 1.25, 0.006, 0.45, 'blast', 0, seed + 1);
  pool.tone(0, sr, profile.hitToneHz * 1.6, profile.hitToneHz * 0.9, 0.02, 0.03, 0.28, 0);
  pool.clank(
    0,
    sr,
    [
      { f: profile.hitToneHz, tau: 0.025, w: 0.5 },
      { f: profile.hitToneHz * 1.9, tau: 0.016, w: 0.34 },
    ],
    0.34,
    0,
    seed + 2,
    0.0015,
  );
  return normalizeWallAudio(renderPool(pool, duration, sr), 0.55, 0.0005, 0.03);
}

/** 墙体受击声：材质层（7 种）× 武器口径层（4 种）× 伤害强度缩放 */
export function renderWallHitClip(options: WallHitRenderOptions): RenderedWallAudio {
  const sr = options.sampleRate ?? WALL_AUDIO_SAMPLE_RATE;
  const profile = wallAudioProfileOf(options.wallId);
  const weaponId = options.weaponId ?? 'standard-cannon';
  const wp = WALL_WEAPON_IMPACT[weaponId];
  const weapon = getWeaponSpec(weaponId);
  const cls = classifyWallHitAudio(profile.wallId, weaponId, 0);
  const damage = options.damage ?? cls.damage;
  const blocked = options.blocked ?? damage <= 0;
  const penetrated = options.penetrated ?? damage >= weapon.damage - 1e-9;
  const variantSeed = options.variantSeed ?? 0;

  if (blocked || damage <= 0) {
    return renderWallSoftHit(sr, profile, wp, variantSeed);
  }

  const damageRatio = weapon.damage > 0 ? clamp(damage / weapon.damage, 0, 1) : 0;
  const strength = clamp(0.5 + 0.5 * Math.sqrt(damageRatio), 0.5, 1);
  const duration = clamp(profile.hitDuration * wp.durationScale, 0.12, 1.1);
  const pool = new FxPool();
  const ctx: HitCtx = {
    sr,
    at: (sec) => Math.round(sec * sr),
    pool,
    wp,
    strength,
    profile,
    seed: profile.wallId * 131 + WEAPON_SEED[weaponId] * 17 + variantSeed * 7,
    partial: !penetrated,
  };
  HIT_PAINTERS[profile.key](ctx);
  const audio = renderPool(pool, duration, sr);
  return normalizeWallAudio(audio, profile.hitPeak, 0.0005, Math.min(0.06, duration * 0.25));
}

/* ───────────────────────── 摧毁渲染 ───────────────────────── */

interface DebrisOptions {
  readonly count: number;
  readonly start: number;
  readonly end: number;
  readonly seed: number;
  readonly f0: number;
  readonly fSpread: number;
  readonly amp: number;
  readonly tau: number;
  readonly bright: number;
  readonly panSpread?: number;
}

/** 左右对置的扬尘噪声床（两层独立噪声分别偏向左右，为塌毁声提供立体声宽度） */
function stereoDust(
  pool: FxPool,
  at: (sec: number) => number,
  sr: number,
  seed: number,
  start: number,
  duration: number,
  freq: number,
  amp: number,
): void {
  pool.noise(at(start), sr, duration, freq, 0.8, duration * 0.35, amp, 'hiss', -0.48, seed + 1);
  pool.noise(at(start + 0.02), sr, duration * 0.92, freq * 1.18, 0.85, duration * 0.32, amp * 0.9, 'hiss', 0.48, seed + 2);
}

/** 错落坠落的碎块敲击序列（左右声像交替拉开立体层次） */
function debrisKnocks(
  pool: FxPool,
  at: (sec: number) => number,
  sr: number,
  opts: DebrisOptions,
): void {
  const rng = mulberry32(opts.seed);
  for (let i = 0; i < opts.count; i += 1) {
    const u = opts.count > 1 ? i / (opts.count - 1) : 0;
    const t = lerp(opts.start, opts.end, clamp((i + rng() * 0.55) / opts.count, 0, 1));
    const f = opts.f0 * (1 + (rng() * 2 - 1) * opts.fSpread);
    const amp = opts.amp * (1 - 0.62 * u) * (0.72 + rng() * 0.4);
    const pan = (rng() * 2 - 1) * (opts.panSpread ?? 0.55);
    const tau = opts.tau * (0.75 + rng() * 0.6);
    pool.clank(
      at(t),
      sr,
      [
        { f, tau, w: 0.55 },
        { f: f * (1.9 + opts.bright * 0.5), tau: tau * 0.6, w: 0.38 },
        { f: f * (3.3 + opts.bright * 0.9), tau: tau * 0.32, w: 0.22 },
      ],
      amp,
      pan,
      opts.seed + 31 + i,
      0.002,
    );
  }
}

interface DestroyCtx {
  readonly sr: number;
  readonly at: (sec: number) => number;
  readonly pool: FxPool;
  readonly profile: WallAudioProfile;
  readonly seed: number;
}

function paintWoodDestroy(c: DestroyCtx): void {
  const { sr, at, pool, profile, seed } = c;
  const f = profile.destroyLowHz;
  // 1. 首裂 + 箱体炸开（左右错开声像拉开宽度）
  pool.noise(0, sr, 0.09, 1700, 1.15, 0.014, 0.6, 'blast', 0, seed + 1);
  pool.tone(0, sr, f * 1.25, f * 0.52, 0.06, 0.1, 0.72, 0);
  pool.noise(at(0.012), sr, 0.32, 840, 0.8, 0.09, 0.5, 'blast', -0.24, seed + 2);
  // 2. 木板多米诺式断裂哗啦
  debrisKnocks(pool, at, sr, {
    count: 7,
    start: 0.055,
    end: 0.56,
    seed: seed + 10,
    f0: 300,
    fSpread: 0.55,
    amp: 0.42,
    tau: 0.05,
    bright: 0.8,
    panSpread: 0.62,
  });
  // 3. 木刺碎屑尾音（左右两层轻微错相）
  pool.noise(at(0.16), sr, 0.55, 2600, 0.8, 0.24, 0.2, 'hiss', 0.28, seed + 3);
  stereoDust(pool, at, sr, seed + 40, 0.1, 0.68, 2400, 0.2);
}

function paintIceDestroy(c: DestroyCtx): void {
  const { sr, at, pool, seed } = c;
  // 1. 冰面整体爆裂
  pool.noise(0, sr, 0.09, 4300, 1.15, 0.014, 0.6, 'blast', 0, seed + 1);
  pool.clank(
    0,
    sr,
    [
      { f: 1850, tau: 0.09, w: 0.5 },
      { f: 2780, tau: 0.07, w: 0.42 },
      { f: 3950, tau: 0.05, w: 0.34 },
      { f: 5400, tau: 0.03, w: 0.24 },
    ],
    0.55,
    0,
    seed + 2,
    0.0015,
  );
  pool.tone(0, sr, 170, 78, 0.04, 0.07, 0.34, 0);
  // 2. 碎冰瀑布（高频随机声像）
  debrisKnocks(pool, at, sr, {
    count: 12,
    start: 0.04,
    end: 0.74,
    seed: seed + 10,
    f0: 2900,
    fSpread: 0.42,
    amp: 0.3,
    tau: 0.02,
    bright: 0.95,
    panSpread: 0.65,
  });
  // 3. 冰尘与细碎冰晶（左右对置冰晶尘床）
  pool.noise(at(0.08), sr, 0.6, 6500, 0.9, 0.2, 0.13, 'hiss', -0.04, seed + 3);
  stereoDust(pool, at, sr, seed + 40, 0.05, 0.8, 4800, 0.19);
}

function paintSandbagDestroy(c: DestroyCtx): void {
  const { sr, at, pool, profile, seed } = c;
  const f = profile.destroyLowHz;
  // 1. 三连塌落闷响
  pool.tone(0, sr, f * 1.14, f * 0.5, 0.08, 0.16, 0.8, 0);
  pool.tone(at(0.11), sr, f * 0.98, f * 0.45, 0.08, 0.15, 0.62, -0.15);
  pool.tone(at(0.24), sr, f * 0.88, f * 0.4, 0.09, 0.17, 0.5, 0.15);
  pool.noise(0, sr, 0.22, 300, 0.7, 0.07, 0.42, 'blast', 0, seed + 1);
  pool.noise(at(0.1), sr, 0.24, 340, 0.7, 0.08, 0.34, 'blast', -0.1, seed + 2);
  // 2. 麻布 / 沙袋体挤压
  pool.clank(
    at(0.02),
    sr,
    [
      { f: 150, tau: 0.09, w: 0.5 },
      { f: 260, tau: 0.06, w: 0.3 },
    ],
    0.24,
    0.08,
    seed + 4,
    0.004,
  );
  // 3. 沙粒倾泻（带通缓慢下移）
  pool.noise(at(0.16), sr, 0.72, 1150, 0.75, 0.2, 0.23, 'hiss', 0.03, seed + 3, 480);
  stereoDust(pool, at, sr, seed + 40, 0.14, 0.76, 900, 0.24);
}

function paintBrickDestroy(c: DestroyCtx): void {
  const { sr, at, pool, profile, seed } = c;
  const f = profile.destroyLowHz;
  // 1. 墙体首裂与低冲击
  pool.noise(0, sr, 0.1, 1900, 1.15, 0.02, 0.62, 'blast', 0, seed + 1);
  pool.tone(0, sr, f * 1.27, f * 0.56, 0.07, 0.16, 0.8, 0);
  pool.clank(
    0,
    sr,
    [
      { f: 210, tau: 0.12, w: 0.5 },
      { f: 360, tau: 0.08, w: 0.38 },
      { f: 640, tau: 0.05, w: 0.26 },
      { f: 1080, tau: 0.03, w: 0.16 },
    ],
    0.5,
    0,
    seed + 2,
    0.003,
  );
  pool.noise(at(0.02), sr, 0.4, 900, 0.8, 0.12, 0.3, 'blast', 0.05, seed + 4);
  // 2. 碎砖坍落
  debrisKnocks(pool, at, sr, {
    count: 9,
    start: 0.08,
    end: 1.06,
    seed: seed + 10,
    f0: 330,
    fSpread: 0.55,
    amp: 0.34,
    tau: 0.05,
    bright: 0.55,
    panSpread: 0.58,
  });
  // 3. 灰尘尾音 + 低余震（左右对置尘床）
  pool.noise(at(0.25), sr, 0.9, 720, 0.75, 0.28, 0.2, 'hiss', -0.03, seed + 3, 300);
  stereoDust(pool, at, sr, seed + 40, 0.2, 1.05, 780, 0.24);
  pool.tone(at(0.5), sr, 54, 30, 0.35, 0.45, 0.36, 0);
}

function paintSteelDestroy(c: DestroyCtx): void {
  const { sr, at, pool, profile, seed } = c;
  const f = profile.destroyLowHz;
  // 1. 钢板撕裂爆口
  pool.tone(0, sr, f * 1.18, f * 0.45, 0.18, 0.22, 0.95, 0);
  pool.noise(0, sr, 0.2, 390, 0.9, 0.07, 0.7, 'blast', 0, seed + 1);
  pool.noise(0, sr, 0.06, 2700, 1.2, 0.008, 0.5, 'blast', 0.05, seed + 2);
  // 2. 整块钢板模态
  pool.clank(
    0,
    sr,
    [
      { f: 145, tau: 0.38, w: 0.5 },
      { f: 264, tau: 0.3, w: 0.44 },
      { f: 445, tau: 0.22, w: 0.36 },
      { f: 720, tau: 0.16, w: 0.28 },
      { f: 1180, tau: 0.1, w: 0.2 },
    ],
    0.64,
    0,
    seed + 3,
    0.003,
  );
  // 3. 金属撕扯下滑音 + 钢板刮擦
  pool.beep(at(0.03), sr, 520, 185, 0.9, 0.16, -0.05, {
    attack: 0.02,
    release: 0.35,
    decayTau: 0.75,
    harmonic2: 0.4,
    harmonic3: 0.14,
  });
  pool.noise(at(0.08), sr, 0.85, 540, 1.6, 0.2, 0.26, 'scrape', 0.06, seed + 4, 210);
  // 4. 坠落钢板残片
  debrisKnocks(pool, at, sr, {
    count: 5,
    start: 0.3,
    end: 1.45,
    seed: seed + 10,
    f0: 520,
    fSpread: 0.5,
    amp: 0.26,
    tau: 0.09,
    bright: 0.8,
    panSpread: 0.6,
  });
  // 5. 残响 + 左右扬尘床
  stereoDust(pool, at, sr, seed + 40, 0.15, 1.4, 620, 0.2);
  pool.tone(at(1.0), sr, 42, 30, 0.3, 0.5, 0.34, 0);
}

function paintRockDestroy(c: DestroyCtx): void {
  const { sr, at, pool, profile, seed } = c;
  const f = profile.destroyLowHz;
  // 1. 山体崩裂
  pool.tone(0, sr, f * 1.16, f * 0.48, 0.35, 0.5, 0.95, 0);
  pool.noise(0, sr, 0.28, 420, 0.9, 0.09, 0.66, 'blast', 0, seed + 1);
  pool.noise(0, sr, 0.08, 1450, 1.2, 0.012, 0.4, 'blast', 0.04, seed + 2);
  pool.clank(
    0,
    sr,
    [
      { f: 68, tau: 0.4, w: 0.55 },
      { f: 112, tau: 0.3, w: 0.45 },
      { f: 188, tau: 0.18, w: 0.32 },
      { f: 310, tau: 0.1, w: 0.22 },
    ],
    0.58,
    0,
    seed + 3,
    0.004,
  );
  // 2. 巨石逐次滚落（每次带低体感）
  const boulders: ReadonlyArray<readonly [number, number, number]> = [
    [0.16, -0.34, 0.5],
    [0.42, 0.3, 0.44],
    [0.68, -0.18, 0.4],
    [0.98, 0.4, 0.34],
    [1.32, -0.28, 0.28],
    [1.66, 0.16, 0.22],
  ];
  for (let i = 0; i < boulders.length; i += 1) {
    const [t, pan, amp] = boulders[i];
    pool.tone(at(t), sr, f * 1.12, f * 0.5, 0.14, 0.17, amp, pan);
    pool.clank(
      at(t),
      sr,
      [
        { f: 78 + i * 11, tau: 0.16, w: 0.55 },
        { f: 164 + i * 21, tau: 0.1, w: 0.4 },
        { f: 336 + i * 34, tau: 0.055, w: 0.28 },
      ],
      amp * 0.8,
      pan,
      seed + 20 + i,
      0.004,
    );
    pool.noise(at(t), sr, 0.24, 620 + i * 60, 0.9, 0.06, amp * 0.36, 'blast', pan * 0.8, seed + 30 + i);
  }
  // 3. 砂石碎屑噪声床 + 长低频余震（左右对置山尘床）
  pool.noise(at(0.2), sr, 1.8, 720, 0.7, 0.7, 0.27, 'hiss', 0, seed + 4, 210);
  stereoDust(pool, at, sr, seed + 40, 0.2, 1.85, 520, 0.24);
  pool.tone(at(0.75), sr, 44, 26, 0.5, 0.85, 0.42, 0);
  pool.noise(at(0.1), sr, 2.0, 95, 0.6, 0.8, 0.3, 'blast', 0, seed + 5);
  // 4. 收尾落石
  pool.clank(
    at(1.92),
    sr,
    [
      { f: 150, tau: 0.04, w: 0.55 },
      { f: 320, tau: 0.025, w: 0.4 },
    ],
    0.14,
    0.15,
    seed + 6,
    0.002,
  );
}

function paintBastionDestroy(c: DestroyCtx): void {
  const { sr, at, pool, profile, seed } = c;
  const f = profile.destroyLowHz;
  // 1. 深埋爆裂：主低频 + 次低频下潜 + 混凝土壳裂
  pool.tone(0, sr, f * 1.11, f * 0.37, 0.42, 0.58, 1, 0);
  pool.tone(0, sr, 46, 22, 0.3, 0.8, 0.5, 0);
  pool.noise(0, sr, 0.4, 340, 0.85, 0.12, 0.68, 'blast', 0, seed + 1);
  pool.noise(0, sr, 0.07, 1650, 1.25, 0.01, 0.44, 'blast', 0.04, seed + 2);
  // 2. 混凝土板模态 + 钢筋金属低鸣
  pool.clank(
    0,
    sr,
    [
      { f: 52, tau: 0.5, w: 0.52 },
      { f: 94, tau: 0.34, w: 0.44 },
      { f: 168, tau: 0.2, w: 0.34 },
      { f: 312, tau: 0.12, w: 0.24 },
    ],
    0.62,
    0,
    seed + 3,
    0.005,
  );
  pool.clank(
    at(0.04),
    sr,
    [
      { f: 318, tau: 0.3, w: 0.44 },
      { f: 586, tau: 0.22, w: 0.34 },
      { f: 972, tau: 0.14, w: 0.26 },
      { f: 1540, tau: 0.08, w: 0.18 },
    ],
    0.3,
    0,
    seed + 4,
    0.002,
  );
  // 3. 钢筋呻吟下滑
  pool.beep(at(0.1), sr, 360, 92, 1.2, 0.17, -0.06, {
    attack: 0.03,
    release: 0.5,
    decayTau: 1,
    harmonic2: 0.45,
    harmonic3: 0.2,
  });
  // 4. 二次内部垮塌
  pool.tone(at(0.5), sr, 70, 34, 0.2, 0.3, 0.5, 0.2);
  pool.noise(at(0.5), sr, 0.5, 260, 0.8, 0.16, 0.44, 'blast', 0.18, seed + 5);
  // 5. 混凝土块坠落
  debrisKnocks(pool, at, sr, {
    count: 7,
    start: 0.22,
    end: 2.0,
    seed: seed + 10,
    f0: 195,
    fSpread: 0.5,
    amp: 0.3,
    tau: 0.055,
    bright: 0.45,
    panSpread: 0.6,
  });
  // 6. 粉尘与低频余震床（左右对置尘床）
  pool.noise(at(0.3), sr, 1.9, 640, 0.7, 0.85, 0.24, 'hiss', 0, seed + 6, 220);
  stereoDust(pool, at, sr, seed + 40, 0.25, 2.05, 480, 0.25);
  pool.tone(at(1.1), sr, 40, 24, 0.5, 0.95, 0.42, 0);
  pool.noise(at(0.8), sr, 1.5, 80, 0.55, 0.9, 0.3, 'blast', 0, seed + 7);
  // 7. 收尾落定
  pool.clank(
    at(2.18),
    sr,
    [
      { f: 132, tau: 0.05, w: 0.55 },
      { f: 288, tau: 0.032, w: 0.4 },
    ],
    0.15,
    -0.12,
    seed + 8,
    0.002,
  );
}

const DESTROY_PAINTERS: Readonly<Record<WallMaterialKey, (c: DestroyCtx) => void>> = Object.freeze({
  wood: paintWoodDestroy,
  'ice-wall': paintIceDestroy,
  sandbag: paintSandbagDestroy,
  brick: paintBrickDestroy,
  steel: paintSteelDestroy,
  rock: paintRockDestroy,
  bastion: paintBastionDestroy,
});

/** 墙体摧毁声：按材质呈现塌毁形态与耐久重量（时长 0.85–2.6s） */
export function renderWallDestroyClip(options: WallDestroyRenderOptions): RenderedWallAudio {
  const sr = options.sampleRate ?? WALL_AUDIO_SAMPLE_RATE;
  const profile = wallAudioProfileOf(options.wallId);
  const duration = profile.destroyDuration;
  const pool = new FxPool();
  const ctx: DestroyCtx = {
    sr,
    at: (sec) => Math.round(sec * sr),
    pool,
    profile,
    seed: profile.wallId * 271 + (options.variantSeed ?? 0) * 13,
  };
  DESTROY_PAINTERS[profile.key](ctx);
  const audio = renderPool(pool, duration, sr);
  return normalizeWallAudio(audio, profile.destroyPeak, 0.0005, Math.min(0.35, duration * 0.18));
}

/* ───────────────────────── 统一渲染入口 ───────────────────────── */

export interface WallClipRenderOptions extends WallHitRenderOptions {
  readonly wallId: number;
}

/** 按素材类型渲染墙体音效（实时播放、烘焙与测试共用同一入口） */
export function renderWallClip(kind: WallAudioClipKind, options: WallClipRenderOptions): RenderedWallAudio {
  if (kind === 'hit') return renderWallHitClip(options);
  return renderWallDestroyClip(options);
}

/* ───────────────────────── 基础 DSP 原语（自包含，零外部依赖） ───────────────────────── */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  private readonly sr: number;

  constructor(sr: number, type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number) {
    this.sr = sr;
    this.set(type, freq, q);
  }

  set(type: 'lowpass' | 'highpass' | 'bandpass', freq: number, q: number): void {
    const f = clamp(freq, 20, this.sr * 0.44);
    const w0 = (2 * Math.PI * f) / this.sr;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.05, q));
    const a0 = 1 + alpha;
    if (type === 'lowpass') {
      this.b0 = (1 - cos) / 2 / a0;
      this.b1 = (1 - cos) / a0;
      this.b2 = this.b0;
    } else if (type === 'highpass') {
      this.b0 = (1 + cos) / 2 / a0;
      this.b1 = -(1 + cos) / a0;
      this.b2 = this.b0;
    } else {
      this.b0 = alpha / a0;
      this.b1 = 0;
      this.b2 = -alpha / a0;
    }
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** 峰值校准的双极点模态共振器（单位冲激峰值输出严格为 1） */
class Resonator {
  private readonly c1: number;
  private readonly c2: number;
  private readonly inScale: number;
  private y1 = 0;
  private y2 = 0;

  constructor(freq: number, tau: number, sr: number) {
    const r = Math.exp(-1 / Math.max(1e-5, tau * sr));
    const f = clamp(freq, 25, sr * 0.42);
    const w = (2 * Math.PI * f) / sr;
    this.c1 = 2 * r * Math.cos(w);
    this.c2 = -r * r;
    let y1 = 0;
    let y2 = 0;
    let peak = 0;
    const checkLen = Math.min(6000, Math.ceil(tau * sr * 1.6), Math.ceil((sr / f) * 5));
    for (let n = 0; n < checkLen; n++) {
      const y = (n === 0 ? 1 : 0) + this.c1 * y1 + this.c2 * y2;
      y2 = y1;
      y1 = y;
      if (Math.abs(y) > peak) peak = Math.abs(y);
    }
    this.inScale = peak > 0 ? 1 / peak : 1;
  }

  process(x: number): number {
    const y = this.inScale * x + this.c1 * this.y1 + this.c2 * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

class ModalBank {
  private readonly modes: Resonator[];
  private readonly weights: number[];

  constructor(defs: ReadonlyArray<{ f: number; tau: number; w: number }>, sr: number) {
    this.modes = defs.map((d) => new Resonator(d.f, d.tau, sr));
    this.weights = defs.map((d) => d.w);
  }

  process(x: number): number {
    let s = 0;
    for (let i = 0; i < this.modes.length; i++) s += this.modes[i].process(x) * this.weights[i];
    return s;
  }
}

interface FxVoice {
  startSample: number;
  lengthSamples: number;
  panL: number;
  panR: number;
  tick: (k: number) => number;
}

function panGains(pan: number): [number, number] {
  const p = clamp(pan, -1, 1);
  return [1 - Math.max(0, p) * 0.65, 1 + Math.min(0, p) * 0.65];
}

interface BeepOptions {
  attack?: number;
  release?: number;
  decayTau?: number;
  harmonic2?: number;
  harmonic3?: number;
}

/** 瞬态声音事件池：所有墙体音效都由精确排程的物理子事件叠加而成 */
class FxPool {
  private voices: FxVoice[] = [];

  /** 冲激 + 微量砂砾激励模态组（击中质感 / 金属板 / 碎块敲击） */
  clank(
    startSample: number,
    sr: number,
    modes: ReadonlyArray<{ f: number; tau: number; w: number }>,
    amp: number,
    pan = 0,
    seed = 1,
    burstSec = 0.002,
  ): void {
    let maxTau = 0.01;
    for (const m of modes) maxTau = Math.max(maxTau, m.tau);
    const bank = new ModalBank(modes, sr);
    const rng = mulberry32(seed ^ startSample);
    const burstN = Math.max(1, Math.round(burstSec * sr));
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(32, Math.ceil(maxTau * 7 * sr)),
      panL,
      panR,
      tick: (k) => {
        if (k >= burstN) {
          return bank.process(0);
        }
        const u = 1 - k / burstN;
        const ex = k === 0 ? amp : amp * 0.2 * u * u * (rng() * 2 - 1);
        return bank.process(ex);
      },
    });
  }

  /** 滑频阻尼正弦（低体感冲击 / 木板空腔 / 软体闷响） */
  tone(
    startSample: number,
    sr: number,
    f0: number,
    f1: number,
    sweepSec: number,
    tau: number,
    amp: number,
    pan = 0,
  ): void {
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: Math.max(16, Math.ceil(tau * 7.5 * sr)),
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(0.008, sweepSec), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / 0.0008);
        return Math.sin(2 * Math.PI * phase) * amp * att * Math.exp(-t / tau);
      },
    });
  }

  /** 带通衰减噪声爆发（脆裂瞬态 / 沙尘 / 金属刮擦 / 垮塌噪声床） */
  noise(
    startSample: number,
    sr: number,
    duration: number,
    freq: number,
    q: number,
    tau: number,
    amp: number,
    style: 'blast' | 'hiss' | 'scrape',
    pan = 0,
    seed = 3,
    freqEnd?: number,
  ): void {
    const len = Math.max(16, Math.ceil(duration * sr));
    const bp = new Biquad(sr, 'bandpass', freq, q);
    const rng = mulberry32(seed + startSample * 7);
    const fEnd = freqEnd ?? freq;
    let comp = 1;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const u = k / len;
        const fc = lerp(freq, fEnd, u);
        if (k % 64 === 0) {
          bp.set('bandpass', fc, q);
          comp = (amp * 0.42) / Math.max(0.02, 0.577 * Math.sqrt(fc / (q * sr)));
        }
        let env: number;
        if (style === 'blast') {
          env = Math.min(1, t / 0.0005) * Math.exp(-t / Math.max(0.001, tau));
        } else if (style === 'hiss') {
          env = Math.pow(Math.sin(Math.PI * u), 1.2);
        } else {
          env = Math.sin(Math.PI * Math.min(1, u * 1.05)) * (0.7 + 0.3 * Math.sin(t * 95));
        }
        return bp.process(rng() * 2 - 1) * env * comp;
      },
    });
  }

  /** 滑频谐波音（钢筋呻吟 / 钢板撕裂下滑音） */
  beep(
    startSample: number,
    sr: number,
    f0: number,
    f1: number,
    duration: number,
    amp: number,
    pan = 0,
    opts: BeepOptions = {},
  ): void {
    const attack = Math.max(0.0005, opts.attack ?? 0.004);
    const release = Math.max(0.001, opts.release ?? 0.02);
    const decayTau = opts.decayTau ?? 0;
    const h2 = opts.harmonic2 ?? 0;
    const h3 = opts.harmonic3 ?? 0;
    const len = Math.max(16, Math.ceil(duration * sr));
    let phase = 0;
    const [panL, panR] = panGains(pan);
    this.voices.push({
      startSample,
      lengthSamples: len,
      panL,
      panR,
      tick: (k) => {
        const t = k / sr;
        const f = lerp(f0, f1, clamp(t / Math.max(1e-4, duration), 0, 1));
        phase += f / sr;
        const att = Math.min(1, t / attack);
        const rel = Math.min(1, Math.max(0, (duration - t) / release));
        const dec = decayTau > 0 ? Math.exp(-t / decayTau) : 1;
        const w = 2 * Math.PI * phase;
        return (Math.sin(w) + h2 * Math.sin(2 * w) + h3 * Math.sin(3 * w)) * amp * att * rel * dec;
      },
    });
  }

  mixAt(n: number): [number, number] {
    let l = 0;
    let r = 0;
    const arr = this.voices;
    let w = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      const k = n - v.startSample;
      if (k >= v.lengthSamples) continue;
      arr[w++] = v;
      if (k < 0) continue;
      const s = v.tick(k);
      l += s * v.panL;
      r += s * v.panR;
    }
    arr.length = w;
    return [l, r];
  }
}

function renderPool(pool: FxPool, duration: number, sampleRate: number, highpassHz = 24): RenderedWallAudio {
  const n = Math.round(duration * sampleRate);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const hpL = new Biquad(sampleRate, 'highpass', highpassHz, 0.707);
  const hpR = new Biquad(sampleRate, 'highpass', highpassHz, 0.707);
  for (let i = 0; i < n; i++) {
    const [l, r] = pool.mixAt(i);
    left[i] = hpL.process(l);
    right[i] = hpR.process(r);
  }
  return { left, right, sampleRate, duration: n / sampleRate };
}

function normalizeWallAudio(
  audio: RenderedWallAudio,
  targetPeak: number,
  fadeInSec: number,
  fadeOutSec: number,
): RenderedWallAudio {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const fi = fadeInSec > 0 ? Math.max(1, Math.round(fadeInSec * sampleRate)) : 0;
  const fo = fadeOutSec > 0 ? Math.max(1, Math.round(fadeOutSec * sampleRate)) : 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (fi > 0 && i < fi) g = i / fi;
    if (fo > 0 && i >= n - fo) g *= Math.max(0, (n - 1 - i) / fo);
    left[i] *= g;
    right[i] *= g;
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1e-6) {
    const k = targetPeak / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, sampleRate, duration: n / sampleRate };
}

/* ───────────────────────── 质检分析与 WAV 编码 ───────────────────────── */

export interface WallAudioStats {
  peak: number;
  rms: number;
  stereoCorrelation: number;
  /** 250Hz 以下低频能量占比（用于校验岩体 / 堡垒的厚重感与口径差异） */
  lowRatio: number;
}

export function lowFrequencyRatio(
  audio: Pick<RenderedWallAudio, 'left' | 'right'> & { sampleRate?: number },
  cutoffHz = 250,
): number {
  const { left, right } = audio;
  const sampleRate = audio.sampleRate ?? WALL_AUDIO_SAMPLE_RATE;
  const n = left.length;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const alpha = 1 / sampleRate / (rc + 1 / sampleRate);
  let lpL = 0;
  let lpR = 0;
  let lowE = 0;
  let totalE = 0;
  for (let i = 0; i < n; i++) {
    lpL += alpha * (left[i] - lpL);
    lpR += alpha * (right[i] - lpR);
    lowE += (lpL * lpL + lpR * lpR) * 0.5;
    totalE += (left[i] * left[i] + right[i] * right[i]) * 0.5;
  }
  return totalE > 0 ? lowE / totalE : 0;
}

export function analyzeWallAudio(
  audio: Pick<RenderedWallAudio, 'left' | 'right'> & { sampleRate?: number },
): WallAudioStats {
  const { left, right } = audio;
  const n = left.length;
  let peak = 0;
  let sumSq = 0;
  let ll = 0;
  let rr = 0;
  let lr = 0;
  for (let i = 0; i < n; i++) {
    const l = left[i];
    const r = right[i];
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    ll += l * l;
    rr += r * r;
    lr += l * r;
  }
  return {
    peak: Number(peak.toFixed(4)),
    rms: Number(Math.sqrt(sumSq / Math.max(1, n)).toFixed(4)),
    stereoCorrelation: Number((ll > 0 && rr > 0 ? lr / Math.sqrt(ll * rr) : 1).toFixed(4)),
    lowRatio: Number(lowFrequencyRatio(audio).toFixed(4)),
  };
}

/** 编码 16-bit PCM 立体声 WAV */
export function encodeWallWav16(audio: Pick<RenderedWallAudio, 'left' | 'right' | 'sampleRate'>): Uint8Array {
  const { left, right, sampleRate } = audio;
  const n = left.length;
  const dataBytes = n * 4;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ws = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  ws(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ws(8, 'WAVE');
  ws(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  ws(36, 'data');
  view.setUint32(40, dataBytes, true);
  let off = 44;
  for (let i = 0; i < n; i++) {
    const l = clamp(left[i], -1, 1);
    const r = clamp(right[i], -1, 1);
    view.setInt16(off, Math.round(l * 32767), true);
    view.setInt16(off + 2, Math.round(r * 32767), true);
    off += 4;
  }
  return new Uint8Array(buffer);
}
