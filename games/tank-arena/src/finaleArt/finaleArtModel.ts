/**
 * 终局美术建模数据（纯数据，零 DOM / 零外部资产依赖）
 *
 * 为「游戏胜利」与「基地摧毁爆炸」建立一套可烘焙、可预览、可自动化校验的美术规格：
 * - 胜利套件（三层可独立叠加）：胜利光辉 1024×1024 / 胜利徽记 512×512 / 胜利绶带 1024×320；
 * - 基地摧毁爆炸：8 帧翻转书，4×2 图集 2048×1024（单帧 512×512，帧间隔 0.13s，总时长 1.04s）；
 * - 殉爆焦痕贴花：512×512，用于爆炸结束后叠加在基地残骸下方；
 * - 色板沿用底盘 / 武器 / 基地同一套「精密沙盘」材质色，叠加胜利金 + 我方天蓝 + 成功翠绿，
 *   爆炸使用白热 → 琥珀 → 橙红 → 烟尘的暖色渐变，保持与冷色精密沙盘底图的对比。
 */

export type FinaleVec2 = readonly [number, number];

/* ───────────────────────── 色板（与精密沙盘色系同源） ───────────────────────── */

export const FINALE_ART_PALETTE = {
  /* 共用材质色（与 CHASSIS_PALETTE / WEAPON_PALETTE / BASE_ART_PALETTE 完全一致） */
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  /* 胜利套件：胜利金 + 我方天蓝 + 成功翠绿 */
  gold: '#F5C451',
  goldLight: '#FDE68A',
  goldHot: '#FFF8DC',
  goldShade: '#B77B1E',
  goldDeep: '#6E4510',
  cyan: '#38BDF8',
  cyanLight: '#BAE6FD',
  cyanDeep: '#0C4A6E',
  emerald: '#34D399',
  emeraldLight: '#A7F3D0',
  emeraldDeep: '#065F46',
  /* 平局套件：中性琥珀 + 钢蓝（表达势均力敌、不分胜负，区别于胜利金 / 天蓝） */
  amber: '#FBBF24',
  amberLight: '#FDE68A',
  amberHot: '#FFFBEB',
  amberShade: '#B45309',
  amberDeep: '#78350F',
  slate: '#94A3B8',
  slateLight: '#CBD5E1',
  slateDark: '#475569',
  /* 爆炸与焦痕：白热 → 琥珀 → 橙红 → 烟尘 */
  fireWhite: '#FFFBE6',
  fireCore: '#FFE27A',
  fireHot: '#FFC24A',
  fire: '#FB923C',
  fireDeep: '#EA580C',
  ember: '#F97316',
  emberDark: '#9A3412',
  smokeLight: '#3B4A61',
  smoke: '#1B2434',
  smokeDeep: '#0E1626',
  ash: '#141A26',
  scorch: '#100D0D',
  char: '#1B1512',
  void: '#070C17',
  /* 阵营识别色（与整合版 / 基地美术同口径） */
  player: '#38BDF8',
  playerLight: '#BAE6FD',
  enemy: '#FB7185',
  enemyLight: '#FECDD3',
} as const;

/* ───────────────────────── 胜利套件 ───────────────────────── */

export interface VictoryRaysSpec {
  readonly key: 'rays';
  readonly name: string;
  readonly nameEn: string;
  readonly file: string;
  readonly masterSize: number;
  readonly textureSize: number;
  readonly scale: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly anchorMaster: { readonly x: number; readonly y: number };
  /** 主射线数量（每 30° 一条）与副射线数量（交错 15°） */
  readonly primaryRayCount: number;
  readonly secondaryRayCount: number;
  /** 主 / 副射线外端半径（贴图像素，中心到外端） */
  readonly primaryRayOuter: number;
  readonly secondaryRayOuter: number;
  /** 射线内端起点半径 */
  readonly rayInner: number;
  /** 三道精密刻度环半径 */
  readonly ringRadii: readonly [number, number, number];
  readonly designNote: string;
  readonly usage: string;
}

