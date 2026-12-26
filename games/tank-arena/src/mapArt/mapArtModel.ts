/**
 * 地图美术建模层（纯几何/材质数据，零 DOM、零外部目录依赖）
 *
 * 为连续向量地图的 3 类视觉资产建模：
 * 1. 地形贴图模型（TerrainArtModel）：12 种非基础地形（道路/松沙/泥沼/河流/岩浆/栈桥/深雪/冰面/草丛/灌木/树林/瓦砾）；
 * 2. 主题地面贴图模型（GroundArtModel）：7 张地图各有一套可无缝平铺的 256×256 基础地面贴图；
 * 3. 墙体材质贴图模型（WallArtModel）：7 种墙体（木/冰/沙袋/砖/钢/岩/承重）的可平铺材质，可摧毁墙带 3 档破损状态。
 *
 * 所有图案层参数均以 256×256 母版像素定义，周期数/单元尺寸整除母版边长，保证贴图四边无缝平铺。
 * 颜色与 ../mapTerrain 中的机制色（TERRAIN_SPECS / WALL_SPECS / BIOME_PALETTES）保持同一口径：
 * 玩家在贴图上仍能凭底色与识别色一眼区分地形机制与墙体分类。
 */

import {
  type BiomeId,
  BIOME_IDS,
  BIOME_PALETTES,
  TERRAIN_SPECS,
  WALL_SPECS,
  T_BRIDGE,
  T_GRASS,
  T_ICE,
  T_LAVA,
  T_MUD,
  T_RIVER,
  T_ROAD,
  T_RUBBLE,
  T_SAND,
  T_SHRUB,
  T_SNOW,
  T_TREES,
  WALL_BASTION,
  WALL_BRICK,
  WALL_ICE,
  WALL_ROCK,
  WALL_SANDBAG,
  WALL_STEEL,
  WALL_WOOD,
} from '../mapTerrain';

/* ───────────────────────── 通用常量 ───────────────────────── */

/** 单张贴图的母版边长（像素）：所有贴图可无缝平铺，2× 烘焙后为 256×256 */
export const MAP_ART_TILE_SIZE = 256;

/** 地形/地面图集布局：5 列 × 4 行 = 20 格（7 张地面 + 12 种地形 = 19 帧，留 1 空格） */
export const TERRAIN_ATLAS_COLS = 5;
export const TERRAIN_ATLAS_ROWS = 4;
export const TERRAIN_ATLAS_WIDTH = TERRAIN_ATLAS_COLS * MAP_ART_TILE_SIZE;
export const TERRAIN_ATLAS_HEIGHT = TERRAIN_ATLAS_ROWS * MAP_ART_TILE_SIZE;

/** 墙体图集布局：7 列（每种墙一列）× 3 行（完好 / 受损 / 濒毁） */
export const WALL_ATLAS_COLS = 7;
export const WALL_ATLAS_ROWS = 3;
export const WALL_ATLAS_WIDTH = WALL_ATLAS_COLS * MAP_ART_TILE_SIZE;
export const WALL_ATLAS_HEIGHT = WALL_ATLAS_ROWS * MAP_ART_TILE_SIZE;

/** 墙体破损档位标签（行顺序：0 完好 / 1 受损 / 2 濒毁） */
export const WALL_DAMAGE_LABELS = ['完好', '受损', '濒毁'] as const;

/* ───────────────────────── 图案层描述 ───────────────────────── */

/** 平铺贴图里的程序化图案层类型 */
export type ArtLayerKind =
  | 'grain' // 细颗粒散点（骨料 / 沙粒 / 雪粒 / 灰烬）
  | 'speckle' // 大块柔和色斑（深水区 / 湿泥 / 草斑 / 积雪斑）
  | 'ripples' // 平行缓波曲线（沙丘纹 / 雪脊 / 泥纹）
  | 'waves' // 起伏波峰短弧（水面波光 / 岩浆流带）
  | 'cracks' // 折线裂纹（沥青裂缝 / 玄武岩裂 / 木裂）
  | 'fractures' // 交叉冰裂纹网
  | 'bands' // 平行条带（车辙 / 冰面反光带）
  | 'planks' // 木板条（栈桥）
  | 'tufts' // 草叶簇
  | 'leaves' // 灌木叶团
  | 'canopy' // 树冠圆斑
  | 'pebbles' // 卵石 / 铆钉圆点
  | 'shards' // 棱角碎片（瓦砾）
  | 'bubbles' // 气泡圈
  | 'grid' // 方形分缝（铺装板 / 合金面板 / 霓虹网格）
  | 'glow'; // 发光点（余烬 / 霓虹反光）

