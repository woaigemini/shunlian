/**
 * 坦克受击美术建模层（纯几何 / 反馈规则 / 调色数据，零 DOM、零外部资产依赖）
 *
 * 对应整合版受击事件（hitTank / hitWall / hitDetector / hitTurret / hitBase）与
 * weapons/formulas.ts 的穿透结算等级（full / partial → 击穿 penetrated；blocked → 未击穿 deflect）：
 *
 * 1. 3 种受击爆点贴图（64 × 64 母版 → 256 × 256 @4×，锚点 (32, 32) = 受击点）：
 *    - penetrate 击穿受击：白热弹着点 + 橙红锯齿爆闪 + 四段破甲环 + 陶瓷 / 机械破片 + 熔融火花；
 *    - deflect 未击穿 / 跳弹：冷白钢蓝闪点 + 反向弹开火花束 + 双弧弹开环 + 少量灰白碎屑；
 *    - wall 墙体命中：灰白尘土爆点 + 墙体碎屑 + 少量火星 + 分段尘环。
 * 2. 3 种准星命中反馈标记（hit-marker-*.png）：击穿（琥珀）/ 未击穿（冷灰）/ 击毁（玫红），
 *    玩家炮弹命中敌方目标时在准星处弹出，给出「打没打穿」的即时反馈。
 * 3. 受击方向指示贴图（hit-direction.png）：弧段 + 外指箭头（贴图 +X 为指向方向），
 *    玩家坦克被命中时围绕车体显示，指向攻击来源。
 * 4. 受击反馈规则（HIT_FEEDBACK）：爆点 / 标记 / 闪白 / 方向指示存活时间、屏幕震动幅度、红晕衰减，
 *    全部为纯数据与纯函数，供 GameApp 渲染层直接读取，可在 Node 中测试。
 *
 * 美术方向【精密沙盘 · 受击反馈】：
 * - 与爆炸贴图同源：实色填充 + 深缝描边 + 内侧高光；只有辉光、尘土、烟与余烬使用柔和径向渐变；
 * - 击穿 = 暖色（白热 → 亮黄 → 橙 → 深橙），未击穿 / 跳弹 = 冷色（白 → 钢蓝 → 深蓝），
 *   墙体命中 = 中性灰白尘土，三种反馈一眼可分；
 * - 残片沿用陶瓷装甲 #C7D3E4 / 机械蓝灰 #2E4364 切角小块，与坦克材质同源。
 */

export type HitArtKind = 'penetrate' | 'deflect' | 'wall';
export type HitMarkerKind = 'penetrate' | 'deflect' | 'kill';
export type HitArtSpriteKey =
  | 'impact-penetrate'
  | 'impact-deflect'
  | 'impact-wall'
  | 'marker-penetrate'
  | 'marker-deflect'
  | 'marker-kill'
  | 'direction';

/* ───────────────────────── 母版与换算常量 ───────────────────────── */

/** 母版边长（px）：与探测器母版 64 × 64 同尺度 */
export const HIT_ART_MASTER_SIZE = 64;
/** 母版锚点：受击点（爆点 / 标记 / 方向指示的中心） */
export const HIT_ART_ANCHOR = [32, 32] as const;
/** 烘焙贴图默认边长（4× 母版） */
export const HIT_ART_TEXTURE_SIZE = 256;
export const HIT_ART_TEXTURE_SCALE = HIT_ART_TEXTURE_SIZE / HIT_ART_MASTER_SIZE;
/** 母版安全半径（px）：所有图形必须落在该半径内（留 2 px 安全边） */
export const HIT_ART_SAFE_RADIUS = 30;

/* ───────────────────────── 调色（与底盘 / 武器 / 基地精密沙盘色系一致） ───────────────────────── */

