/**
 * 地图地形、墙体与主题色板目录（纯数据、纯数值，无贴图）
 *
 * 【尺度基准（与战斗单位试驾场一致）】
 * - 1 格 = 地图 1 格 = 试驾场 1 格（40px）。
 * - 坦克碰撞半径约 0.78 格（直径 1.56 格），车长：装甲车约 2.12 格、轻坦约 2.15 格、中坦约 2.79 格、重坦约 2.86 格。
 *   → 净宽 2 格为勉强挤过的极限缝，3 格为单车道窄巷，4–5 格为标准交战车道，6–8 格为主干道。
 * - 车速参考：重坦约 2.8–3.2 格/s，中坦约 3.3–3.7 格/s，轻坦约 4.0–4.4 格/s，轮式装甲车约 4.5–5.2 格/s。
 * - 四种武器有效射程（直线匀速、撞墙即销毁，绝不反弹）：
 *   机枪 8 格（穿深 105 / 单发 20）、轻炮 14 格（穿深 160 / 单发 95，装填 0.85s）、
 *   标准炮 19 格（穿深 178 / 单发 240，装填 2.2s）、重炮 13 格满伤区（穿深 330 / 单发 520，装填 2.7s）。
 *
 * 【模块边界】
 * - 本文件只声明纯数字参数与颜色，不 import 底盘/武器/炮台/桥接目录；
 * - 墙体条款（全部 7 种墙体均可被摧毁，不存在免疫 / 不可摧毁墙）：
 *   四武器 0 距离伤害均 > 0 → 墙体 DEF 必须 < 机枪穿深 105 / 未击穿阈值 0.4 = 262.5，本表上限取 178（留足余量且保证标准炮满穿）；
 *   高等级墙体不再靠 DEF 免疫，而是靠 HP 与机枪 / 轻炮的低伤害效率拉开梯度；
 * - 破拆耗时（0 距离满穿持续输出，标准炮 / 重炮）：
 *   木箱栅栏 0s → 冰晶薄墙 0s → 沙袋工事 2.2s → 砖石墙 4.4s → 合金防爆墙 8.8s / 2.7s →
 *   岩石山体墙 90s / 51s → 堡垒承重墙 108s / 62s；
 *   前五类是战术掩体与工事，岩石 / 堡垒是「可凿穿但需约 1 分钟持续攻城火力」的战略级障碍。
 */

export type BiomeId = 'desert' | 'plains' | 'snow' | 'volcano' | 'city' | 'neon' | 'future';

/* ───────────────────────── 地形层 ───────────────────────── */

export type VisionMode = 'none' | 'conceal' | 'block';

export interface TerrainSpec {
  id: number;
  key: string;
  name: string;
  /** 主色（跨地图保持功能色一致，方便玩家一眼识别） */
  color: string;
  /** 几何符号/纹理强调色 */
  accentColor: string;
  /** 履带线速度倍率（轮式在此基础上再乘 wheeledSpeedMultiplier） */
  speedMultiplier: number;
  /** 轮式单位（装甲车）额外倍率：软沙泥沼中轮式更吃亏，铺装道路上轮式更占优 */
  wheeledSpeedMultiplier: number;
  /** 抓地力倍率（冰面 <1 易打滑甩尾） */
  gripMultiplier: number;
  /** 致命地形：坦克驶入即被摧毁（炮弹可飞越其上空，不受阻挡） */
  lethalToTank: boolean;
  /** 屏幕视野半径倍率（深雪 <1：影响屏幕视野半径） */
  screenVisionMultiplier: number;
  /** 视野遮挡：none 不遮挡；conceal 隐蔽内部单位（草丛）；block 阻断视线穿过（灌木、树木） */
  visionMode: VisionMode;
  /** 是否阻挡子弹（地形均不阻挡直线飞行的子弹，只有墙体会阻挡子弹） */
  blocksBullet: boolean;
  summary: string;
}

export const T_GROUND = 0;
export const T_ROAD = 1;
export const T_SAND = 2;
export const T_MUD = 3;
export const T_RIVER = 4;
export const T_LAVA = 5;
export const T_BRIDGE = 6;
export const T_SNOW = 7;
export const T_ICE = 8;
export const T_GRASS = 9;
export const T_SHRUB = 10;
export const T_TREES = 11;
export const T_RUBBLE = 12;