export interface ArtLayer {
  readonly kind: ArtLayerKind;
  /** 主色 */
  readonly color: string;
  /** 辅助色（高光 / 亮部配对，可选） */
  readonly color2?: string;
  readonly alpha: number;
  /** 重复个数（整数，保证 256 母版周期无缝） */
  readonly count: number;
  /** 单元尺寸 / 间距（母版像素） */
  readonly size?: number;
  /** 线宽 / 半径（母版像素） */
  readonly weight?: number;
  /** 条带/分缝倾角（度） */
  readonly angleDeg?: number;
  /** 随机种子（保证每次烘焙逐像素一致） */
  readonly seed?: number;
}

/* ───────────────────────── 地形贴图模型 ───────────────────────── */

export interface TerrainArtModel {
  /** 与 TERRAIN_SPECS.key 一致 */
  readonly key: string;
  readonly terrainId: number;
  readonly name: string;
  /** 贴图主底色 */
  readonly baseColor: string;
  /** 贴图次底色（明暗变化） */
  readonly altColor: string;
  /** 与机制一致的识别色（= TERRAIN_SPECS.accentColor） */
  readonly accentColor: string;
  /** 地形边缘描边色 */
  readonly edgeColor: string;
  readonly layers: readonly ArtLayer[];
  /** 机制标签（致命 / 隐蔽 / 遮挡 / 视野↓ / 减速 / 加速 等） */
  readonly tags: readonly string[];
  readonly designNote: string;
}

export interface GroundArtModel {
  readonly biome: BiomeId;
  readonly name: string;
  /** = BIOME_PALETTES.groundColor */
  readonly baseColor: string;
  /** = BIOME_PALETTES.groundAltColor */
  readonly altColor: string;
  /** = BIOME_PALETTES.accentColor */
  readonly accentColor: string;
  readonly layers: readonly ArtLayer[];
  readonly designNote: string;
}

/* ───────────────────────── 墙体材质贴图模型 ───────────────────────── */

export type WallPatternKind =
  | 'planks' // 横向木板错缝拼接 + 竖柱（木箱栅栏）
  | 'iceFacets' // 不规则冰晶多面体（冰晶薄墙）
  | 'sandbagRows' // 错缝鼓胀沙袋垛（沙袋工事）
  | 'brickCourses' // 错缝砖砌（砖石墙）
  | 'steelPanels' // 铆接钢板 + 警示条（合金防爆墙）
  | 'rockFacets' // 不规则叠层岩块 / 岩板（岩石山体）
  | 'concretePanels'; // 预制承重板（堡垒承重墙）

export interface WallDamageState {
  readonly level: 0 | 1 | 2;
  readonly label: string;
  /** 裂纹数量 */
  readonly cracks: number;
  /** 破损缺口数量 */
  readonly missing: number;
  readonly note: string;
}

export interface WallArtModel {
  /** 与 WALL_SPECS.key 一致 */
  readonly key: string;
  readonly wallId: number;
  readonly name: string;
  readonly destructible: boolean;
  readonly pattern: WallPatternKind;
  /** = WALL_SPECS.color */
  readonly baseColor: string;
  readonly altColor: string;
  /** = WALL_SPECS.accentColor */
  readonly accentColor: string;
  readonly seamColor: string;
  readonly highlightColor: string;
  /** 主纹样单元尺寸（母版像素，必须整除 256 以保证无缝） */
  readonly unitW: number;
  readonly unitH: number;
  /**
   * 纹样「一行」在地图上的目标视觉高度（地图格，最终坐标）。
   * 渲染墙体时按墙厚反推整数行：rowsAcross = round(墙厚 / visualRowCells)，
   * 再等比缩放贴图，使墙厚方向恰好铺满整数行 —— 不出现被切半的砖 / 沙袋 / 木板。
   */
  readonly visualRowCells: number;
  /** 纹样是否错缝排布（砖 / 沙袋） */
  readonly stagger: boolean;
  /** 材质描边色（渲染层外轮廓，按材质独立，不再用统一深木褐描边） */
  readonly outlineColor: string;
  /** 外轮廓外扩宽度（世界格） */
  readonly outlineExtra: number;
  /**
   * 墙段端头形态：
   * - 'round' 圆润收口（岩石山体 / 冰晶薄墙 / 沙袋工事）；
   * - 'flat' 平切收口（木板栅栏 / 砖石墙 / 合金防爆墙 / 堡垒承重墙）。
   * 渲染层的投影、描边与贴图圆帽都按此字段统一处理，保证「建模几何 ↔ 贴图 ↔ 端头」一致。
   */
  readonly endCap: 'round' | 'flat';
  /** 破损状态（7 种墙体全部可摧毁：统一 3 档「完好 / 受损 / 濒毁」） */
  readonly damageStates: readonly WallDamageState[];
  readonly designNote: string;
}

/* ───────────────────────── 地形贴图数据 ───────────────────────── */