export const HIT_ART_PALETTE = {
  /** 精密沙盘共用材质色（与 CHASSIS_PALETTE / WEAPON_PALETTE 同值） */
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  /** 击穿（暖色：白热 → 亮黄 → 橙 → 深橙） */
  coreHot: '#FFFFFF',
  flash: '#FEF9C3',
  fireLight: '#FDE68A',
  fireMid: '#FBBF24',
  fire: '#F97316',
  fireDeep: '#9A3412',
  ember: '#FB923C',
  /** 未击穿 / 跳弹（冷色：白 → 钢蓝 → 深蓝） */
  deflectCore: '#FFFFFF',
  deflectLight: '#E0F2FE',
  deflect: '#93C5FD',
  deflectDeep: '#1D4ED8',
  /** 墙体命中（中性灰白尘土） */
  dust: '#94A3B8',
  dustLight: '#E2E8F0',
  dustDeep: '#475569',
  /** 命中标记与受击方向反馈 */
  markerPenetrate: '#FDE047',
  markerDeflect: '#CBD5E1',
  markerKill: '#FB7185',
  direction: '#FB7185',
  directionLight: '#FECDD3',
  directionDeep: '#881337',
  damageVignette: '#F43F5E',
  scorch: '#120E0D',
  smoke: '#334155',
  smokeDeep: '#1E293B',
} as const;

/* ───────────────────────── 受击爆点模型 ───────────────────────── */

export interface HitImpactModel {
  readonly kind: HitArtKind;
  readonly key: HitArtSpriteKey;
  readonly file: string;
  readonly label: string;
  readonly nameEn: string;
  /** 爆点主体半径（母版 px） */
  readonly burstRadius: number;
  /** 爆闪尖角数 */
  readonly spikeCount: number;
  /** 放射破片 / 碎屑数量 */
  readonly shards: number;
  /** 火花数量 */
  readonly sparks: number;
  /** 冲击环半径（母版 px） */
  readonly ringRadius: number;
  readonly accent: string;
  readonly designNote: string;
}

export const HIT_ART_IMPACTS: Readonly<Record<HitArtKind, HitImpactModel>> = {
  penetrate: {
    kind: 'penetrate',
    key: 'impact-penetrate',
    file: 'hit-penetrate.png',
    label: '击穿受击',
    nameEn: 'PENETRATED IMPACT',
    burstRadius: 14,
    spikeCount: 9,
    shards: 6,
    sparks: 10,
    ringRadius: 21,
    accent: '#FB923C',
    designNote: '炮弹击穿装甲：白热弹着点 + 橙红锯齿爆闪 + 四段破甲环 + 陶瓷 / 机械破片 + 熔融火花，暖色表示有效伤害。',
  },
  deflect: {
    kind: 'deflect',
    key: 'impact-deflect',
    file: 'hit-deflect.png',
    label: '未击穿跳弹',
    nameEn: 'DEFLECTED IMPACT',
    burstRadius: 10,
    spikeCount: 6,
    shards: 3,
    sparks: 8,
    ringRadius: 17,
    accent: '#93C5FD',
    designNote: '穿深不足被装甲挡下：冷白钢蓝闪点 + 朝入射反向拉长的弹开火花束 + 双弧弹开环 + 少量灰白碎屑，冷色表示 0 伤害。',
  },
  wall: {
    kind: 'wall',
    key: 'impact-wall',
    file: 'hit-wall.png',
    label: '墙体命中',
    nameEn: 'WALL IMPACT',
    burstRadius: 12,
    spikeCount: 7,
    shards: 5,
    sparks: 6,
    ringRadius: 15,
    accent: '#CBD5E1',
    designNote: '炮弹撞墙销毁：灰白尘土爆点 + 墙体碎屑（切角小块）+ 少量火星 + 分段尘环，中性灰不抢坦克受击的暖 / 冷语义。',
  },
};

export const HIT_ART_IMPACT_ORDER: readonly HitArtKind[] = ['penetrate', 'deflect', 'wall'];

/* ───────────────────────── 准星命中标记模型 ───────────────────────── */

export interface HitMarkerModel {
  readonly kind: HitMarkerKind;
  readonly key: HitArtSpriteKey;
  readonly file: string;
  readonly label: string;
  readonly nameEn: string;
  readonly color: string;
  readonly light: string;
  /** 斜向刻线外端半径（母版 px） */
  readonly armOuter: number;
  /** 斜向刻线内端半径（母版 px） */
  readonly armInner: number;
  /** 刻线宽度（母版 px） */
  readonly armWidth: number;
  readonly designNote: string;
}