export const TERRAIN_SPECS: readonly TerrainSpec[] = [
  {
    id: T_GROUND,
    key: 'ground',
    name: '基础地面',
    color: '#bfa06a',
    accentColor: '#8c744a',
    speedMultiplier: 1,
    wheeledSpeedMultiplier: 1,
    gripMultiplier: 1,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '正常通行与速度（颜色随地图主题变化）',
  },
  {
    id: T_ROAD,
    key: 'road',
    name: '铺装道路',
    color: '#475569',
    accentColor: '#cbd5e1',
    speedMultiplier: 1.06,
    wheeledSpeedMultiplier: 1.12,
    gripMultiplier: 1.15,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '轮式速度 ×1.19 / 履带 ×1.06；平直大路好走但缺乏遮挡',
  },
  {
    id: T_SAND,
    key: 'soft-ground',
    name: '松沙软土',
    color: '#d9b36c',
    accentColor: '#a9823f',
    speedMultiplier: 0.78,
    wheeledSpeedMultiplier: 0.84,
    gripMultiplier: 0.85,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '履带 ×0.78 / 轮式 ×0.66：克制高速轮式绕后，履带越野穿插',
  },
  {
    id: T_MUD,
    key: 'mud',
    name: '泥沼湿地',
    color: '#6b523a',
    accentColor: '#4a3726',
    speedMultiplier: 0.58,
    wheeledSpeedMultiplier: 0.82,
    gripMultiplier: 0.7,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '履带 ×0.58 / 轮式 ×0.48：重坦与轮式都易陷住，沦为远射靶',
  },
  {
    id: T_RIVER,
    key: 'river',
    name: '河流深水',
    color: '#1d78c4',
    accentColor: '#7dd3fc',
    speedMultiplier: 0,
    wheeledSpeedMultiplier: 0,
    gripMultiplier: 0,
    lethalToTank: true,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '致命：坦克驶入即摧毁；不挡视线与炮弹（可隔河对射，过河只能靠桥）',
  },
  {
    id: T_LAVA,
    key: 'lava',
    name: '岩浆熔流',
    color: '#e8441c',
    accentColor: '#ffbe0b',
    speedMultiplier: 0,
    wheeledSpeedMultiplier: 0,
    gripMultiplier: 0,
    lethalToTank: true,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '致命：坦克驶入即摧毁；不挡视线与炮弹（隔岩浆可射击，靠近桥口封锁）',
  },
  {
    id: T_BRIDGE,
    key: 'bridge',
    name: '桥梁栈桥',
    color: '#9c7450',
    accentColor: '#5e422b',
    speedMultiplier: 0.95,
    wheeledSpeedMultiplier: 1,
    gripMultiplier: 1,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '跨越河流/岩浆的唯一安全通道，狭窄无遮挡的兵家必争咽喉',
  },
  {
    id: T_SNOW,
    key: 'deep-snow',
    name: '深雪风雪区',
    color: '#f0f9ff',
    accentColor: '#7dd3fc',
    speedMultiplier: 0.82,
    wheeledSpeedMultiplier: 0.9,
    gripMultiplier: 0.8,
    lethalToTank: false,
    screenVisionMultiplier: 0.55,
    visionMode: 'none',
    blocksBullet: false,
    summary: '雪影响屏幕视野：屏幕视野半径 ×0.55，同时减速；近战火拼区',
  },
  {
    id: T_ICE,
    key: 'ice',
    name: '冰面冻湖',
    color: '#67e8f9',
    accentColor: '#f0fdff',
    speedMultiplier: 1.04,
    wheeledSpeedMultiplier: 1.04,
    gripMultiplier: 0.42,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '低抓地力（×0.42）易打滑漂移；视线通透不缩屏幕视野',
  },
  {
    id: T_GRASS,
    key: 'grass',
    name: '草丛',
    color: '#43b649',
    accentColor: '#bbf7d0',
    speedMultiplier: 0.95,
    wheeledSpeedMultiplier: 1,
    gripMultiplier: 1,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'conceal',
    blocksBullet: false,
    summary: '隐蔽：藏在草丛内不被外部直接发现；不挡炮弹，开火易暴露',
  },
  {
    id: T_SHRUB,
    key: 'shrub',
    name: '灌木丛',
    color: '#2b8a3e',
    accentColor: '#86efac',
    speedMultiplier: 0.85,
    wheeledSpeedMultiplier: 1,
    gripMultiplier: 0.95,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'block',
    blocksBullet: false,
    summary: '遮挡视野：阻断外部视线穿过（贴身相邻可见），但不挡炮弹',
  },
  {
    id: T_TREES,
    key: 'trees',
    name: '树林',
    color: '#174d2b',
    accentColor: '#4ade80',
    speedMultiplier: 0.5,
    wheeledSpeedMultiplier: 0.95,
    gripMultiplier: 0.85,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'block',
    blocksBullet: false,
    summary: '浓密遮挡视野 + 树干减速 ×0.5；炮弹可穿林直射（可盲射压制）',
  },
  {
    id: T_RUBBLE,
    key: 'rubble',
    name: '瓦砾碎石地',
    color: '#8b837b',
    accentColor: '#57504a',
    speedMultiplier: 0.72,
    wheeledSpeedMultiplier: 0.92,
    gripMultiplier: 0.85,
    lethalToTank: false,
    screenVisionMultiplier: 1,
    visionMode: 'none',
    blocksBullet: false,
    summary: '废墟减速 ×0.72，不挡视线与弹道，适合残垣后的步兵式推进',
  },
];