export const VICTORY_ART_RAYS: VictoryRaysSpec = {
  key: 'rays',
  name: '胜利光辉',
  nameEn: 'VICTORY RAYS',
  file: 'victory-rays.png',
  masterSize: 512,
  textureSize: 1024,
  scale: 2,
  anchor: { x: 512, y: 512 },
  anchorMaster: { x: 256, y: 256 },
  primaryRayCount: 12,
  secondaryRayCount: 12,
  primaryRayOuter: 498,
  secondaryRayOuter: 388,
  rayInner: 78,
  ringRadii: [286, 368, 458],
  designNote:
    '金色 12 主射线（每 30°）+ 天蓝 12 副射线（交错 15°）构成放射底光，叠加三道精密刻度环与 8 向锚点刻度；圆心最亮，边缘完全透明，可在运行时缓慢旋转或做缩放呼吸。',
  usage: '放在胜利结算界面的最底层，以屏幕中心 / 徽记中心为锚点叠加，建议透明度 0.75–0.95 并缓慢旋转。',
};

export interface VictoryEmblemSpec {
  readonly key: 'emblem';
  readonly name: string;
  readonly nameEn: string;
  readonly file: string;
  readonly masterSize: number;
  readonly textureSize: number;
  readonly scale: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly anchorMaster: { readonly x: number; readonly y: number };
  /** 最外层暗色八角框半径 */
  readonly outerRadius: number;
  /** 金色八角环外 / 内半径 */
  readonly bandOuter: number;
  readonly bandInner: number;
  /** 深色内场半径（环内） */
  readonly fieldRadius: number;
  /** 机械月桂叶轨道半径、单侧叶片数 */
  readonly wreathRadius: number;
  readonly leafCountPerSide: number;
  /** 中央深色圆盘半径 */
  readonly innerDiscRadius: number;
  /** 中央 V 字徽记半宽 / 半高 */
  readonly chevronHalfWidth: number;
  readonly chevronHalfHeight: number;
  readonly designNote: string;
  readonly usage: string;
}

export const VICTORY_ART_EMBLEM: VictoryEmblemSpec = {
  key: 'emblem',
  name: '胜利徽记',
  nameEn: 'VICTORY EMBLEM',
  file: 'victory-emblem.png',
  masterSize: 256,
  textureSize: 512,
  scale: 2,
  anchor: { x: 256, y: 256 },
  anchorMaster: { x: 128, y: 128 },
  outerRadius: 238,
  bandOuter: 228,
  bandInner: 202,
  fieldRadius: 196,
  wreathRadius: 180,
  leafCountPerSide: 11,
  innerDiscRadius: 156,
  chevronHalfWidth: 84,
  chevronHalfHeight: 78,
  designNote:
    '八角金环奖章：暗色结构外框 + 拉丝金八角环 + 8 颗锚固铆钉；环内为 22 片机械月桂叶（左右各 11 片，自下向上环抱）、顶部金星与底部翠绿宝石；中央深蓝圆盘内是金色双翼 V 字徽记与翠绿核心。',
  usage: '叠在胜利光辉之上、绶带之上（徽记底部压住绶带上沿），建议绘制尺寸 240–360 px，可做回弹缩放入场。',
};

export interface VictoryBannerSpec {
  readonly key: 'banner';
  readonly name: string;
  readonly nameEn: string;
  readonly file: string;
  readonly masterWidth: number;
  readonly masterHeight: number;
  readonly textureWidth: number;
  readonly textureHeight: number;
  readonly scale: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly anchorMaster: { readonly x: number; readonly y: number };
  /** 中央切角面板半宽 / 半高 / 45° 切角 */
  readonly plateHalfWidth: number;
  readonly plateHalfHeight: number;
  readonly plateCut: number;
  /** 两侧燕尾绶带外伸距离 / 半高 / 燕尾缺口深度 */
  readonly tailReach: number;
  readonly tailHalfHeight: number;
  readonly tailNotch: number;
  readonly title: string;
  readonly subtitle: string;
  readonly micro: string;
  readonly designNote: string;
  readonly usage: string;
}