const TERRAIN_ART_LIST: readonly TerrainArtModel[] = [
  {
    key: 'road',
    terrainId: T_ROAD,
    name: '铺装道路',
    baseColor: '#475569',
    altColor: '#3d495c',
    accentColor: '#cbd5e1',
    edgeColor: '#1e293b',
    layers: [
      { kind: 'speckle', color: '#3f4a5c', alpha: 0.55, count: 5, size: 62, seed: 1001 },
      { kind: 'speckle', color: '#556378', alpha: 0.32, count: 4, size: 46, seed: 1002 },
      { kind: 'grain', color: '#94a3b8', alpha: 0.45, count: 180, size: 2.2, seed: 1003 },
      { kind: 'grain', color: '#1e293b', alpha: 0.5, count: 130, size: 2.2, seed: 1004 },
      { kind: 'cracks', color: '#1e293b', alpha: 0.42, count: 3, size: 48, weight: 1.6, seed: 1005 },
    ],
    tags: ['加速'],
    designNote: '各向同性沥青底 + 深浅补丁 + 细骨料颗粒与零星细裂（任意走向都自然）；行车虚线由渲染层沿道路走向绘制。',
  },
  {
    key: 'soft-ground',
    terrainId: T_SAND,
    name: '松沙软土',
    baseColor: '#d9b36c',
    altColor: '#cfa75f',
    accentColor: '#a9823f',
    edgeColor: '#a9823f',
    layers: [
      { kind: 'ripples', color: '#b8904f', alpha: 0.55, count: 8, size: 34, weight: 2.6, seed: 1011 },
      { kind: 'grain', color: '#f2dca4', alpha: 0.55, count: 200, size: 2.2, seed: 1012 },
      { kind: 'grain', color: '#a9823f', alpha: 0.4, count: 120, size: 2.4, seed: 1013 },
      { kind: 'pebbles', color: '#b78f52', alpha: 0.7, count: 14, size: 4, seed: 1014 },
    ],
    tags: ['减速'],
    designNote: '暖金沙底 + 周期性风成沙纹 + 亮暗沙粒与少量砾石。',
  },
  {
    key: 'mud',
    terrainId: T_MUD,
    name: '泥沼湿地',
    baseColor: '#6b523a',
    altColor: '#5e4731',
    accentColor: '#4a3726',
    edgeColor: '#4a3726',
    layers: [
      { kind: 'speckle', color: '#4a3726', alpha: 0.6, count: 9, size: 42, seed: 1021 },
      { kind: 'speckle', color: '#7d6146', alpha: 0.45, count: 7, size: 28, seed: 1022 },
      { kind: 'ripples', color: '#7d6146', alpha: 0.45, count: 4, size: 66, weight: 2.2, seed: 1023 },
      { kind: 'bubbles', color: '#a98a66', alpha: 0.55, count: 12, size: 9, weight: 1.8, seed: 1024 },
      { kind: 'grain', color: '#8a6c4d', alpha: 0.35, count: 90, size: 2.2, seed: 1025 },
    ],
    tags: ['减速'],
    designNote: '湿泥深浅色斑 + 泥面缓波 + 沼气气泡圈，表现下陷黏稠感。',
  },
  {
    key: 'river',
    terrainId: T_RIVER,
    name: '河流深水',
    baseColor: '#1d78c4',
    altColor: '#155f9e',
    accentColor: '#7dd3fc',
    edgeColor: '#0e4b7d',
    layers: [
      { kind: 'speckle', color: '#155f9e', alpha: 0.6, count: 6, size: 68, seed: 1031 },
      { kind: 'waves', color: '#38bdf8', alpha: 0.5, count: 10, size: 46, weight: 3, seed: 1032 },
      { kind: 'waves', color: '#bae6fd', alpha: 0.62, count: 12, size: 32, weight: 1.8, seed: 1033 },
      { kind: 'grain', color: '#bae6fd', alpha: 0.45, count: 60, size: 1.8, seed: 1034 },
    ],
    tags: ['致命', '不挡弹'],
    designNote: '深蓝水体 + 暗色深水斑 + 浅蓝波峰短弧与细碎水光点。',
  },
  {
    key: 'lava',
    terrainId: T_LAVA,
    name: '岩浆熔流',
    baseColor: '#d83c16',
    altColor: '#8f2a10',
    accentColor: '#ffbe0b',
    edgeColor: '#5a1a08',
    layers: [
      { kind: 'waves', color: '#ff7a1f', alpha: 0.65, count: 5, size: 76, weight: 14, seed: 1041 },
      { kind: 'speckle', color: '#6d210d', alpha: 0.85, count: 12, size: 48, seed: 1042 },
      { kind: 'cracks', color: '#ffbe0b', alpha: 0.85, count: 9, size: 54, weight: 2.2, seed: 1043 },
      { kind: 'glow', color: '#fff3c4', alpha: 0.85, count: 34, size: 2.6, seed: 1044 },
    ],
    tags: ['致命', '不挡弹'],
    designNote: '橙红熔流底 + 亮橙流带 + 冷凝黑壳板块 + 金黄色发光裂缝与火星。',
  },
  {
    key: 'bridge',
    terrainId: T_BRIDGE,
    name: '桥梁栈桥',
    baseColor: '#b08355',
    altColor: '#9c7450',
    accentColor: '#5e422b',
    edgeColor: '#3b2a1b',
    layers: [
      { kind: 'planks', color: '#5e422b', alpha: 0.85, count: 8, size: 32, weight: 2.2, seed: 1051 },
      { kind: 'grain', color: '#8a5f38', alpha: 0.45, count: 80, size: 2.2, seed: 1052 },
      { kind: 'grain', color: '#3b2a1b', alpha: 0.7, count: 16, size: 3, seed: 1053 },
    ],
    tags: ['咽喉'],
    designNote: '横向木板逐条拼接（每条独立明暗与木纹）+ 深色板缝 + 端部钉头。',
  },
  {
    key: 'deep-snow',
    terrainId: T_SNOW,
    name: '深雪风雪区',
    baseColor: '#f0f9ff',
    altColor: '#e0f2fe',
    accentColor: '#7dd3fc',
    edgeColor: '#7dd3fc',
    layers: [
      { kind: 'ripples', color: '#c7e3f7', alpha: 0.85, count: 6, size: 44, weight: 3, seed: 1061 },
      { kind: 'speckle', color: '#d7ecfa', alpha: 0.7, count: 8, size: 46, seed: 1062 },
      { kind: 'grain', color: '#ffffff', alpha: 0.9, count: 120, size: 2.2, seed: 1063 },
      { kind: 'grain', color: '#bae6fd', alpha: 0.55, count: 70, size: 1.8, seed: 1064 },
    ],
    tags: ['视野↓', '减速'],
    designNote: '近白亮雪底 + 浅蓝雪脊缓波 + 积雪斑与冰晶雪粒。',
  },
  {
    key: 'ice',
    terrainId: T_ICE,
    name: '冰面冻湖',
    baseColor: '#67e8f9',
    altColor: '#56d6e8',
    accentColor: '#f0fdff',
    edgeColor: '#a5f3fc',
    layers: [
      { kind: 'bands', color: '#a5f3fc', alpha: 0.4, count: 3, size: 30, angleDeg: 35, seed: 1071 },
      { kind: 'speckle', color: '#4cc9de', alpha: 0.5, count: 5, size: 48, seed: 1072 },
      { kind: 'fractures', color: '#f0fdff', alpha: 0.8, count: 16, size: 56, weight: 1.8, seed: 1073 },
      { kind: 'bubbles', color: '#e0fdff', alpha: 0.55, count: 10, size: 7, weight: 1.4, seed: 1074 },
    ],
    tags: ['低抓地'],
    designNote: '青蓝冰底 + 斜向反光带 + 白色交叉冰裂 + 冻结气泡圈。',
  },
  {
    key: 'grass',
    terrainId: T_GRASS,
    name: '草丛',
    baseColor: '#43b649',
    altColor: '#3aa840',
    accentColor: '#bbf7d0',
    edgeColor: '#2f8f3a',
    layers: [
      { kind: 'speckle', color: '#3aa840', alpha: 0.6, count: 8, size: 54, seed: 1081 },
      { kind: 'tufts', color: '#2f8f3a', color2: '#7ddc82', alpha: 0.85, count: 80, size: 8, weight: 1.8, seed: 1082 },
      { kind: 'grain', color: '#8ee08f', alpha: 0.45, count: 70, size: 2, seed: 1083 },
    ],
    tags: ['隐蔽'],
    designNote: '鲜绿草底 + 深浅草斑 + 三叶草簇（深绿叶基 + 亮绿草尖）。',
  },
  {
    key: 'shrub',
    terrainId: T_SHRUB,
    name: '灌木丛',
    baseColor: '#2b8a3e',
    altColor: '#257a37',
    accentColor: '#86efac',
    edgeColor: '#1c6030',
    layers: [
      { kind: 'speckle', color: '#237033', alpha: 0.7, count: 9, size: 56, seed: 1091 },
      { kind: 'leaves', color: '#35a04a', color2: '#86efac', alpha: 0.9, count: 36, size: 17, weight: 1.4, seed: 1092 },
      { kind: 'grain', color: '#1c6030', alpha: 0.6, count: 70, size: 2.2, seed: 1093 },
    ],
    tags: ['遮挡视线', '不挡弹'],
    designNote: '中绿灌木底 + 重叠叶团（每团带浅绿高光缘）+ 深绿叶隙阴影。',
  },
  {
    key: 'trees',
    terrainId: T_TREES,
    name: '树林',
    baseColor: '#174d2b',
    altColor: '#134224',
    accentColor: '#4ade80',
    edgeColor: '#0d3520',
    layers: [
      { kind: 'speckle', color: '#0f3a20', alpha: 0.6, count: 7, size: 58, seed: 1103 },
      { kind: 'canopy', color: '#1c6035', color2: '#4ade80', alpha: 0.95, count: 14, size: 32, weight: 2.2, seed: 1101 },
      { kind: 'grain', color: '#0d3520', alpha: 0.65, count: 90, size: 2.4, seed: 1102 },
    ],
    tags: ['遮挡视线', '减速', '不挡弹'],
    designNote: '深绿林底 + 相互叠压的圆形树冠（深色描边 + 左上受光弧 + 冠心暗部）。',
  },
  {
    key: 'rubble',
    terrainId: T_RUBBLE,
    name: '瓦砾碎石地',
    baseColor: '#8b837b',
    altColor: '#7f7770',
    accentColor: '#57504a',
    edgeColor: '#57504a',
    layers: [
      { kind: 'speckle', color: '#9c948b', alpha: 0.55, count: 8, size: 56, seed: 1111 },
      { kind: 'shards', color: '#6f6862', color2: '#b1a9a0', alpha: 0.9, count: 26, size: 15, seed: 1112 },
      { kind: 'pebbles', color: '#5f5852', alpha: 0.75, count: 30, size: 4.5, seed: 1113 },
      { kind: 'grain', color: '#57504a', alpha: 0.5, count: 80, size: 2, seed: 1114 },
    ],
    tags: ['减速'],
    designNote: '灰褐碎屑底 + 带受光边的棱角碎块 + 卵石与粉尘颗粒。',
  },
];