export const HIT_ART_MARKERS: Readonly<Record<HitMarkerKind, HitMarkerModel>> = {
  penetrate: {
    kind: 'penetrate',
    key: 'marker-penetrate',
    file: 'hit-marker-penetrate.png',
    label: '命中 · 击穿',
    nameEn: 'HITMARKER · PENETRATE',
    color: '#FDE047',
    light: '#FEF9C3',
    armOuter: 22,
    armInner: 8.5,
    armWidth: 3.2,
    designNote: '玩家炮弹击穿敌方目标：琥珀色四斜刻线 + 中心圆点 + 细环，准星处弹出即表示造成有效伤害。',
  },
  deflect: {
    kind: 'deflect',
    key: 'marker-deflect',
    file: 'hit-marker-deflect.png',
    label: '命中 · 未击穿',
    nameEn: 'HITMARKER · DEFLECT',
    color: '#CBD5E1',
    light: '#F1F5F9',
    armOuter: 19,
    armInner: 9,
    armWidth: 2.8,
    designNote: '玩家炮弹被敌方装甲挡下：冷灰色短刻线 + 空心环（无中心亮点），提示「打中了但没打穿」。',
  },
  kill: {
    kind: 'kill',
    key: 'marker-kill',
    file: 'hit-marker-kill.png',
    label: '命中 · 击毁',
    nameEn: 'HITMARKER · KILL',
    color: '#FB7185',
    light: '#FECDD3',
    armOuter: 25,
    armInner: 7.5,
    armWidth: 3.6,
    designNote: '本发命中直接打空敌方核心：玫红加长四斜刻线 + 外圈四段弧 + 中心实心点，与核心殉爆的阵营色同源。',
  },
};

export const HIT_ART_MARKER_ORDER: readonly HitMarkerKind[] = ['penetrate', 'deflect', 'kill'];

/* ───────────────────────── 受击方向指示模型 ───────────────────────── */

export const HIT_ART_DIRECTION = {
  key: 'direction' as const,
  file: 'hit-direction.png',
  label: '受击方向指示',
  nameEn: 'DAMAGE DIRECTION',
  /** 弧段中心线半径（母版 px） */
  radius: 20,
  /** 弧段张角（度） */
  spanDeg: 58,
  /** 弧线宽度（母版 px） */
  thickness: 3.4,
  /** 外指箭头：底边半径 / 尖端半径 / 半宽（母版 px） */
  arrowBaseRadius: 21,
  arrowTipRadius: 30,
  arrowHalfWidth: 6.5,
  color: '#FB7185',
  light: '#FECDD3',
  note: '玩家坦克被命中时围绕车体显示：弧段 + 外指箭头指向攻击来源方向（贴图 +X 为指向方向），随时间收缩淡出；被击穿时更亮更粗。',
} as const;

/* ───────────────────────── 受击反馈规则（纯数据 / 纯函数） ───────────────────────── */

export interface HitFeedbackRules {
  /** 击穿爆点存活时间（秒） */
  readonly penetrateLife: number;
  /** 未击穿 / 跳弹爆点存活时间（秒） */
  readonly deflectLife: number;
  /** 墙体命中爆点存活时间（秒） */
  readonly wallLife: number;
  /** 命中标记存活时间（秒） */
  readonly markerLife: number;
  /** 击毁标记存活时间（秒） */
  readonly killMarkerLife: number;
  /** 坦克受击闪白时长（秒） */
  readonly tankFlashLife: number;
  /** 受击方向指示存活时间（秒） */
  readonly directionLife: number;
  /** 屏幕受击红晕衰减时长（秒） */
  readonly vignetteLife: number;
  /** 受击（未击穿）镜头震动幅度（px） */
  readonly shakeHit: number;
  /** 击穿命中镜头震动幅度（px） */
  readonly shakePenetrate: number;
  /** 核心殉爆镜头震动幅度（px） */
  readonly shakeExplode: number;
  /** 镜头震动衰减时长（秒） */
  readonly shakeLife: number;
  /** 受击方向指示围绕玩家车体的显示半径（格） */
  readonly directionRadiusCells: number;
  /** 命中标记在准星处的绘制尺寸（px，母版 64 的缩放系数） */
  readonly markerScale: number;
  /** 受击爆点贴图的绘制尺寸（px，母版 64 的缩放系数） */
  readonly impactScale: number;
}