export const VICTORY_ART_BANNER: VictoryBannerSpec = {
  key: 'banner',
  name: '胜利绶带',
  nameEn: 'VICTORY BANNER',
  file: 'victory-banner.png',
  masterWidth: 512,
  masterHeight: 160,
  textureWidth: 1024,
  textureHeight: 320,
  scale: 2,
  anchor: { x: 512, y: 160 },
  anchorMaster: { x: 256, y: 80 },
  plateHalfWidth: 350,
  plateHalfHeight: 108,
  plateCut: 26,
  tailReach: 474,
  tailHalfHeight: 68,
  tailNotch: 32,
  title: 'VICTORY',
  subtitle: '战斗胜利 · MISSION COMPLETE',
  micro: '// BATTLE RESOLVED //',
  designNote:
    '切角深蓝主面板 + 双层金边 + 四角铆钉；左右各一条金色燕尾绶带，面板顶部嵌一枚金星徽章；中央为金属渐变 VICTORY 大字与「战斗胜利 · MISSION COMPLETE」副标，底纹含精密网格与细金线。',
  usage: '横置于胜利结算界面中下方（建议宽 520–760 px），与胜利徽记上下叠放，可做上滑 + 淡入入场。',
};

/* ───────────────────────── 平局套件（琥珀 · 与胜利套件同构三件套） ───────────────────────── */

export const DRAW_ART_RAYS: VictoryRaysSpec = {
  ...VICTORY_ART_RAYS,
  name: '平局光辉',
  nameEn: 'DRAW RAYS',
  file: 'draw-rays.png',
  designNote:
    '琥珀 12 主射线（每 30°）+ 钢蓝 12 副射线（交错 15°）构成放射底光，叠加三道精密刻度环与 8 向锚点刻度；圆心最亮，边缘完全透明。色调比胜利金 / 天蓝更中性，表达势均力敌。',
  usage: '放在平局结算界面的最底层，以屏幕中心 / 徽记中心为锚点叠加，建议透明度 0.75–0.95 并缓慢旋转。',
};

export const DRAW_ART_EMBLEM: VictoryEmblemSpec = {
  ...VICTORY_ART_EMBLEM,
  name: '平局徽记',
  nameEn: 'DRAW EMBLEM',
  file: 'draw-emblem.png',
  designNote:
    '八角琥珀环奖章：暗色结构外框 + 拉丝琥珀八角环 + 8 颗锚固铆钉；环内为 22 片机械月桂叶（左右各 11 片，自下向上环抱）、顶部金星与底部钢蓝宝石；中央深蓝圆盘内是琥珀双翼 V 字徽记与钢蓝核心。',
  usage: '叠在平局光辉之上、绶带之上（徽记底部压住绶带上沿），建议绘制尺寸 240–360 px，可做回弹缩放入场。',
};

export const DRAW_ART_BANNER: VictoryBannerSpec = {
  ...VICTORY_ART_BANNER,
  name: '平局绶带',
  nameEn: 'DRAW BANNER',
  file: 'draw-banner.png',
  title: 'DRAW',
  subtitle: '平局 · 势均力敌 MATCH DRAWN',
  micro: '// BATTLE DRAWN //',
  designNote:
    '切角深蓝主面板 + 双层琥珀边 + 四角铆钉；左右各一条琥珀燕尾绶带，面板顶部嵌一枚中性八角徽章；中央为金属渐变 DRAW 大字与「平局 · 势均力敌 MATCH DRAWN」副标，底纹含精密网格与细钢蓝线。',
  usage: '横置于平局结算界面中下方（建议宽 520–760 px），与平局徽记上下叠放，可做上滑 + 淡入入场。',
};

/* ───────────────────────── 基地摧毁爆炸序列帧 ───────────────────────── */