export const TERRAIN_ART_MODELS: Readonly<Record<string, TerrainArtModel>> = Object.fromEntries(
  TERRAIN_ART_LIST.map((m) => [m.key, m]),
);

/** 12 种非基础地形贴图的顺序（与 TERRAIN_SPECS 顺序一致，排除由主题地面贴图承担的 ground） */
export const TERRAIN_ART_ORDER: readonly string[] = TERRAIN_ART_LIST.map((m) => m.key);

export function getTerrainArt(key: string): TerrainArtModel {
  const model = TERRAIN_ART_MODELS[key];
  if (!model) throw new Error(`未知地形美术模型：${key}`);
  return model;
}

/* ───────────────────────── 主题地面贴图数据 ───────────────────────── */

const GROUND_ART_LIST: readonly GroundArtModel[] = [
  {
    biome: 'desert',
    name: '沙漠 · 硬沙地',
    baseColor: BIOME_PALETTES.desert.groundColor,
    altColor: BIOME_PALETTES.desert.groundAltColor,
    accentColor: BIOME_PALETTES.desert.accentColor,
    layers: [
      { kind: 'ripples', color: '#ab8e5c', alpha: 0.5, count: 8, size: 36, weight: 2.2, seed: 2001 },
      { kind: 'grain', color: '#dcc28c', alpha: 0.55, count: 190, size: 2.2, seed: 2002 },
      { kind: 'grain', color: '#a98a54', alpha: 0.42, count: 130, size: 2.2, seed: 2003 },
      { kind: 'pebbles', color: '#9c7f52', alpha: 0.65, count: 18, size: 4, seed: 2004 },
    ],
    designNote: '暖金硬沙底 + 细密风蚀沙纹 + 亮暗沙粒与零星砾石，与更亮的松沙软土拉开层次。',
  },
  {
    biome: 'plains',
    name: '平原 · 草地',
    baseColor: BIOME_PALETTES.plains.groundColor,
    altColor: BIOME_PALETTES.plains.groundAltColor,
    accentColor: BIOME_PALETTES.plains.accentColor,
    layers: [
      { kind: 'speckle', color: '#6f8d4c', alpha: 0.5, count: 8, size: 60, seed: 2011 },
      { kind: 'tufts', color: '#5f7d42', color2: '#a3c27a', alpha: 0.75, count: 90, size: 7, weight: 1.6, seed: 2012 },
      { kind: 'grain', color: '#9cba78', alpha: 0.45, count: 100, size: 2, seed: 2013 },
    ],
    designNote: '草绿底 + 深浅草斑 + 细短草簇，纹理轻量不抢单位轮廓。',
  },
  {
    biome: 'snow',
    name: '雪山 · 冻土硬雪',
    baseColor: BIOME_PALETTES.snow.groundColor,
    altColor: BIOME_PALETTES.snow.groundAltColor,
    accentColor: BIOME_PALETTES.snow.accentColor,
    layers: [
      { kind: 'ripples', color: '#b6cfe2', alpha: 0.7, count: 7, size: 40, weight: 2.6, seed: 2021 },
      { kind: 'speckle', color: '#aac6dd', alpha: 0.5, count: 6, size: 52, seed: 2022 },
      { kind: 'grain', color: '#d3e5f2', alpha: 0.6, count: 150, size: 2.2, seed: 2023 },
      { kind: 'grain', color: '#86a6c2', alpha: 0.45, count: 90, size: 2, seed: 2024 },
    ],
    designNote: '冷蓝灰压实雪壳 + 浅蓝雪脊纹 + 雪粒，让亮白深雪区（视野↓）在底图上清晰跳色。',
  },
  {
    biome: 'volcano',
    name: '火山口 · 玄武岩硬地',
    baseColor: BIOME_PALETTES.volcano.groundColor,
    altColor: BIOME_PALETTES.volcano.groundAltColor,
    accentColor: BIOME_PALETTES.volcano.accentColor,
    layers: [
      { kind: 'cracks', color: '#171214', alpha: 0.75, count: 12, size: 50, weight: 2.2, seed: 2031 },
      { kind: 'speckle', color: '#3b3034', alpha: 0.7, count: 8, size: 52, seed: 2032 },
      { kind: 'grain', color: '#4a3c40', alpha: 0.55, count: 120, size: 2.2, seed: 2033 },
      { kind: 'glow', color: '#fb491c', alpha: 0.5, count: 9, size: 2.4, seed: 2034 },
    ],
    designNote: '近黑玄武岩底 + 冷凝裂纹网 + 火山灰颗粒 + 零星余烬红点。',
  },
  {
    biome: 'city',
    name: '城市 · 水泥广场',
    baseColor: BIOME_PALETTES.city.groundColor,
    altColor: BIOME_PALETTES.city.groundAltColor,
    accentColor: BIOME_PALETTES.city.accentColor,
    layers: [
      { kind: 'grid', color: '#4b535d', alpha: 0.75, count: 4, size: 64, weight: 2, seed: 2041 },
      { kind: 'speckle', color: '#58606a', alpha: 0.55, count: 8, size: 46, seed: 2042 },
      { kind: 'grain', color: '#7a8490', alpha: 0.55, count: 150, size: 2.2, seed: 2043 },
      { kind: 'grain', color: '#4a525c', alpha: 0.5, count: 110, size: 2, seed: 2044 },
      { kind: 'cracks', color: '#4a525c', alpha: 0.45, count: 4, size: 48, weight: 1.4, seed: 2045 },
    ],
    designNote: '水泥铺装板缝 + 骨料颗粒 + 轻微污渍与细裂，灰蓝底衬托红砖建筑。',
  },
  {
    biome: 'neon',
    name: '霓虹城市 · 霓虹街区地面',
    baseColor: BIOME_PALETTES.neon.groundColor,
    altColor: BIOME_PALETTES.neon.groundAltColor,
    accentColor: BIOME_PALETTES.neon.accentColor,
    layers: [
      { kind: 'grid', color: '#22d3ee', alpha: 0.24, count: 4, size: 64, weight: 2, seed: 2051 },
      { kind: 'grid', color: '#f472b6', alpha: 0.18, count: 2, size: 128, weight: 2.6, seed: 2052 },
      { kind: 'speckle', color: '#2b2350', alpha: 0.7, count: 9, size: 48, seed: 2053 },
      { kind: 'glow', color: '#22d3ee', alpha: 0.55, count: 22, size: 2.2, seed: 2054 },
      { kind: 'glow', color: '#f472b6', alpha: 0.45, count: 12, size: 2.2, seed: 2055 },
    ],
    designNote: '深紫雨夜湿地 + 青/品红霓虹分缝网格 + 反光光点与积水暗斑。',
  },
  {
    biome: 'future',
    name: '未来城 · 合金复合地板',
    baseColor: BIOME_PALETTES.future.groundColor,
    altColor: BIOME_PALETTES.future.groundAltColor,
    accentColor: BIOME_PALETTES.future.accentColor,
    layers: [
      { kind: 'grid', color: '#a9c5d1', alpha: 0.85, count: 4, size: 64, weight: 2.2, seed: 2061 },
      { kind: 'bands', color: '#ffffff', alpha: 0.2, count: 2, size: 40, angleDeg: 30, seed: 2062 },
      { kind: 'speckle', color: '#bfd9e3', alpha: 0.6, count: 6, size: 52, seed: 2063 },
      { kind: 'grain', color: '#eef8fb', alpha: 0.7, count: 120, size: 2.2, seed: 2064 },
      { kind: 'pebbles', color: '#7fa6b8', alpha: 0.7, count: 16, size: 2.8, seed: 2065 },
    ],
    designNote: '冷白合金面板分缝 + 斜向高光带 + 铆钉点，明亮清爽、衬托橙红熔沟。',
  },
];