export const HIT_FEEDBACK: HitFeedbackRules = {
  penetrateLife: 0.28,
  deflectLife: 0.22,
  wallLife: 0.2,
  markerLife: 0.34,
  killMarkerLife: 0.5,
  tankFlashLife: 0.16,
  directionLife: 0.95,
  vignetteLife: 0.42,
  shakeHit: 3.2,
  shakePenetrate: 5.4,
  shakeExplode: 10,
  shakeLife: 0.3,
  directionRadiusCells: 2.1,
  markerScale: 1.35,
  impactScale: 1.5,
};

/** 受击事件 → 爆点贴图种类（墙体命中 → wall；击穿 → penetrate；其余未击穿 / 无效 → deflect） */
export function hitImpactKindFor(penetrated: boolean, _blocked: boolean, wall = false): HitArtKind {
  if (wall) return 'wall';
  return penetrated ? 'penetrate' : 'deflect';
}

/** 玩家命中敌方目标 → 准星命中标记种类（击毁 > 击穿 > 未击穿） */
export function hitMarkerKindFor(penetrated: boolean, destroyed: boolean): HitMarkerKind {
  if (destroyed) return 'kill';
  return penetrated ? 'penetrate' : 'deflect';
}

/** 受击爆点存活时间（秒） */
export function hitImpactLife(kind: HitArtKind): number {
  if (kind === 'penetrate') return HIT_FEEDBACK.penetrateLife;
  if (kind === 'wall') return HIT_FEEDBACK.wallLife;
  return HIT_FEEDBACK.deflectLife;
}

/** 命中标记存活时间（秒） */
export function hitMarkerLife(kind: HitMarkerKind): number {
  return kind === 'kill' ? HIT_FEEDBACK.killMarkerLife : HIT_FEEDBACK.markerLife;
}

/** 受击镜头震动幅度（px）：击穿 > 未击穿 */
export function hitShakeAmplitude(penetrated: boolean): number {
  return penetrated ? HIT_FEEDBACK.shakePenetrate : HIT_FEEDBACK.shakeHit;
}

/* ───────────────────────── 贴图清单（烘焙 / 图集 / 测试统一口径） ───────────────────────── */

export interface HitSpriteSpec {
  readonly key: HitArtSpriteKey;
  readonly file: string;
  readonly group: 'impact' | 'marker' | 'direction';
  readonly label: string;
  readonly nameEn: string;
  readonly accent: string;
  readonly note: string;
}

export const HIT_ART_SPRITES: readonly HitSpriteSpec[] = [
  ...HIT_ART_IMPACT_ORDER.map((kind) => {
    const m = HIT_ART_IMPACTS[kind];
    return {
      key: m.key,
      file: m.file,
      group: 'impact' as const,
      label: m.label,
      nameEn: m.nameEn,
      accent: m.accent,
      note: m.designNote,
    };
  }),
  ...HIT_ART_MARKER_ORDER.map((kind) => {
    const m = HIT_ART_MARKERS[kind];
    return {
      key: m.key,
      file: m.file,
      group: 'marker' as const,
      label: m.label,
      nameEn: m.nameEn,
      accent: m.color,
      note: m.designNote,
    };
  }),
  {
    key: HIT_ART_DIRECTION.key,
    file: HIT_ART_DIRECTION.file,
    group: 'direction' as const,
    label: HIT_ART_DIRECTION.label,
    nameEn: HIT_ART_DIRECTION.nameEn,
    accent: HIT_ART_DIRECTION.color,
    note: HIT_ART_DIRECTION.note,
  },
];

/** 受击美术整体元信息（供烘焙脚本 / 测试统一读取） */
export const HIT_ART_MODEL = {
  masterSize: HIT_ART_MASTER_SIZE,
  anchor: { x: HIT_ART_ANCHOR[0], y: HIT_ART_ANCHOR[1] },
  textureSize: HIT_ART_TEXTURE_SIZE,
  textureScale: HIT_ART_TEXTURE_SCALE,
  safeRadius: HIT_ART_SAFE_RADIUS,
  spriteCount: HIT_ART_SPRITES.length,
  feedback: HIT_FEEDBACK,
} as const;