export const TERRAIN_BY_ID: Readonly<Record<number, TerrainSpec>> = Object.fromEntries(
  TERRAIN_SPECS.map((s) => [s.id, s]),
);



export function getTerrainSpec(id: number): TerrainSpec {
  return TERRAIN_BY_ID[id] ?? TERRAIN_SPECS[T_GROUND];
}

/* ───────────────────────── 墙体层 ───────────────────────── */

export interface WallSpec {
  /** 写入 MapState.cells 的数值（0 表示无墙） */
  id: number;
  key: string;
  name: string;
  /** 是否可被武器伤害摧毁（当前 7 种墙体全部为 true：任意武器均可对任意墙体造成伤害） */
  destructible: boolean;
  color: string;
  accentColor: string;
  /** 防御值 DEF（与武器穿深同尺度；全部墙体均 < 262.5，保证机枪 0 距离至少能造成 >0 伤害） */
  defense: number;
  /** 耐久 HP */
  hp: number;
  /** 未摧毁时是否遮挡视线 */
  blocksVision: boolean;
  /** 设计定位简述 */
  summary: string;
  /** 各武器近距满穿区理论破拆发数标注（与 evaluateHit 公式严格一致） */
  shotsToBreak: {
    machineGun: number;
    lightCannon: number;
    standardCannon: number;
    heavyCannon: number;
  };
}

/** 轻 / 中 / 重三级墙体 ID（全部可摧毁；大号区间保留给重型结构墙，兼容既有地图数据） */
export const WALL_WOOD = 1;
export const WALL_SANDBAG = 2;
export const WALL_BRICK = 3;
export const WALL_ICE = 4;
export const WALL_STEEL = 5;
export const WALL_ROCK = 30;
export const WALL_BASTION = 31;