export const GROUND_ART_MODELS: Readonly<Record<BiomeId, GroundArtModel>> = Object.fromEntries(
  GROUND_ART_LIST.map((m) => [m.biome, m]),
) as Readonly<Record<BiomeId, GroundArtModel>>;

/** 7 张主题地面贴图顺序（与 BIOME_IDS 一致） */
export const GROUND_ART_ORDER: readonly BiomeId[] = BIOME_IDS;

export function getGroundArt(biome: BiomeId): GroundArtModel {
  return GROUND_ART_MODELS[biome] ?? GROUND_ART_MODELS.plains;
}

/* ───────────────────────── 墙体材质贴图数据 ───────────────────────── */

const DESTRUCTIBLE_DAMAGE: readonly WallDamageState[] = [
  { level: 0, label: WALL_DAMAGE_LABELS[0], cracks: 0, missing: 0, note: '完整材质，结构清晰。' },
  { level: 1, label: WALL_DAMAGE_LABELS[1], cracks: 5, missing: 2, note: '出现裂纹与局部剥落，可辨认受损程度。' },
  { level: 2, label: WALL_DAMAGE_LABELS[2], cracks: 9, missing: 5, note: '贯穿裂缝与破口，接近被击穿。' },
];

const WALL_ART_LIST: readonly WallArtModel[] = [
  {
    key: 'wood',
    wallId: WALL_WOOD,
    name: '木箱栅栏',
    destructible: true,
    pattern: 'planks',
    baseColor: '#b4722c',
    altColor: '#9c5f22',
    accentColor: '#5c360e',
    seamColor: '#4a2c0c',
    highlightColor: '#eab269',
    unitW: 128,
    unitH: 64,
    visualRowCells: 1.0,
    stagger: true,
    outlineColor: '#3a2414',
    outlineExtra: 0.18,
    endCap: 'flat',
    damageStates: DESTRUCTIBLE_DAMAGE,
    designNote: '横向木板错缝拼接（逐板受光渐变 + 木纹 + 木节 + 端部钉头）+ 竖向木柱与铁铆钉；平切端头（栅栏收口）、深木褐细描边与柔和落影 + 受光棱光；受损后断板露缝。',
  },
  {
    key: 'ice-wall',
    wallId: WALL_ICE,
    name: '冰晶薄墙',
    destructible: true,
    pattern: 'iceFacets',
    baseColor: '#7dd3fc',
    altColor: '#58c4ef',
    accentColor: '#f0fdff',
    seamColor: '#e8fbff',
    highlightColor: '#ffffff',
    unitW: 64,
    unitH: 64,
    visualRowCells: 1.3,
    stagger: false,
    outlineColor: '#2a7da3',
    outlineExtra: 0.16,
    endCap: 'round',
    damageStates: DESTRUCTIBLE_DAMAGE,
    designNote: '深青冰缝底 + 不规则冰晶块（逐块色差 + 斜向亮暗切面 + 棱线 + 霜点冰星）；圆润融冰端头、深青细描边与低对比冰光；受损后冰裂并缺块。',
  },
  {
    key: 'sandbag',
    wallId: WALL_SANDBAG,
    name: '沙袋工事',
    destructible: true,
    pattern: 'sandbagRows',
    baseColor: '#d4a74a',
    altColor: '#c3943c',
    accentColor: '#7a5b18',
    seamColor: '#6e5116',
    highlightColor: '#f3d792',
    unitW: 64,
    unitH: 32,
    visualRowCells: 0.85,
    stagger: true,
    outlineColor: '#5a4514',
    outlineExtra: 0.18,
    endCap: 'round',
    damageStates: DESTRUCTIBLE_DAMAGE,
    designNote: '错缝堆叠的鼓胀沙袋（纵向受光渐变 + 顶部高光条 + 虚线缝口 + 麻布颗粒）；圆润袋垛端头、深橄榄描边与柔和落影；受损后漏沙塌口。',
  },
  {
    key: 'brick',
    wallId: WALL_BRICK,
    name: '砖石墙',
    destructible: true,
    pattern: 'brickCourses',
    baseColor: '#bf3f2e',
    altColor: '#a83425',
    accentColor: '#f8b4a0',
    seamColor: '#d8c6b2',
    highlightColor: '#f6b7a2',
    unitW: 64,
    unitH: 32,
    visualRowCells: 0.55,
    stagger: true,
    outlineColor: '#5a2b20',
    outlineExtra: 0.18,
    endCap: 'flat',
    damageStates: DESTRUCTIBLE_DAMAGE,
    designNote: '浅色灰缝 + 错缝红砖（逐块色差、底部投影、上缘受光、砖面颗粒）；平切墙端、深砖褐细描边与受光棱光；受损后裂缝贯穿、缺砖露洞。',
  },
  {
    key: 'steel',
    wallId: WALL_STEEL,
    name: '合金防爆墙',
    destructible: true,
    pattern: 'steelPanels',
    baseColor: '#3f4c63',
    altColor: '#4a5a76',
    accentColor: '#fbbf24',
    seamColor: '#131b2a',
    highlightColor: '#a9bedb',
    unitW: 128,
    unitH: 128,
    visualRowCells: 3.0,
    stagger: false,
    outlineColor: '#101827',
    outlineExtra: 0.2,
    endCap: 'flat',
    damageStates: DESTRUCTIBLE_DAMAGE,
    designNote: '深枪灰铆接装甲大板（2×2 板：斜向高光 + 内嵌框线 + 四角铆钉）+ 每板中部黄黑警示条；平切板端、深钢蓝细描边与金属棱光；受损后撕裂露洞。',
  },
  {
    key: 'rock',
    wallId: WALL_ROCK,
    name: '岩石山体墙',
    destructible: true,
    pattern: 'rockFacets',
    baseColor: '#64748b',
    altColor: '#4f5d72',
    accentColor: '#cbd5e1',
    seamColor: '#2f3a4a',
    highlightColor: '#d7e0ec',
    unitW: 64,
    unitH: 64,
    visualRowCells: 1.4,
    stagger: false,
    outlineColor: '#2c3644',
    outlineExtra: 0.26,
    endCap: 'round',
    damageStates: DESTRUCTIBLE_DAMAGE,
    designNote: '深岩缝底 + 错落不规则叠层岩块（大小混叠、亮面 / 暗面切角、受光棱线与层理裂）；圆润山体端头、深板岩细描边与柔和落影，天然巨型岩体；受损后岩层开裂、崩落碎岩缺口（可被持续攻城火力凿穿）。',
  },
  {
    key: 'bastion',
    wallId: WALL_BASTION,
    name: '堡垒承重墙',
    destructible: true,
    pattern: 'concretePanels',
    baseColor: '#cbd5e1',
    altColor: '#b4c3d4',
    accentColor: '#1e293b',
    seamColor: '#1e293b',
    highlightColor: '#f8fafc',
    unitW: 128,
    unitH: 128,
    visualRowCells: 3.0,
    stagger: false,
    outlineColor: '#3b4a5c',
    outlineExtra: 0.2,
    endCap: 'flat',
    damageStates: DESTRUCTIBLE_DAMAGE,
    designNote: '浅色装甲混凝土大板（斜向柔光 + 深钢内框 + 四角钢角标 / 锚栓 + 中心菱形铭牌）；平切板端、深板岩灰细描边与受光棱光，全游戏最耐久的人工结构；受损后混凝土开裂露筋、板面出现贯穿破口。',
  },
];