export interface ExplosionFrameSpec {
  readonly index: number;
  readonly key: string;
  readonly label: string;
  /** 该帧起始时间（秒） */
  readonly time: number;
  /** 火球主体半径（贴图像素，512 帧内） */
  readonly fireRadius: number;
  /** 火球亮度 0–1 */
  readonly intensity: number;
  /** 冲击环半径（0 = 该帧无冲击环） */
  readonly shockRadius: number;
  /** 冲击环透明度 0–1 */
  readonly shockAlpha: number;
  /** 烟尘权重 0–1 */
  readonly smoke: number;
  /** 碎片 / 火星权重 0–1 */
  readonly debris: number;
  /** 核心闪光权重 0–1 */
  readonly flash: number;
}

export interface BaseExplosionArtSpec {
  readonly key: 'explosion';
  readonly name: string;
  readonly nameEn: string;
  readonly file: string;
  readonly cols: number;
  readonly rows: number;
  readonly frameCount: number;
  readonly frameSize: number;
  readonly masterSize: number;
  readonly scale: number;
  readonly atlasWidth: number;
  readonly atlasHeight: number;
  readonly frameDuration: number;
  readonly totalDuration: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly anchorMaster: { readonly x: number; readonly y: number };
  /** 爆炸最远波及半径（贴图像素，含碎片 / 火星） */
  readonly maxRadius: number;
  /** 帧内安全边（贴图像素，全部不透明像素应落在 [safeMargin, frameSize - safeMargin]） */
  readonly safeMargin: number;
  /** 确定性伪随机种子（保证每次烘焙逐像素一致） */
  readonly seed: number;
  readonly frames: readonly ExplosionFrameSpec[];
  readonly designNote: string;
  readonly usage: string;
}

const FRAME_DURATION = 0.13;

function explosionFrame(
  index: number,
  key: string,
  label: string,
  fireRadius: number,
  intensity: number,
  shockRadius: number,
  shockAlpha: number,
  smoke: number,
  debris: number,
  flash: number,
): ExplosionFrameSpec {
  return {
    index,
    key,
    label,
    time: Number((index * FRAME_DURATION).toFixed(2)),
    fireRadius,
    intensity,
    shockRadius,
    shockAlpha,
    smoke,
    debris,
    flash,
  };
}

export const BASE_EXPLOSION_ART: BaseExplosionArtSpec = {
  key: 'explosion',
  name: '基地摧毁爆炸',
  nameEn: 'BASE DESTRUCTION EXPLOSION',
  file: 'base-destroyed-explosion.png',
  cols: 4,
  rows: 2,
  frameCount: 8,
  frameSize: 512,
  masterSize: 256,
  scale: 2,
  atlasWidth: 2048,
  atlasHeight: 1024,
  frameDuration: FRAME_DURATION,
  totalDuration: Number((FRAME_DURATION * 8).toFixed(2)),
  anchor: { x: 256, y: 256 },
  anchorMaster: { x: 128, y: 128 },
  maxRadius: 242,
  safeMargin: 12,
  seed: 20261226,
  frames: [
    explosionFrame(0, 'ignition', '核心闪爆', 64, 1.0, 84, 0.92, 0.04, 0.12, 1.0),
    explosionFrame(1, 'bloom', '火球绽放', 118, 0.98, 124, 0.84, 0.12, 0.45, 0.62),
    explosionFrame(2, 'peak', '峰值火球', 162, 0.9, 168, 0.68, 0.26, 0.85, 0.26),
    explosionFrame(3, 'shockwave', '冲击环扩张', 176, 0.74, 204, 0.46, 0.48, 1.0, 0.06),
    explosionFrame(4, 'burst', '火球碎裂', 158, 0.56, 222, 0.24, 0.72, 0.92, 0),
    explosionFrame(5, 'collapse', '烟尘翻涌', 118, 0.38, 232, 0.08, 0.9, 0.66, 0),
    explosionFrame(6, 'smoke', '余烬浓烟', 74, 0.22, 0, 0, 0.82, 0.38, 0),
    explosionFrame(7, 'embers', '残火散尽', 38, 0.12, 0, 0, 0.54, 0.14, 0),
  ],
  designNote:
    '俯视正交 8 帧翻转书：核心闪爆 → 火球绽放 → 峰值火球 → 八段式冲击环扩张 → 火球碎裂 + 装甲碎片抛射 → 烟尘翻涌 → 余烬浓烟 → 残火散尽。火球用白热芯 + 琥珀外焰 + 12 向爆裂尖刺，冲击环延续基地「八段光环」语言，碎片为切角陶瓷 / 结构钢板。',
  usage:
    '按帧间隔 0.13s 顺序播放 8 帧（4×2 图集，单帧 512×512，锚点即帧中心）；播完后叠加 base-destroyed-scorch.png 焦痕并切换基地残骸（damageLevel = 4）。',
};