/**
 * 七种墙体数值表（全部可破坏、无免疫；数值由 weapons 域 evaluateHit 公式反推标定）
 *
 * 平衡梯度（DEF 上限 178 < 262.5，四武器 0 距离均能破防；越往上越靠 HP 而非免疫拉长破拆时间；
 * 武器数值按 balance-lab/REPORT.md 第 9.2 节调整后，墙体 DEF / HP 同步重标定）：
 * - 木箱栅栏  DEF 30  / HP 75    → 机枪 4 发、轻炮 1、标准炮 1、重炮 1（脆皮视线掩体）
 * - 冰晶薄墙  DEF 60  / HP 110   → 机枪 6 发、轻炮 2、标准炮 1、重炮 1（可一炮开捷径）
 * - 沙袋工事  DEF 175 / HP 420   → 机枪 64 发、轻炮 6、标准炮 2、重炮 1（抗机枪前线掩体，需换弹）
 * - 砖石墙    DEF 178 / HP 520   → 机枪 83 发、轻炮 7、标准炮 3、重炮 1（标准炮破拆甜点）
 * - 合金防爆墙 DEF 178 / HP 1000  → 机枪 158 发、轻炮 13、标准炮 5、重炮 2（重炮主攻目标）
 * - 岩石山体墙 DEF 178 / HP 10000 → 机枪 1580 发、轻炮 127、标准炮 42、重炮 20（战略级天然障碍）
 * - 堡垒承重墙 DEF 178 / HP 12000 → 机枪 1896 发、轻炮 152、标准炮 50、重炮 24（最高耐久人工结构）
 */
export const WALL_SPECS: readonly WallSpec[] = [
  {
    id: WALL_WOOD,
    key: 'wood',
    name: '木箱栅栏',
    destructible: true,
    color: '#b4722c',
    accentColor: '#5c360e',
    defense: 30,
    hp: 75,
    blocksVision: true,
    summary: '临时遮挡视线的脆皮掩体：机枪 4 发（约 0.3s）即可扫穿，轻炮 / 标准炮 / 重炮 1 发摧毁。',
    shotsToBreak: { machineGun: 4, lightCannon: 1, standardCannon: 1, heavyCannon: 1 },
  },
  {
    id: WALL_ICE,
    key: 'ice-wall',
    name: '冰晶薄墙',
    destructible: true,
    color: '#7dd3fc',
    accentColor: '#f0fdff',
    defense: 60,
    hp: 110,
    blocksVision: true,
    summary: '脆弱冰壁：机枪 6 发扫碎，轻炮 2 发、标准炮 / 重炮 1 发即可轰开捷径。',
    shotsToBreak: { machineGun: 6, lightCannon: 2, standardCannon: 1, heavyCannon: 1 },
  },
  {
    id: WALL_SANDBAG,
    key: 'sandbag',
    name: '沙袋工事',
    destructible: true,
    color: '#d4a74a',
    accentColor: '#7a5b18',
    defense: 175,
    hp: 420,
    blocksVision: true,
    summary: '抗机枪前线掩体：机枪单发仅 6.7 伤害，需 64 发（约 8.7s，必须换一次弹链）；轻炮 6 发、标准炮 2 发、重炮 1 发。',
    shotsToBreak: { machineGun: 64, lightCannon: 6, standardCannon: 2, heavyCannon: 1 },
  },
  {
    id: WALL_BRICK,
    key: 'brick',
    name: '砖石墙',
    destructible: true,
    color: '#bf3f2e',
    accentColor: '#f8b4a0',
    defense: 178,
    hp: 520,
    blocksVision: true,
    summary: '建筑主体墙（标准炮破拆甜点）：机枪仍可磨穿但需 83 发（约 10.6s 持续扫射，需换一次弹链）；轻炮 7 发、标准炮 3 发、重炮 1 发。',
    shotsToBreak: {
      machineGun: 83,
      lightCannon: 7,
      standardCannon: 3,
      heavyCannon: 1,
    },
  },
  {
    id: WALL_STEEL,
    key: 'steel',
    name: '合金防爆墙',
    destructible: true,
    color: '#3f4c63',
    accentColor: '#fbbf24',
    defense: 178,
    hp: 1000,
    blocksVision: true,
    summary: '重炮破拆重墙（不再免疫轻武器）：机枪约 158 发、轻炮 13 发（约 10.2s）低速磨损；标准炮 5 发（约 7.6s）、重炮 2 发（约 2.7s）强拆。',
    shotsToBreak: {
      machineGun: 158,
      lightCannon: 13,
      standardCannon: 5,
      heavyCannon: 2,
    },
  },
  {
    id: WALL_ROCK,
    key: 'rock',
    name: '岩石山体墙',
    destructible: true,
    color: '#64748b',
    accentColor: '#cbd5e1',
    defense: 178,
    hp: 10000,
    blocksVision: true,
    summary: '天然巨型岩体（战略级障碍）：可被持续攻城火力凿穿——机枪 1580 发、轻炮 127 发（约 108s）、标准炮 42 发（约 78s）、重炮 20 发（约 51s）；常规交战仍靠绕行。',
    shotsToBreak: {
      machineGun: 1580,
      lightCannon: 127,
      standardCannon: 42,
      heavyCannon: 20,
    },
  },
  {
    id: WALL_BASTION,
    key: 'bastion',
    name: '堡垒承重墙',
    destructible: true,
    color: '#cbd5e1',
    accentColor: '#1e293b',
    defense: 178,
    hp: 12000,
    blocksVision: true,
    summary: '全游戏最耐久的人工结构：可被凿穿但代价极高——机枪 1896 发、轻炮 152 发（约 2.1 分钟）、标准炮 50 发（约 93s）、重炮 24 发（约 62s）。',
    shotsToBreak: {
      machineGun: 1896,
      lightCannon: 152,
      standardCannon: 50,
      heavyCannon: 24,
    },
  },
];