export const WALL_ART_MODELS: Readonly<Record<string, WallArtModel>> = Object.fromEntries(
  WALL_ART_LIST.map((m) => [m.key, m]),
);

/** 7 种墙体材质贴图顺序（与 WALL_SPECS 顺序一致） */
export const WALL_ART_ORDER: readonly string[] = WALL_ART_LIST.map((m) => m.key);

export function getWallArt(key: string): WallArtModel {
  const model = WALL_ART_MODELS[key];
  if (!model) throw new Error(`未知墙体美术模型：${key}`);
  return model;
}

/* ───────────────────────── 图集帧布局 ───────────────────────── */

export interface AtlasFrameRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 地形/地面图集第 index 帧（0..18）的矩形：前 7 帧为 7 张主题地面，其后 12 帧为 12 种地形 */
export function terrainAtlasFrame(index: number): AtlasFrameRect {
  const col = index % TERRAIN_ATLAS_COLS;
  const row = Math.floor(index / TERRAIN_ATLAS_COLS);
  return { x: col * MAP_ART_TILE_SIZE, y: row * MAP_ART_TILE_SIZE, w: MAP_ART_TILE_SIZE, h: MAP_ART_TILE_SIZE };
}

/** 墙体图集第 col 列、第 level 行（0 完好 / 1 受损 / 2 濒毁）的矩形 */
export function wallAtlasFrame(col: number, level: number): AtlasFrameRect {
  return { x: col * MAP_ART_TILE_SIZE, y: level * MAP_ART_TILE_SIZE, w: MAP_ART_TILE_SIZE, h: MAP_ART_TILE_SIZE };
}

/** 地形/地面图集总帧数（7 地面 + 12 地形） */
export const TERRAIN_ATLAS_FRAME_COUNT = GROUND_ART_ORDER.length + TERRAIN_ART_ORDER.length;

/** 资源文件命名约定 */
export function groundTileFileName(biome: BiomeId): string {
  return `ground-${biome}.png`;
}

export function terrainTileFileName(key: string): string {
  return `terrain-${key}.png`;
}

export function wallTileFileName(key: string): string {
  return `wall-${key}.png`;
}

/** 供测试/工具核对：TERRAIN_SPECS 里非 ground 的地形 key 列表 */
export function expectedTerrainArtKeys(): string[] {
  return TERRAIN_SPECS.filter((t) => t.key !== 'ground').map((t) => t.key);
}

/** 供测试/工具核对：WALL_SPECS 的 key 列表 */
export function expectedWallArtKeys(): string[] {
  return WALL_SPECS.map((w) => w.key);
}