export const EXPLOSION_FRAME_COUNT = BASE_EXPLOSION_ART.frameCount;

/** 时间（秒）→ 爆炸帧序号（0–7，越界自动夹紧） */
export function explosionFrameAt(timeSeconds: number): number {
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  if (t <= 0) return 0;
  const raw = Math.floor(t / BASE_EXPLOSION_ART.frameDuration);
  return Math.max(0, Math.min(BASE_EXPLOSION_ART.frameCount - 1, raw));
}

/** 帧序号 → 该帧起始时间（秒） */
export function explosionFrameTime(index: number): number {
  const i = Math.max(
    0,
    Math.min(BASE_EXPLOSION_ART.frameCount - 1, Math.round(Number.isFinite(index) ? index : 0)),
  );
  return Number((i * BASE_EXPLOSION_ART.frameDuration).toFixed(2));
}

/** 帧序号 → 图集内的像素矩形（4 列 × 2 行，行优先） */
export function explosionFrameRect(index: number): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const i = Math.max(
    0,
    Math.min(BASE_EXPLOSION_ART.frameCount - 1, Math.round(Number.isFinite(index) ? index : 0)),
  );
  const col = i % BASE_EXPLOSION_ART.cols;
  const row = Math.floor(i / BASE_EXPLOSION_ART.cols);
  const s = BASE_EXPLOSION_ART.frameSize;
  return { x: col * s, y: row * s, w: s, h: s };
}

/** 帧序号 → 整段动画的归一化进度 0–1（用于碎片 / 火星 / 烟尘连续运动） */
export function explosionFrameProgress(index: number): number {
  return index / (BASE_EXPLOSION_ART.frameCount - 1);
}

/* ───────────────────────── 殉爆焦痕贴花 ───────────────────────── */

export interface BaseScorchArtSpec {
  readonly key: 'scorch';
  readonly name: string;
  readonly nameEn: string;
  readonly file: string;
  readonly masterSize: number;
  readonly textureSize: number;
  readonly scale: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly anchorMaster: { readonly x: number; readonly y: number };
  readonly maxRadius: number;
  readonly safeMargin: number;
  readonly crackCount: number;
  readonly emberCrackCount: number;
  readonly shardCount: number;
  readonly seed: number;
  readonly designNote: string;
  readonly usage: string;
}

export const BASE_SCORCH_ART: BaseScorchArtSpec = {
  key: 'scorch',
  name: '殉爆焦痕',
  nameEn: 'SCORCH DECAL',
  file: 'base-destroyed-scorch.png',
  masterSize: 256,
  textureSize: 512,
  scale: 2,
  anchor: { x: 256, y: 256 },
  anchorMaster: { x: 128, y: 128 },
  maxRadius: 240,
  safeMargin: 12,
  crackCount: 11,
  emberCrackCount: 5,
  shardCount: 14,
  seed: 20261227,
  designNote:
    '不规则放射状焦黑冲击痕：中心炭黑 + 外圈烟熏渐变、11 条放射裂纹（其中 5 条残留橙色余温）、14 块切角装甲 / 结构碎片与少量警戒黄斜纹残片，完整落在 512 帧内且四角全透明。',
  usage: '爆炸序列播完后永久叠加在基地残骸下方（锚点对齐基地核心中心，建议直径约 420–520 px），可与残骸一起淡入。',
};

