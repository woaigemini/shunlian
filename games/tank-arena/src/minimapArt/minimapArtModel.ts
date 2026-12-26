/**
 * 小地图美术建模数据（纯数据，零 DOM / 零外部资产依赖）
 *
 * 为左上角战术雷达小地图建立一套可烘焙、可预览、可自动化校验的美术规格：
 * - 精灵母版 128 × 128，锚点居中 (64, 64)，烘焙输出 256 × 256 @2×；
 * - 扫描扇面 512 × 512，圆心 (256, 256)，有效半径 252 px，余晖张角 0.95 rad（+X 为扫描线方向）；
 * - 网格平铺块 128 × 128（左 / 上边线 + 交点节点，可四边无缝平铺）；
 * - 我方 / 敌方识别色与基地美术、整合版 HUD 保持同一口径：#38BDF8 / #FB7185。
 */

/* ───────────────────────── 基础尺寸 ───────────────────────── */

export const MINIMAP_ART_MASTER = 128;
export const MINIMAP_ART_TEXTURE_SIZE = 256;
export const MINIMAP_ART_TEXTURE_SCALE = MINIMAP_ART_TEXTURE_SIZE / MINIMAP_ART_MASTER;

/* ───────────────────────── 配色（与基地 / 武器精密沙盘色系一致） ───────────────────────── */

export const MINIMAP_ART_PALETTE = {
  /** 小地图底色（与运行时地图底色一致） */
  void: '#050B15',
  panel: '#0A1626',
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  seam: '#07101E',
  highlight: '#EDF3FB',
  ceramic: '#C7D3E4',
  /** 网格线 */
  gridLine: '#38BDF8',
  gridMajor: '#22D3EE',
  /** 雷达扫描 */
  sweep: '#22D3EE',
  sweepLight: '#A5F3FC',
  sweepDeep: '#0E7490',
  /** 我方 / 敌方识别色 */
  player: '#38BDF8',
  playerLight: '#BAE6FD',
  playerDeep: '#0C4A6E',
  enemy: '#FB7185',
  enemyLight: '#FECDD3',
  enemyDeep: '#881337',
  /** 中性墙体 / 地形 */
  neutral: '#8EA0BA',
  neutralLight: '#C7D3E4',
  wallNeutral: '#64748B',
  wallPlayer: '#0EA5E9',
  wallEnemy: '#F43F5E',
  terrain: '#94A3B8',
  river: '#38BDF8',
  lava: '#FB923C',
  hazard: '#F97316',
  /** 炮塔瞄准线 */
  aim: '#FDE047',
} as const;

/* ───────────────────────── 几何规格（母版 px） ───────────────────────── */

export const MINIMAP_ART_GEOMETRY = {
  playerLength: 88,
  playerHalfWidth: 35,
  enemyLength: 80,
  enemyHalfWidth: 34,
  baseBox: 72,
  baseRadius: 14,
  pingRadius: 46,
  pingInnerRadius: 36,
  reticleRadius: 42,
  frameCornerReach: 60,
  frameCornerWidth: 7,
  gridTile: 128,
  gridLineWidth: 8,
  gridNodeSize: 16,
} as const;

/* ───────────────────────── 扫描扇面 ───────────────────────── */

export const MINIMAP_SWEEP_ART = {
  file: 'minimap-sweep.png',
  size: 512,
  center: { x: 256, y: 256 },
  /** 有效半径（px）：运行时按该半径换算绘制尺寸 */
  effectiveRadius: 252,
  /** 余晖扇面张角（rad） */
  trailSpan: 0.95,
  /** 前沿扫描线宽度（px） */
  beamWidth: 3.2,
  /** 余晖切片数（烘焙 / 运行时程序化生成共用） */
  slices: 64,
  facing: '+X（rotation = 0），余晖位于扫描线逆时针一侧（-trailSpan..0）',
  usage: '运行时以玩家位置为圆心、按当前扫描角旋转绘制；绘制半径按 effectiveRadius 换算。',
} as const;

/* ───────────────────────── 图集与精灵帧 ───────────────────────── */

export const MINIMAP_ATLAS = {
  file: 'minimap-atlas.png',
  cols: 3,
  rows: 3,
  frameSize: MINIMAP_ART_TEXTURE_SIZE,
  width: MINIMAP_ART_TEXTURE_SIZE * 3,
  height: MINIMAP_ART_TEXTURE_SIZE * 3,
} as const;

export type MinimapSpriteKey =
  | 'player'
  | 'enemy'
  | 'base-player'
  | 'base-enemy'
  | 'ping-player'
  | 'ping-enemy'
  | 'reticle'
  | 'frame-corner'
  | 'grid';