export const WALL_BY_ID: Readonly<Record<number, WallSpec>> = Object.fromEntries(
  WALL_SPECS.map((s) => [s.id, s]),
);



export function getWallSpec(id: number): WallSpec | null {
  if (!id) return null;
  return WALL_BY_ID[id] ?? WALL_BY_ID[WALL_ROCK];
}

export function isDestructibleWall(id: number): boolean {
  return getWallSpec(id)?.destructible ?? false;
}

export function isIndestructibleWall(id: number): boolean {
  const spec = getWallSpec(id);
  return spec !== null && !spec.destructible;
}

/* ───────────────────────── 主题色板 ───────────────────────── */

export interface BiomePalette {
  id: BiomeId;
  name: string;
  subtitle: string;
  /** 基础地面色（大色块承担主题色调区分） */
  groundColor: string;
  groundAltColor: string;
  /** 外圈固定边界墙颜色 */
  borderColor: string;
  borderAccent: string;
  /** 主题强调色（用于 UI 徽标与默认标注色） */
  accentColor: string;
  /** 屏幕视野迷雾颜色（模拟视野开启时使用） */
  fogColor: string;
  /** 默认屏幕视野半径（格，坦克屏幕可视圆半径） */
  baseVisionRadius: number;
  /** 视野环境说明 */
  visionNote: string;
  /** 是否使用霓虹发光描边风格 */
  neonGlow: boolean;
  /** 主题内对特定地形的风味命名（机制与颜色不变） */
  terrainLabels: Partial<Record<number, string>>;
  /** 主题内对特定墙体的风味命名 */
  wallLabels: Partial<Record<number, string>>;
  /** 主题卡片预览色条（4 色代表该图视觉主调） */
  swatches: readonly [string, string, string, string];
}