/* ───────────────────────── 图集与文件清单 ───────────────────────── */

export const FINALE_ATLASES = {
  victory: {
    file: 'victory-atlas.png',
    width: 2048,
    height: 1024,
    frames: {
      rays: { x: 0, y: 0, w: 1024, h: 1024 },
      emblem: { x: 1024, y: 0, w: 512, h: 512 },
      banner: { x: 1024, y: 512, w: 1024, h: 320 },
    },
  },
  draw: {
    file: 'draw-atlas.png',
    width: 2048,
    height: 1024,
    frames: {
      rays: { x: 0, y: 0, w: 1024, h: 1024 },
      emblem: { x: 1024, y: 0, w: 512, h: 512 },
      banner: { x: 1024, y: 512, w: 1024, h: 320 },
    },
  },
  explosion: {
    file: 'base-destroyed-explosion.png',
    width: 2048,
    height: 1024,
    cols: 4,
    rows: 2,
    frameSize: 512,
  },
} as const;

export interface FinaleArtFileSpec {
  readonly file: string;
  readonly label: string;
  readonly size: string;
  readonly kind: 'sprite' | 'atlas' | 'decal' | 'metadata' | 'sheet';
  readonly note: string;
}

export const FINALE_ART_FILES: readonly FinaleArtFileSpec[] = [
  {
    file: 'victory-rays.png',
    label: '胜利光辉',
    size: '1024 × 1024',
    kind: 'sprite',
    note: '透明底放射底光 · 锚点 (512, 512)',
  },
  {
    file: 'victory-emblem.png',
    label: '胜利徽记',
    size: '512 × 512',
    kind: 'sprite',
    note: '透明底八角金环奖章 · 锚点 (256, 256)',
  },
  {
    file: 'victory-banner.png',
    label: '胜利绶带',
    size: '1024 × 320',
    kind: 'sprite',
    note: '透明底燕尾绶带 + VICTORY 标题 · 锚点居中',
  },
  {
    file: 'victory-atlas.png',
    label: '胜利套件图集',
    size: '2048 × 1024',
    kind: 'atlas',
    note: '光辉 / 徽记 / 绶带三合一图集',
  },
  {
    file: 'draw-rays.png',
    label: '平局光辉',
    size: '1024 × 1024',
    kind: 'sprite',
    note: '透明底琥珀放射底光 · 锚点 (512, 512)',
  },
  {
    file: 'draw-emblem.png',
    label: '平局徽记',
    size: '512 × 512',
    kind: 'sprite',
    note: '透明底八角琥珀环奖章 · 锚点 (256, 256)',
  },
  {
    file: 'draw-banner.png',
    label: '平局绶带',
    size: '1024 × 320',
    kind: 'sprite',
    note: '透明底燕尾绶带 + DRAW 标题 · 锚点居中',
  },
  {
    file: 'draw-atlas.png',
    label: '平局套件图集',
    size: '2048 × 1024',
    kind: 'atlas',
    note: '平局光辉 / 徽记 / 绶带三合一图集',
  },
  {
    file: 'base-destroyed-explosion.png',
    label: '基地摧毁爆炸序列帧',
    size: '2048 × 1024',
    kind: 'atlas',
    note: '4 列 × 2 行 × 512 帧 · 8 帧 · 0.13s/帧',
  },
  {
    file: 'base-destroyed-scorch.png',
    label: '殉爆焦痕贴花',
    size: '512 × 512',
    kind: 'decal',
    note: '透明底永久焦痕 · 锚点 (256, 256)',
  },
  {
    file: 'finale-atlas.json',
    label: '图集与帧元数据',
    size: 'JSON',
    kind: 'metadata',
    note: '锚点 / 帧矩形 / 时间轴 / 色板 / 像素自检',
  },
  {
    file: 'finale-sheet.png',
    label: '终局美术总图',
    size: '1800 × 1200',
    kind: 'sheet',
    note: '胜利套件 + 爆炸序列 + 焦痕 + 色板一览',
  },
];