export interface MinimapSpriteFrame {
  readonly key: MinimapSpriteKey;
  /** 单张烘焙 PNG 文件名（位于 public/assets/minimap/） */
  readonly file: string;
  readonly label: string;
  readonly note: string;
  /** 烘焙 PNG 边长（px） */
  readonly textureSize: number;
  /** 锚点在烘焙贴图中的像素位置 */
  readonly anchor: { readonly x: number; readonly y: number };
  /** fixed = 固定朝向；follows-hull = 随车体朝向旋转 */
  readonly rotation: 'fixed' | 'follows-hull';
  /** 图集帧矩形（像素） */
  readonly atlas: { readonly col: number; readonly row: number; readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

function frame(
  key: MinimapSpriteKey,
  col: number,
  row: number,
  label: string,
  note: string,
  rotation: MinimapSpriteFrame['rotation'],
  anchor: { x: number; y: number } = { x: MINIMAP_ART_TEXTURE_SIZE / 2, y: MINIMAP_ART_TEXTURE_SIZE / 2 },
): MinimapSpriteFrame {
  const S = MINIMAP_ART_TEXTURE_SIZE;
  return {
    key,
    file: `minimap-${key}.png`,
    label,
    note,
    textureSize: S,
    anchor,
    rotation,
    atlas: { col, row, x: col * S, y: row * S, w: S, h: S },
  };
}

export const MINIMAP_SPRITE_FRAMES: readonly MinimapSpriteFrame[] = [
  frame(
    'player',
    0,
    0,
    '我方车体标记',
    '天蓝切角箭头（尖端朝 +X）+ 深缝外框 + 内侧倒角高光 + 回转轴环 + 外发光；随车体航向旋转，炮塔瞄准线由运行时叠加。',
    'follows-hull',
  ),
  frame(
    'enemy',
    1,
    0,
    '敌方车体标记',
    '玫红裂菱（尖端朝 +X，中央留裂缝）+ 核心轴点 + 外发光；随车体航向旋转，回波越亮整体越清晰。',
    'follows-hull',
  ),
  frame(
    'base-player',
    2,
    0,
    '我方基地标记',
    '圆角方形信标座 + 四角锚固钉 + 双箭头徽记（与基地美术徽记同源）+ 天蓝外发光；基地耐久条由运行时叠加。',
    'fixed',
  ),
  frame(
    'base-enemy',
    0,
    1,
    '敌方基地标记',
    '圆角方形信标座 + 四角锚固钉 + 裂菱徽记（与基地美术徽记同源）+ 玫红外发光；基地耐久条由运行时叠加。',
    'fixed',
  ),
  frame(
    'ping-player',
    1,
    1,
    '我方回波扩散环',
    '天蓝双环 + 8 向刻度 + 外发光；运行时按回波扩散进度缩放并淡出。',
    'fixed',
  ),
  frame(
    'ping-enemy',
    2,
    1,
    '敌方回波扩散环',
    '玫红双环 + 8 向刻度 + 外发光；运行时按回波扩散进度缩放并淡出。',
    'fixed',
  ),
  frame(
    'reticle',
    0,
    2,
    '雷达原点准星',
    '青色虚线刻度环 + 四向准星 + 中心轴点，叠加在玩家位置作为雷达原点参考。',
    'fixed',
  ),
  frame(
    'frame-corner',
    1,
    2,
    '边框角标',
    '左上角 L 形角标（深缝包边 + 亮芯 + 内侧高光）；运行时按 0° / 90° / 180° / 270° 旋转贴到小地图四角。',
    'fixed',
    { x: 0, y: 0 },
  ),
  frame(
    'grid',
    2,
    2,
    '网格平铺块',
    '128×128 可无缝平铺：左 / 上边线 + 交点节点 + 边中点细刻度；运行时按世界网格步长平铺并与世界格对齐。',
    'fixed',
    { x: 0, y: 0 },
  ),
];

export function getMinimapSpriteFrame(key: MinimapSpriteKey): MinimapSpriteFrame {
  const found = MINIMAP_SPRITE_FRAMES.find((f) => f.key === key);
  if (!found) throw new Error(`未知小地图精灵帧: ${key}`);
  return found;
}

/* ───────────────────────── 运行时显示尺寸（CSS px） ───────────────────────── */

export const MINIMAP_RUNTIME_ICON_SIZES = {
  player: 24,
  enemy: 22,
  base: 24,
  reticle: 28,
  frameCorner: 20,
  /** 回波扩散环从最小半径 5px 扩散到 18px（对应母版环半径 46 / 128） */
  pingStartRadius: 5,
  pingEndRadius: 18,
} as const;

/* ───────────────────────── 汇总元数据 ───────────────────────── */

export const MINIMAP_ART_META = {
  masterSize: MINIMAP_ART_MASTER,
  textureSize: MINIMAP_ART_TEXTURE_SIZE,
  scale: MINIMAP_ART_TEXTURE_SCALE,
  atlas: MINIMAP_ATLAS,
  sweep: MINIMAP_SWEEP_ART,
  spriteCount: MINIMAP_SPRITE_FRAMES.length,
} as const;