export const BIOME_PALETTES: Readonly<Record<BiomeId, BiomePalette>> = {
  desert: {
    id: 'desert',
    name: '沙漠',
    subtitle: '金沙古泉',
    groundColor: '#bfa06a',
    groundAltColor: '#b89a64',
    borderColor: '#6e5036',
    borderAccent: '#9c7b57',
    accentColor: '#f59e0b',
    fogColor: 'rgba(214, 179, 118, 0.55)',
    baseVisionRadius: 24,
    visionNote: '晴朗干燥，屏幕视野半径约 24 格；主要靠地形起伏与掩体遮挡。',
    neonGlow: false,
    terrainLabels: {
      [T_GROUND]: '硬沙地',
      [T_SAND]: '松沙流动沙丘',
      [T_RIVER]: '绿洲深潭（致命）',
      [T_BRIDGE]: '绿洲栈桥',
      [T_RUBBLE]: '风化石滩',
    },
    wallLabels: {
      [WALL_WOOD]: '木箱货堆',
      [WALL_SANDBAG]: '沙袋掩体',
      [WALL_BRICK]: '陶土砖墙',
      [WALL_ROCK]: '风蚀红砂岩',
    },
    swatches: ['#bfa06a', '#d9b36c', '#64748b', '#bf3f2e'],
  },
  plains: {
    id: 'plains',
    name: '平原',
    subtitle: '翠野三桥',
    groundColor: '#7d9c58',
    groundAltColor: '#769455',
    borderColor: '#4b6236',
    borderAccent: '#6f8c50',
    accentColor: '#4ade80',
    fogColor: 'rgba(30, 48, 32, 0.55)',
    baseVisionRadius: 24,
    visionNote: '野外开阔，屏幕视野半径约 24 格；灌木与树林遮挡视线，草丛提供隐蔽。',
    neonGlow: false,
    terrainLabels: {
      [T_GROUND]: '草地',
      [T_ROAD]: '乡间公路',
      [T_RIVER]: '界河（致命）',
      [T_BRIDGE]: '跨河石桥',
      [T_MUD]: '河湾泥沼',
    },
    wallLabels: {
      [WALL_WOOD]: '木栅栏农舍',
      [WALL_ROCK]: '土丘岩壁',
    },
    swatches: ['#7d9c58', '#1d78c4', '#174d2b', '#43b649'],
  },
  snow: {
    id: 'snow',
    name: '雪山',
    subtitle: '凛冬白毛风',
    groundColor: '#9dbbd4',
    groundAltColor: '#94b3ce',
    borderColor: '#3f5670',
    borderAccent: '#6f8dad',
    accentColor: '#38bdf8',
    fogColor: 'rgba(236, 246, 255, 0.86)',
    baseVisionRadius: 16,
    visionNote: '风雪常态屏幕视野仅 16 格；进入亮白深雪区再乘 0.55（约 8.8 格），屏幕白雾四起！',
    neonGlow: false,
    terrainLabels: {
      [T_GROUND]: '冻土硬雪',
      [T_SNOW]: '深雪暴风眼',
      [T_ICE]: '冻湖冰面',
      [T_BRIDGE]: '冰原栈道',
      [T_TREES]: '雪松针叶林',
    },
    wallLabels: {
      [WALL_ICE]: '冰晶雪壁',
      [WALL_WOOD]: '雪屋木墙',
      [WALL_ROCK]: '冻岩山脊',
    },
    swatches: ['#9dbbd4', '#f0f9ff', '#67e8f9', '#7dd3fc'],
  },
  volcano: {
    id: 'volcano',
    name: '火山口',
    subtitle: '熔心炼狱',
    groundColor: '#2c2427',
    groundAltColor: '#33292d',
    borderColor: '#181316',
    borderAccent: '#544045',
    accentColor: '#fb491c',
    fogColor: 'rgba(35, 14, 10, 0.72)',
    baseVisionRadius: 22,
    visionNote: '火山烟灰遮蔽天光，屏幕视野半径约 22 格；岩浆红光不遮挡视线。',
    neonGlow: false,
    terrainLabels: {
      [T_GROUND]: '玄武岩硬地',
      [T_SAND]: '火山灰软地',
      [T_LAVA]: '岩浆熔河（致命）',
      [T_BRIDGE]: '冷却钢桥',
      [T_RUBBLE]: '火山碎岩',
    },
    wallLabels: {
      [WALL_SANDBAG]: '火山灰沙袋',
      [WALL_BRICK]: '玄武岩砖墙',
      [WALL_ROCK]: '黑曜石岩壁',
      [WALL_STEEL]: '地热防爆钢墙',
      [WALL_BASTION]: '熔核承重柱',
    },
    swatches: ['#2c2427', '#e8441c', '#ffbe0b', '#64748b'],
  },
  city: {
    id: 'city',
    name: '城市',
    subtitle: '红砖旧城',
    groundColor: '#646d78',
    groundAltColor: '#5d6671',
    borderColor: '#2f3640',
    borderAccent: '#56606e',
    accentColor: '#f87171',
    fogColor: 'rgba(18, 24, 34, 0.62)',
    baseVisionRadius: 24,
    visionNote: '开阔大街视野好，但建筑墙体与街区拐角遮挡视线（屏幕基础半径 24 格）。',
    neonGlow: false,
    terrainLabels: {
      [T_GROUND]: '水泥广场/人行道',
      [T_ROAD]: '柏油街道',
      [T_RIVER]: '城市运河（致命）',
      [T_BRIDGE]: '跨河公路桥',
      [T_RUBBLE]: '拆迁瓦砾堆',
      [T_TREES]: '街区行道树',
    },
    wallLabels: {
      [WALL_BRICK]: '红砖外墙',
      [WALL_BASTION]: '建筑承重柱',
      [WALL_WOOD]: '木货箱',
    },
    swatches: ['#646d78', '#475569', '#bf3f2e', '#cbd5e1'],
  },
  neon: {
    id: 'neon',
    name: '霓虹城市',
    subtitle: '霓虹雨夜',
    groundColor: '#1b1533',
    groundAltColor: '#211a3c',
    borderColor: '#0d0a1c',
    borderAccent: '#22d3ee',
    accentColor: '#22d3ee',
    fogColor: 'rgba(14, 8, 34, 0.8)',
    baseVisionRadius: 20,
    visionNote: '雨夜霓虹反光，屏幕视野半径约 20 格；窄巷密集拐角 + 场馆阴影极多。',
    neonGlow: true,
    terrainLabels: {
      [T_GROUND]: '霓虹街区地面',
      [T_ROAD]: '磁悬车道',
      [T_RIVER]: '地下冷却暗河（致命）',
      [T_BRIDGE]: '霓虹栈桥/盖板',
      [T_RUBBLE]: '线缆杂物堆',
      [T_GRASS]: '生态公园草坪',
      [T_SHRUB]: '生态公园灌木',
      [T_TREES]: '生态穹顶树林',
    },
    wallLabels: {
      [WALL_BRICK]: '霓虹广告牌/隔墙',
      [WALL_STEEL]: '防暴闸门墙',
      [WALL_BASTION]: '霓虹巨塔承重柱',
    },
    swatches: ['#1b1533', '#22d3ee', '#f472b6', '#c084fc'],
  },
  future: {
    id: 'future',
    name: '未来城',
    subtitle: '方舟核心',
    groundColor: '#d2e5ec',
    groundAltColor: '#c6dde6',
    borderColor: '#1e3a8a',
    borderAccent: '#3b82f6',
    accentColor: '#0284c7',
    fogColor: 'rgba(200, 232, 244, 0.72)',
    baseVisionRadius: 26,
    visionNote: '传感条件优越，基础屏幕视野半径达 26 格，外环大道适合超远距精确直瞄。',
    neonGlow: false,
    terrainLabels: {
      [T_GROUND]: '合金复合地板',
      [T_ROAD]: '磁轨主干道',
      [T_LAVA]: '等离子冷却熔沟（致命）',
      [T_BRIDGE]: '能量浮桥',
      [T_SAND]: '惰性缓冲沙层',
      [T_GRASS]: '生态舱草丛',
      [T_SHRUB]: '生态舱灌木',
      [T_TREES]: '生态穹顶树林',
    },
    wallLabels: {
      [WALL_STEEL]: '模块化防爆板',
      [WALL_BRICK]: '轻质隔断舱壁',
      [WALL_BASTION]: '合金承重框架',
      [WALL_ROCK]: '装甲岩芯',
    },
    swatches: ['#d2e5ec', '#1e3a8a', '#0284c7', '#e8441c'],
  },
};

export const BIOME_IDS: readonly BiomeId[] = [
  'desert',
  'plains',
  'snow',
  'volcano',
  'city',
  'neon',
  'future',
];

export function isBiomeId(value: unknown): value is BiomeId {
  return typeof value === 'string' && (BIOME_IDS as readonly string[]).includes(value);
}

export function getBiomePalette(id: BiomeId): BiomePalette {
  return BIOME_PALETTES[id] ?? BIOME_PALETTES.plains;
}

export function getTerrainLabel(biome: BiomeId, terrainId: number): string {
  const palette = getBiomePalette(biome);
  return palette.terrainLabels[terrainId] ?? getTerrainSpec(terrainId).name;
}

export function getWallLabel(biome: BiomeId, wallId: number): string {
  const spec = getWallSpec(wallId);
  if (!spec) return '空地';
  return getBiomePalette(biome).wallLabels[spec.id] ?? spec.name;
}
