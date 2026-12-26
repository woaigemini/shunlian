/**
 * 加入战斗与复活美术建模层（纯数据 / 纯函数，零 DOM、零外部资产依赖）
 *
 * 为「坦克加入战斗（入场部署）」与「阵亡后复活（重返战场）」两个时刻建立可烘焙、可预览、可自动化校验的美术规格：
 *
 * 1. 加入战斗 · 部署入场序列帧（8 帧翻转书，4 × 2 图集 2048 × 1024，单帧 512 × 512，0.10 s / 帧，总 0.80 s）：
 *    信标锁定 → 扫描确认 → 空投光束 → 装甲落位 → 入阵闪光 → 部署冲击环 → 护盾展开 → 部署就绪；
 *    按阵营各烘焙一张图集（player / enemy），阵营色用于主环 / 括号 / 扫描 / 护盾，能量色为部署金。
 * 2. 复活 · 重返战场序列帧（8 帧翻转书，同上规格，0.11 s / 帧，总 0.88 s）：
 *    余烬回聚 → 能量汇聚 → 核心重燃 → 装甲重构 → 复生闪光 → 复活脉冲 → 稳定护盾 → 重返战场；
 *    按阵营各烘焙一张图集，阵营色用于主环与护盾外沿，能量色为复生翡翠。
 * 3. 顶部横幅（1024 × 320，母版 512 × 160 @2×，锚点居中）：
 *    - deploy-banner.png：「ENGAGE / 加入战斗 · BATTLE START」部署金横幅；
 *    - respawn-banner.png：「REDEPLOY / 复活 · 重返战场」复生翡翠横幅。
 * 4. 复活倒计时环（512 × 512，母版 256 @2×，锚点居中）：阵亡等待期间绘制在己方基地停机坪（复活点），
 *    外环进度弧随剩余复活时间收缩（progress 1 → 0），按阵营各烘焙一张静态满环（player / enemy）。
 * 5. 反馈规则（SPAWN_FEEDBACK）：序列寿命 / 横幅寿命 / 入场节奏 / 世界绘制半径 / 复活倒计时口径。
 * 6. 纯函数：时间 → 帧序号 / 帧起始时间 / 图集帧矩形 / 归一化进度 / 末帧淡出透明度 / 倒计时进度 / 世界缩放。
 *
 * 美术方向【精密沙盘 · 入场与复活】：
 * - 沿用底盘 / 武器 / 基地同一套结构暗部、机械蓝灰、陶瓷装甲、高光与深接缝色板；
 * - 加入战斗 = 部署金（白热 → 亮金 → 金 → 深金）+ 阵营色，语言为「定位括号 + 扫描扇面 + 空投光柱 + 聚合装甲板 + 八段护盾」；
 * - 复活 = 复生翡翠（白热 → 翡翠亮 → 翡翠 → 深翡翠）+ 阵营色，语言为「向心余烬 + 重燃核心 + 重构装甲板 + 脉冲环 + 生命护盾」；
 * - 所有图元为实色填充 + 深缝描边 + 内侧高光，只有辉光、余烬与扫描尾迹使用柔和渐变。
 */

export type SpawnArtSide = 'player' | 'enemy';
export type SpawnArtVec2 = readonly [number, number];
export type SpawnFlowKind = 'deploy' | 'respawn';

/* ───────────────────────── 母版与换算常量 ───────────────────────── */

/** 序列帧单帧边长（px） */
export const SPAWN_ART_FRAME_SIZE = 512;
/** 序列帧母版边长（px） */
export const SPAWN_ART_MASTER_SIZE = 256;
/** 烘焙缩放（母版 → 贴图） */
export const SPAWN_ART_SCALE = 2;
/** 帧锚点：序列中心（贴图像素） */
export const SPAWN_ART_ANCHOR: SpawnArtVec2 = [256, 256];
/** 帧锚点（母版像素） */
export const SPAWN_ART_ANCHOR_MASTER: SpawnArtVec2 = [128, 128];
/** 4 × 2 帧翻转书 */
export const SPAWN_ART_COLS = 4;
export const SPAWN_ART_ROWS = 2;
export const SPAWN_ART_FRAME_COUNT = 8;
export const SPAWN_ART_ATLAS_WIDTH = 2048;
export const SPAWN_ART_ATLAS_HEIGHT = 1024;
/** 序列最大半径（512 帧坐标系 px）与帧内安全边（贴图像素） */
export const SPAWN_ART_MAX_RADIUS = 240;
export const SPAWN_ART_SAFE_MARGIN = 12;
/** 母版换算：参考最大半径（格）；240 px = 6 格（与基地殉爆同尺度） */
export const SPAWN_ART_REFERENCE_RADIUS_CELLS = 6;
/** 所有随机细节的确定性种子 */
export const SPAWN_ART_SEED = 20261231;
/** 复活倒计时口径（秒）：与整合版 RESPAWN_DELAY 一致 */
export const SPAWN_RESPAWN_DELAY = 4;

/* ───────────────────────── 横幅规格常量 ───────────────────────── */

export const SPAWN_BANNER_MASTER_WIDTH = 512;
export const SPAWN_BANNER_MASTER_HEIGHT = 160;
export const SPAWN_BANNER_WIDTH = 1024;
export const SPAWN_BANNER_HEIGHT = 320;
export const SPAWN_BANNER_ANCHOR = { x: 512, y: 160 } as const;
export const SPAWN_BANNER_ANCHOR_MASTER = { x: 256, y: 80 } as const;

/* ───────────────────────── 倒计时环规格常量 ───────────────────────── */

export const RESPAWN_RING_MASTER_SIZE = 256;
export const RESPAWN_RING_TEXTURE_SIZE = 512;
export const RESPAWN_RING_SCALE = 2;
export const RESPAWN_RING_ANCHOR = { x: 256, y: 256 } as const;
export const RESPAWN_RING_ANCHOR_MASTER = { x: 128, y: 128 } as const;

/* ───────────────────────── 调色（与精密沙盘色系同源） ───────────────────────── */

export const SPAWN_ART_PALETTE = {
  /* 共用材质色（与 CHASSIS_PALETTE / WEAPON_PALETTE / BASE_ART_PALETTE 完全一致） */
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  /* 加入战斗：部署金（白热 → 亮金 → 金 → 深金） */
  gold: '#F5C451',
  goldLight: '#FDE68A',
  goldHot: '#FFF8DC',
  goldShade: '#B77B1E',
  goldDeep: '#6E4510',
  /* 复活：复生翡翠（白热 → 翡翠亮 → 翡翠 → 深翡翠） */
  emerald: '#34D399',
  emeraldHot: '#ECFDF5',
  emeraldLight: '#A7F3D0',
  emeraldShade: '#059669',
  emeraldDeep: '#065F46',
  /* 能量白热 */
  fireWhite: '#FFFBE6',
  coreHot: '#FFFFFF',
  /* 阵营识别色（与基地 / 受击 / 整合版标记色一致） */
  player: '#38BDF8',
  playerLight: '#7DD3FC',
  playerDeep: '#0C4A6E',
  enemy: '#FB7185',
  enemyLight: '#FDA4AF',
  enemyDeep: '#881337',
  /* 深空底色（仅用于阴影 / 透明渐隐端点） */
  void: '#070C17',
} as const;

export interface SpawnArtFaction {
  readonly side: SpawnArtSide;
  readonly name: string;
  readonly nameEn: string;
  readonly accent: string;
  readonly accentLight: string;
  readonly accentDeep: string;
  readonly designNote: string;
}

export const SPAWN_ART_FACTIONS: Readonly<Record<SpawnArtSide, SpawnArtFaction>> = {
  player: {
    side: 'player',
    name: '我方',
    nameEn: 'ALLIED',
    accent: SPAWN_ART_PALETTE.player,
    accentLight: SPAWN_ART_PALETTE.playerLight,
    accentDeep: SPAWN_ART_PALETTE.playerDeep,
    designNote: '我方入场 / 复活：主环、定位括号、扫描扇面与护盾外沿统一使用天蓝 #38BDF8 / #7DD3FC，与基地阵营识别同口径。',
  },
  enemy: {
    side: 'enemy',
    name: '敌方',
    nameEn: 'HOSTILE',
    accent: SPAWN_ART_PALETTE.enemy,
    accentLight: SPAWN_ART_PALETTE.enemyLight,
    accentDeep: SPAWN_ART_PALETTE.enemyDeep,
    designNote: '敌方入场 / 复活：主环、定位括号、扫描扇面与护盾外沿统一使用玫红 #FB7185 / #FDA4AF，与基地阵营识别同口径。',
  },
};

export const SPAWN_ART_SIDE_ORDER: readonly SpawnArtSide[] = ['player', 'enemy'];

/* ───────────────────────── 序列帧模型 ───────────────────────── */

export interface SpawnFlowFrameSpec {
  readonly index: number;
  readonly key: string;
  readonly label: string;
  readonly nameEn: string;
  /** 该帧起始时间（秒） */
  readonly time: number;
  readonly note: string;
  /** 白热闪爆强度 0–1（第 5 帧为峰值 1） */
  readonly flash: number;
  /** 中心核心半径（512 坐标系 px；0 = 无核心） */
  readonly coreRadius: number;
  /** 中心核心亮度 0–1 */
  readonly coreAlpha: number;
  /** 主环半径（512 坐标系 px） */
  readonly ringRadius: number;
  /** 主环不透明度 0–1 */
  readonly ringAlpha: number;
  /** 主环段数（4 / 8） */
  readonly ringSegments: number;
  /** 聚合装甲模块数量（0–8） */
  readonly plateCount: number;
  /** 装甲模块环绕轨道半径（512 坐标系 px；0 = 无） */
  readonly plateOrbit: number;
  /** 装甲模块不透明度 0–1 */
  readonly plateAlpha: number;
  /** 四角定位括号不透明度 0–1 */
  readonly bracketAlpha: number;
  /** 扫描扇面不透明度 0–1 */
  readonly scanAlpha: number;
  /** 空投光束（仅入场）不透明度 0–1 */
  readonly beamAlpha: number;
  /** 八段护盾半径（512 坐标系 px；0 = 无） */
  readonly shieldRadius: number;
  /** 八段护盾不透明度 0–1 */
  readonly shieldAlpha: number;
  /** 余烬 / 星火数量 */
  readonly emberCount: number;
  /** 余烬 / 星火分布半径（512 坐标系 px；0 = 无） */
  readonly emberRadius: number;
  /** 余烬 / 星火不透明度 0–1 */
  readonly emberAlpha: number;
}

export interface SpawnFlowSpec {
  readonly kind: SpawnFlowKind;
  readonly name: string;
  readonly nameEn: string;
  readonly filePrefix: string;
  readonly filePlayer: string;
  readonly fileEnemy: string;
  readonly cols: number;
  readonly rows: number;
  readonly frameCount: number;
  readonly frameSize: number;
  readonly masterSize: number;
  readonly scale: number;
  readonly atlasWidth: number;
  readonly atlasHeight: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly anchorMaster: { readonly x: number; readonly y: number };
  readonly frameDuration: number;
  readonly totalDuration: number;
  readonly hold: number;
  readonly life: number;
  readonly maxRadius: number;
  readonly safeMargin: number;
  readonly seed: number;
  readonly flashIndex: number;
  readonly frames: readonly SpawnFlowFrameSpec[];
  readonly designNote: string;
  readonly usage: string;
}

type FlowFrameInput = Partial<Omit<SpawnFlowFrameSpec, 'index' | 'key' | 'label' | 'nameEn' | 'time' | 'note'>> & {
  readonly note: string;
};

function flowFrame(
  index: number,
  frameDuration: number,
  key: string,
  label: string,
  nameEn: string,
  input: FlowFrameInput,
): SpawnFlowFrameSpec {
  return {
    index,
    key,
    label,
    nameEn,
    time: Number((index * frameDuration).toFixed(2)),
    note: input.note,
    flash: input.flash ?? 0,
    coreRadius: input.coreRadius ?? 0,
    coreAlpha: input.coreAlpha ?? 0,
    ringRadius: input.ringRadius ?? 0,
    ringAlpha: input.ringAlpha ?? 0,
    ringSegments: input.ringSegments ?? 4,
    plateCount: input.plateCount ?? 0,
    plateOrbit: input.plateOrbit ?? 0,
    plateAlpha: input.plateAlpha ?? 0,
    bracketAlpha: input.bracketAlpha ?? 0,
    scanAlpha: input.scanAlpha ?? 0,
    beamAlpha: input.beamAlpha ?? 0,
    shieldRadius: input.shieldRadius ?? 0,
    shieldAlpha: input.shieldAlpha ?? 0,
    emberCount: input.emberCount ?? 0,
    emberRadius: input.emberRadius ?? 0,
    emberAlpha: input.emberAlpha ?? 0,
  };
}

const DEPLOY_FRAME_DURATION = 0.1;
const DEPLOY_TOTAL_DURATION = Number((DEPLOY_FRAME_DURATION * SPAWN_ART_FRAME_COUNT).toFixed(2));
const DEPLOY_HOLD = 0.3;
const DEPLOY_LIFE = Number((DEPLOY_TOTAL_DURATION + DEPLOY_HOLD).toFixed(2));

const DEPLOY_FRAMES: readonly SpawnFlowFrameSpec[] = [
  flowFrame(0, DEPLOY_FRAME_DURATION, 'lock', '信标锁定', 'BEACON LOCK', {
    flash: 0,
    ringRadius: 78,
    ringAlpha: 0.9,
    ringSegments: 4,
    bracketAlpha: 1,
    scanAlpha: 0.35,
    emberCount: 10,
    emberRadius: 196,
    emberAlpha: 0.3,
    note: '部署信标锁定停机坪：四角定位括号 + 四段信标环 + 十字准星，确认入场落点。',
  }),
  flowFrame(1, DEPLOY_FRAME_DURATION, 'scan', '扫描确认', 'SCAN CONFIRM', {
    flash: 0.12,
    coreRadius: 14,
    coreAlpha: 0.75,
    ringRadius: 96,
    ringAlpha: 0.85,
    ringSegments: 4,
    plateCount: 4,
    plateOrbit: 132,
    plateAlpha: 0.4,
    bracketAlpha: 0.92,
    scanAlpha: 0.9,
    beamAlpha: 0.25,
    emberCount: 14,
    emberRadius: 206,
    emberAlpha: 0.45,
    note: '雷达扫描扇面扫过落点，核心信号点亮，首批 4 块装甲模块自外圈显形。',
  }),
  flowFrame(2, DEPLOY_FRAME_DURATION, 'beam', '空投光束', 'DROP BEAM', {
    flash: 0.24,
    coreRadius: 26,
    coreAlpha: 0.85,
    ringRadius: 128,
    ringAlpha: 0.78,
    ringSegments: 4,
    plateCount: 8,
    plateOrbit: 88,
    plateAlpha: 0.85,
    bracketAlpha: 0.72,
    scanAlpha: 0.5,
    beamAlpha: 0.95,
    shieldRadius: 104,
    shieldAlpha: 0.1,
    emberCount: 16,
    emberRadius: 190,
    emberAlpha: 0.4,
    note: '空投光柱贯通落点，8 块切角装甲模块沿轨道向心收拢，准备合体。',
  }),
  flowFrame(3, DEPLOY_FRAME_DURATION, 'assemble', '装甲落位', 'ARMOR ASSEMBLE', {
    flash: 0.55,
    coreRadius: 46,
    coreAlpha: 0.95,
    ringRadius: 156,
    ringAlpha: 0.82,
    ringSegments: 8,
    plateCount: 8,
    plateOrbit: 44,
    plateAlpha: 1,
    bracketAlpha: 0.5,
    scanAlpha: 0.22,
    beamAlpha: 0.45,
    shieldRadius: 132,
    shieldAlpha: 0.25,
    emberCount: 18,
    emberRadius: 168,
    emberAlpha: 0.45,
    note: '装甲模块合拢落位包裹车体，主环切换为八段刻度，核心亮度持续攀升。',
  }),
  flowFrame(4, DEPLOY_FRAME_DURATION, 'flash', '入阵闪光', 'ENTRY FLASH', {
    flash: 1,
    coreRadius: 66,
    coreAlpha: 1,
    ringRadius: 190,
    ringAlpha: 0.95,
    ringSegments: 8,
    plateCount: 8,
    plateOrbit: 24,
    plateAlpha: 0.7,
    bracketAlpha: 0.35,
    beamAlpha: 0.12,
    shieldRadius: 156,
    shieldAlpha: 0.35,
    emberCount: 20,
    emberRadius: 150,
    emberAlpha: 0.7,
    note: '入阵峰值闪光：白热核心 + 八尖星芒 + 四向长星芒，装甲模块被闪光吞没。',
  }),
  flowFrame(5, DEPLOY_FRAME_DURATION, 'shock', '部署冲击环', 'DEPLOY SHOCK', {
    flash: 0.5,
    coreRadius: 44,
    coreAlpha: 0.8,
    ringRadius: 218,
    ringAlpha: 0.8,
    ringSegments: 8,
    bracketAlpha: 0.2,
    shieldRadius: 178,
    shieldAlpha: 0.85,
    emberCount: 18,
    emberRadius: 204,
    emberAlpha: 0.75,
    note: '部署冲击环扩散至外圈，八段护盾格栅浮现，星火四散。',
  }),
  flowFrame(6, DEPLOY_FRAME_DURATION, 'shield', '护盾展开', 'SHIELD ONLINE', {
    flash: 0.2,
    coreRadius: 24,
    coreAlpha: 0.55,
    ringRadius: 228,
    ringAlpha: 0.52,
    ringSegments: 8,
    shieldRadius: 192,
    shieldAlpha: 0.95,
    emberCount: 12,
    emberRadius: 222,
    emberAlpha: 0.45,
    note: '八段护盾晶格闭合稳定，主环外扩转淡，部署进入收尾。',
  }),
  flowFrame(7, DEPLOY_FRAME_DURATION, 'ready', '部署就绪', 'DEPLOY READY', {
    flash: 0.06,
    coreRadius: 10,
    coreAlpha: 0.3,
    ringRadius: 232,
    ringAlpha: 0.24,
    ringSegments: 8,
    shieldRadius: 196,
    shieldAlpha: 0.42,
    emberCount: 8,
    emberRadius: 226,
    emberAlpha: 0.22,
    note: '部署就绪：护盾与主环余辉淡出，坦克正式加入战斗。',
  }),
];

const RESPAWN_FRAME_DURATION = 0.11;
const RESPAWN_TOTAL_DURATION = Number((RESPAWN_FRAME_DURATION * SPAWN_ART_FRAME_COUNT).toFixed(2));
const RESPAWN_HOLD = 0.3;
const RESPAWN_LIFE = Number((RESPAWN_TOTAL_DURATION + RESPAWN_HOLD).toFixed(2));

const RESPAWN_FRAMES: readonly SpawnFlowFrameSpec[] = [
  flowFrame(0, RESPAWN_FRAME_DURATION, 'embers', '余烬回聚', 'EMBERS CONVERGE', {
    flash: 0.05,
    coreRadius: 8,
    coreAlpha: 0.5,
    ringRadius: 54,
    ringAlpha: 0.45,
    ringSegments: 8,
    bracketAlpha: 0.25,
    scanAlpha: 0.2,
    beamAlpha: 0.2,
    emberCount: 22,
    emberRadius: 220,
    emberAlpha: 0.9,
    note: '核心余烬自外圈向阵亡落点回聚，微弱环迹标出重构区域。',
  }),
  flowFrame(1, RESPAWN_FRAME_DURATION, 'gather', '能量汇聚', 'ENERGY GATHER', {
    flash: 0.14,
    coreRadius: 16,
    coreAlpha: 0.78,
    ringRadius: 72,
    ringAlpha: 0.6,
    ringSegments: 8,
    plateCount: 2,
    plateOrbit: 156,
    plateAlpha: 0.4,
    bracketAlpha: 0.3,
    scanAlpha: 0.45,
    beamAlpha: 0.32,
    shieldRadius: 84,
    shieldAlpha: 0.05,
    emberCount: 24,
    emberRadius: 180,
    emberAlpha: 1,
    note: '能量向心汇聚，首批 2 块装甲模块自远端滑入，核心信号逐渐清晰。',
  }),
  flowFrame(2, RESPAWN_FRAME_DURATION, 'core', '核心重燃', 'CORE REIGNITE', {
    flash: 0.3,
    coreRadius: 32,
    coreAlpha: 0.9,
    ringRadius: 96,
    ringAlpha: 0.74,
    ringSegments: 4,
    plateCount: 6,
    plateOrbit: 112,
    plateAlpha: 0.78,
    bracketAlpha: 0.4,
    scanAlpha: 0.62,
    beamAlpha: 0.5,
    shieldRadius: 112,
    shieldAlpha: 0.15,
    emberCount: 18,
    emberRadius: 144,
    emberAlpha: 0.75,
    note: '核心重燃：翡翠白热核心亮起并推出四段环，6 块装甲模块沿轨道合拢。',
  }),
  flowFrame(3, RESPAWN_FRAME_DURATION, 'rebuild', '装甲重构', 'ARMOR REBUILD', {
    flash: 0.56,
    coreRadius: 46,
    coreAlpha: 0.96,
    ringRadius: 128,
    ringAlpha: 0.82,
    ringSegments: 4,
    plateCount: 8,
    plateOrbit: 58,
    plateAlpha: 1,
    bracketAlpha: 0.5,
    scanAlpha: 0.36,
    beamAlpha: 0.36,
    shieldRadius: 136,
    shieldAlpha: 0.3,
    emberCount: 16,
    emberRadius: 118,
    emberAlpha: 0.5,
    note: '8 块切角装甲模块完成重构贴合车体，核心高亮，扫描环复核结构。',
  }),
  flowFrame(4, RESPAWN_FRAME_DURATION, 'flash', '复生闪光', 'REVIVE FLASH', {
    flash: 1,
    coreRadius: 66,
    coreAlpha: 1,
    ringRadius: 178,
    ringAlpha: 0.95,
    ringSegments: 8,
    plateCount: 8,
    plateOrbit: 22,
    plateAlpha: 0.7,
    bracketAlpha: 0.35,
    beamAlpha: 0.12,
    shieldRadius: 152,
    shieldAlpha: 0.4,
    emberCount: 20,
    emberRadius: 150,
    emberAlpha: 0.7,
    note: '复生峰值闪光：白热核心 + 八尖星芒吞没车体，宣告复活完成。',
  }),
  flowFrame(5, RESPAWN_FRAME_DURATION, 'pulse', '复活脉冲', 'REVIVE PULSE', {
    flash: 0.5,
    coreRadius: 46,
    coreAlpha: 0.82,
    ringRadius: 214,
    ringAlpha: 0.82,
    ringSegments: 8,
    bracketAlpha: 0.2,
    shieldRadius: 176,
    shieldAlpha: 0.85,
    emberCount: 18,
    emberRadius: 200,
    emberAlpha: 0.8,
    note: '复活脉冲环向外扩散，八段生命护盾成形，余烬被推离中心。',
  }),
  flowFrame(6, RESPAWN_FRAME_DURATION, 'shield', '稳定护盾', 'SHIELD SETTLE', {
    flash: 0.22,
    coreRadius: 26,
    coreAlpha: 0.6,
    ringRadius: 226,
    ringAlpha: 0.56,
    ringSegments: 8,
    shieldRadius: 192,
    shieldAlpha: 0.95,
    emberCount: 12,
    emberRadius: 222,
    emberAlpha: 0.5,
    note: '八段生命护盾闭合稳定，主环外扩转淡，车体状态恢复满值。',
  }),
  flowFrame(7, RESPAWN_FRAME_DURATION, 'ready', '重返战场', 'BACK IN ACTION', {
    flash: 0.06,
    coreRadius: 10,
    coreAlpha: 0.3,
    ringRadius: 232,
    ringAlpha: 0.24,
    ringSegments: 8,
    shieldRadius: 196,
    shieldAlpha: 0.42,
    emberCount: 8,
    emberRadius: 226,
    emberAlpha: 0.22,
    note: '残环余辉散尽，护盾淡出，坦克重新投入战斗。',
  }),
];

function sequenceSpec(
  kind: SpawnFlowKind,
  name: string,
  nameEn: string,
  filePrefix: string,
  frameDuration: number,
  totalDuration: number,
  hold: number,
  life: number,
  frames: readonly SpawnFlowFrameSpec[],
  designNote: string,
  usage: string,
): SpawnFlowSpec {
  return {
    kind,
    name,
    nameEn,
    filePrefix,
    filePlayer: `${filePrefix}-player.png`,
    fileEnemy: `${filePrefix}-enemy.png`,
    cols: SPAWN_ART_COLS,
    rows: SPAWN_ART_ROWS,
    frameCount: SPAWN_ART_FRAME_COUNT,
    frameSize: SPAWN_ART_FRAME_SIZE,
    masterSize: SPAWN_ART_MASTER_SIZE,
    scale: SPAWN_ART_SCALE,
    atlasWidth: SPAWN_ART_ATLAS_WIDTH,
    atlasHeight: SPAWN_ART_ATLAS_HEIGHT,
    anchor: { x: SPAWN_ART_ANCHOR[0], y: SPAWN_ART_ANCHOR[1] },
    anchorMaster: { x: SPAWN_ART_ANCHOR_MASTER[0], y: SPAWN_ART_ANCHOR_MASTER[1] },
    frameDuration,
    totalDuration,
    hold,
    life,
    maxRadius: SPAWN_ART_MAX_RADIUS,
    safeMargin: SPAWN_ART_SAFE_MARGIN,
    seed: SPAWN_ART_SEED,
    flashIndex: 4,
    frames,
    designNote,
    usage,
  };
}

/** 加入战斗 · 部署入场序列（8 帧翻转书，0.10 s / 帧，总 0.80 s + 末帧保持 0.30 s） */
export const DEPLOY_SEQUENCE_ART: SpawnFlowSpec = sequenceSpec(
  'deploy',
  '加入战斗 · 部署入场',
  'BATTLE JOIN · DEPLOY SEQUENCE',
  'deploy-sequence',
  DEPLOY_FRAME_DURATION,
  DEPLOY_TOTAL_DURATION,
  DEPLOY_HOLD,
  DEPLOY_LIFE,
  DEPLOY_FRAMES,
  '俯视正交 8 帧翻转书：信标锁定（四角括号 + 四段环 + 准星）→ 扫描确认（雷达扇面 + 核心信号）→ 空投光束（光柱贯通 + 8 块装甲显形）→ 装甲落位（模块向心合拢）→ 入阵闪光（白热核心 + 八尖星芒，峰值）→ 部署冲击环（八段护盾浮现）→ 护盾展开（晶格闭合）→ 部署就绪（余辉淡出）。',
  '战斗开始 / 重置战场时在双方出生停机坪各播放一次（按帧间隔 0.10 s 顺序播放 8 帧，4×2 图集，单帧 512×512，锚点即帧中心）；末帧保持并淡出 0.30 s，同时屏幕顶部滑入 deploy-banner.png 横幅 2.6 s。',
);

/** 复活 · 重返战场序列（8 帧翻转书，0.11 s / 帧，总 0.88 s + 末帧保持 0.30 s） */
export const RESPAWN_SEQUENCE_ART: SpawnFlowSpec = sequenceSpec(
  'respawn',
  '复活 · 重返战场',
  'RESPAWN · BACK IN ACTION',
  'respawn-sequence',
  RESPAWN_FRAME_DURATION,
  RESPAWN_TOTAL_DURATION,
  RESPAWN_HOLD,
  RESPAWN_LIFE,
  RESPAWN_FRAMES,
  '俯视正交 8 帧翻转书：余烬回聚（向心余烬 + 弱环）→ 能量汇聚（首批装甲模块显形）→ 核心重燃（翡翠白热核心 + 四段环 + 6 块装甲）→ 装甲重构（8 块装甲贴合车体）→ 复生闪光（白热核心 + 八尖星芒，峰值）→ 复活脉冲（外扩八段环 + 生命护盾）→ 稳定护盾（晶格闭合）→ 重返战场（余辉散尽）。',
  '阵亡 4 s 后在基地停机坪重生瞬间播放一次（按帧间隔 0.11 s 顺序播放 8 帧，4×2 图集，单帧 512×512）；末帧淡出 0.30 s；玩家复活同时屏幕顶部滑入 respawn-banner.png 横幅 2.2 s；阵亡等待期间镜头移回己方基地，在基地停机坪绘制 respawn-ring 倒计时环与整秒读秒（progress 随剩余时间 1 → 0）。',
);

export const SPAWN_FLOW_ORDER: readonly SpawnFlowKind[] = ['deploy', 'respawn'];

export function spawnFlowSpec(kind: SpawnFlowKind): SpawnFlowSpec {
  return kind === 'deploy' ? DEPLOY_SEQUENCE_ART : RESPAWN_SEQUENCE_ART;
}

export function spawnFlowFile(kind: SpawnFlowKind, side: SpawnArtSide): string {
  return side === 'player' ? spawnFlowSpec(kind).filePlayer : spawnFlowSpec(kind).fileEnemy;
}

/* ───────────────────────── 横幅模型 ───────────────────────── */

export interface SpawnBannerSpec {
  readonly kind: SpawnFlowKind;
  readonly key: string;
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
  /** 主标题字号与字距（1024 贴图坐标系） */
  readonly titleFontSize: number;
  readonly titleTracking: number;
  readonly title: string;
  readonly subtitle: string;
  readonly micro: string;
  /** 语义主色键（SPAWN_ART_PALETTE 中对应金 / 翡翠系列） */
  readonly accentKey: 'gold' | 'emerald';
  readonly designNote: string;
  readonly usage: string;
}

const BANNER_BASE = {
  masterWidth: SPAWN_BANNER_MASTER_WIDTH,
  masterHeight: SPAWN_BANNER_MASTER_HEIGHT,
  textureWidth: SPAWN_BANNER_WIDTH,
  textureHeight: SPAWN_BANNER_HEIGHT,
  scale: 2,
  anchor: { x: SPAWN_BANNER_ANCHOR.x, y: SPAWN_BANNER_ANCHOR.y },
  anchorMaster: { x: SPAWN_BANNER_ANCHOR_MASTER.x, y: SPAWN_BANNER_ANCHOR_MASTER.y },
  plateHalfWidth: 350,
  plateHalfHeight: 108,
  plateCut: 26,
  tailReach: 474,
  tailHalfHeight: 68,
  tailNotch: 32,
} as const;

export const DEPLOY_BANNER_ART: SpawnBannerSpec = {
  ...BANNER_BASE,
  kind: 'deploy',
  key: 'deploy-banner',
  name: '加入战斗横幅',
  nameEn: 'BATTLE START · ENGAGE',
  file: 'deploy-banner.png',
  titleFontSize: 104,
  titleTracking: 14,
  title: 'ENGAGE',
  subtitle: '加入战斗 · BATTLE START',
  micro: '// DEPLOYMENT COMPLETE //',
  accentKey: 'gold',
  designNote:
    '切角深蓝主面板 + 双层金边 + 四角铆钉；左右金色燕尾绶带带三道深蓝前指 V 纹与天蓝高光线；顶部八角徽章内是部署准星（菱形核心 + 四向刻度）；中央为金属渐变 ENGAGE 大字与「加入战斗 · BATTLE START」副标。',
  usage: '战斗开始 / 重置战场时在屏幕顶部中央滑入（建议宽 380–620 px），停留 2.6 s 后淡出；与双方停机坪的部署序列帧同时播放。',
};

export const RESPAWN_BANNER_ART: SpawnBannerSpec = {
  ...BANNER_BASE,
  kind: 'respawn',
  key: 'respawn-banner',
  name: '复活横幅',
  nameEn: 'RESPAWN · BACK IN ACTION',
  file: 'respawn-banner.png',
  titleFontSize: 82,
  titleTracking: 10,
  title: 'REDEPLOY',
  subtitle: '复活 · 重返战场',
  micro: '// CORE REIGNITED //',
  accentKey: 'emerald',
  designNote:
    '切角深蓝主面板 + 双层翡翠边 + 四角铆钉；左右翡翠燕尾绶带带三道深蓝前指 V 纹与天蓝高光线；顶部八角徽章内是翡翠菱形核心与两道环形回生箭头；中央为金属渐变 REDEPLOY 大字与「复活 · 重返战场」副标。',
  usage: '玩家阵亡 4 s 后在停机坪复活时于屏幕顶部中央滑入（建议宽 360–560 px），停留 2.2 s 后淡出；同时播放复活序列帧与复活冲击环。',
};

export function spawnBannerSpec(kind: SpawnFlowKind): SpawnBannerSpec {
  return kind === 'deploy' ? DEPLOY_BANNER_ART : RESPAWN_BANNER_ART;
}

/* ───────────────────────── 复活倒计时环模型 ───────────────────────── */

export interface RespawnRingSpec {
  readonly key: 'respawn-ring';
  readonly name: string;
  readonly nameEn: string;
  readonly filePlayer: string;
  readonly fileEnemy: string;
  readonly masterSize: number;
  readonly textureSize: number;
  readonly scale: number;
  readonly anchor: { readonly x: number; readonly y: number };
  readonly anchorMaster: { readonly x: number; readonly y: number };
  /** 外环半径（= 倒计时进度弧半径，512 坐标系 px） */
  readonly outerRadius: number;
  /** 外环 / 进度弧主宽度（px） */
  readonly ringWidth: number;
  /** 刻度数量与内 / 外半径 */
  readonly tickCount: number;
  readonly tickInner: number;
  readonly tickOuter: number;
  /** 内虚线环半径 */
  readonly innerRingRadius: number;
  /** 中心钻石外接半径 / 内芯半径 */
  readonly coreDiamondRadius: number;
  readonly coreInnerRadius: number;
  /** 最大外沿半径（含描边）与安全边 */
  readonly maxRadius: number;
  readonly safeMargin: number;
  readonly seed: number;
  readonly designNote: string;
  readonly usage: string;
}

export const RESPAWN_RING_ART: RespawnRingSpec = {
  key: 'respawn-ring',
  name: '复活倒计时环',
  nameEn: 'RESPAWN COUNTDOWN RING',
  filePlayer: 'respawn-ring-player.png',
  fileEnemy: 'respawn-ring-enemy.png',
  masterSize: RESPAWN_RING_MASTER_SIZE,
  textureSize: RESPAWN_RING_TEXTURE_SIZE,
  scale: RESPAWN_RING_SCALE,
  anchor: { x: RESPAWN_RING_ANCHOR.x, y: RESPAWN_RING_ANCHOR.y },
  anchorMaster: { x: RESPAWN_RING_ANCHOR_MASTER.x, y: RESPAWN_RING_ANCHOR_MASTER.y },
  outerRadius: 224,
  ringWidth: 13,
  tickCount: 24,
  tickInner: 184,
  tickOuter: 204,
  innerRingRadius: 154,
  coreDiamondRadius: 36,
  coreInnerRadius: 15,
  maxRadius: 236,
  safeMargin: 12,
  seed: SPAWN_ART_SEED,
  designNote:
    '阵亡等待复活期间的地面倒计时环：外圈暗轨（结构底 + 机械蓝灰）+ 24 刻度（每 6 格加长）+ 四向菱形节点 + 阵营色剩余时间进度弧（自 12 点方向顺时针收缩，弧头带菱形指示）；内圈虚线环 + 中心十字短刻度与菱形核心。',
  usage: '在己方基地停机坪（复活点）绘制（半径约 2.2 格，scale = 半径像素 ÷ 224）；progress = 剩余时间 ÷ 4 s（刚阵亡为 1 满环，复活瞬间为 0）；rotation 可随 simTime 缓慢旋转；环心叠加整秒读秒。',
};

export function respawnRingFile(side: SpawnArtSide): string {
  return side === 'player' ? RESPAWN_RING_ART.filePlayer : RESPAWN_RING_ART.fileEnemy;
}

/* ───────────────────────── 反馈规则（纯数据） ───────────────────────── */

export interface SpawnFeedbackRules {
  /** 加入战斗序列寿命（秒）= 总时长 + 末帧保持 */
  readonly deploySequenceLife: number;
  /** 复活序列寿命（秒） */
  readonly respawnSequenceLife: number;
  /** 加入战斗横幅寿命（秒） */
  readonly deployBannerLife: number;
  /** 复活横幅寿命（秒） */
  readonly respawnBannerLife: number;
  /** 入场 / 复活序列世界绘制半径（格，决定 512 帧的最大半径 240 px 映射到多少格） */
  readonly deploySequenceRadiusCells: number;
  readonly respawnSequenceRadiusCells: number;
  /** 阵亡倒计时环绘制半径（格，对应 outerRadius 224 px） */
  readonly respawnRingRadiusCells: number;
  /** 横幅入场 / 退场时长（秒） */
  readonly bannerEnterTime: number;
  readonly bannerExitTime: number;
  /** 横幅宽度：视口宽度占比 / 最大宽度（px）；复活横幅略窄 */
  readonly bannerWidthRatio: number;
  readonly bannerMaxWidth: number;
  readonly respawnBannerWidthRatio: number;
  readonly respawnBannerMaxWidth: number;
  /** 横幅距顶部的留白（px，避开顶部基地 HUD） */
  readonly bannerTopGap: number;
  /** 复活倒计时口径（秒，与玩法 RESPAWN_DELAY 一致） */
  readonly respawnDelay: number;
}

export const SPAWN_FEEDBACK: SpawnFeedbackRules = {
  deploySequenceLife: DEPLOY_LIFE,
  respawnSequenceLife: RESPAWN_LIFE,
  deployBannerLife: 2.6,
  respawnBannerLife: 2.2,
  deploySequenceRadiusCells: 3.4,
  respawnSequenceRadiusCells: 3.4,
  respawnRingRadiusCells: 2.2,
  bannerEnterTime: 0.34,
  bannerExitTime: 0.5,
  bannerWidthRatio: 0.5,
  bannerMaxWidth: 620,
  respawnBannerWidthRatio: 0.44,
  respawnBannerMaxWidth: 540,
  bannerTopGap: 62,
  respawnDelay: SPAWN_RESPAWN_DELAY,
};

/* ───────────────────────── 换算与查询（纯函数） ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

/** 世界绘制缩放：让序列帧最大半径 240 映射为 radiusCells 格（× cellPx 像素） */
export function spawnArtScaleForRadius(radiusCells: number, cellPx: number): number {
  const r = Math.max(0, Number.isFinite(radiusCells) ? radiusCells : 0);
  const c = Math.max(0, Number.isFinite(cellPx) ? cellPx : 0);
  return (r * c) / SPAWN_ART_MAX_RADIUS;
}

/** 倒计时环世界绘制缩放：让外环半径 224 映射为 radiusCells 格 */
export function respawnRingScaleForRadius(radiusCells: number, cellPx: number): number {
  const r = Math.max(0, Number.isFinite(radiusCells) ? radiusCells : 0);
  const c = Math.max(0, Number.isFinite(cellPx) ? cellPx : 0);
  return (r * c) / RESPAWN_RING_ART.outerRadius;
}

/** 时间（秒）→ 序列帧序号（0–7，越界自动夹紧） */
export function spawnSequenceFrameAt(kind: SpawnFlowKind, timeSeconds: number): number {
  const spec = spawnFlowSpec(kind);
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  if (t <= 0) return 0;
  const raw = Math.floor(t / spec.frameDuration);
  return Math.max(0, Math.min(spec.frameCount - 1, raw));
}

/** 帧序号 → 该帧起始时间（秒） */
export function spawnSequenceFrameTime(kind: SpawnFlowKind, index: number): number {
  const spec = spawnFlowSpec(kind);
  const i = Math.max(0, Math.min(spec.frameCount - 1, Math.round(Number.isFinite(index) ? index : 0)));
  return Number((i * spec.frameDuration).toFixed(2));
}

/** 帧序号 → 4 × 2 图集内的像素矩形（行优先） */
export function spawnSequenceFrameRect(index: number): { x: number; y: number; w: number; h: number } {
  const i = Math.max(0, Math.min(SPAWN_ART_FRAME_COUNT - 1, Math.round(Number.isFinite(index) ? index : 0)));
  const col = i % SPAWN_ART_COLS;
  const row = Math.floor(i / SPAWN_ART_COLS);
  return { x: col * SPAWN_ART_FRAME_SIZE, y: row * SPAWN_ART_FRAME_SIZE, w: SPAWN_ART_FRAME_SIZE, h: SPAWN_ART_FRAME_SIZE };
}

/** 帧序号 → 整段动画的归一化进度 0–1 */
export function spawnSequenceFrameProgress(index: number): number {
  const i = Math.max(0, Math.min(SPAWN_ART_FRAME_COUNT - 1, Math.round(Number.isFinite(index) ? index : 0)));
  return i / (SPAWN_ART_FRAME_COUNT - 1);
}

/** 序列记录年龄（秒）→ 末帧保持阶段的淡出透明度（1 → 0，超时归 0） */
export function spawnSequenceHoldAlpha(kind: SpawnFlowKind, age: number): number {
  const spec = spawnFlowSpec(kind);
  const t = Number.isFinite(age) ? age : 0;
  if (t <= spec.totalDuration) return 1;
  const k = (t - spec.totalDuration) / spec.hold;
  if (k >= 1 - 1e-9) return 0;
  return Math.max(0, Math.min(1, 1 - k));
}

/** 复活倒计时进度：剩余时间（秒）÷ 总延迟 → 1（刚阵亡，满环）→ 0（即将复活，空环） */
export function spawnRespawnProgress(remain: number, delay: number = SPAWN_RESPAWN_DELAY): number {
  const d = Number.isFinite(delay) && delay > 0 ? delay : SPAWN_RESPAWN_DELAY;
  const r = Number.isFinite(remain) ? remain : 0;
  return clamp01(r / d);
}

/* ───────────────────────── 文件清单（烘焙 / 预览 / 测试统一口径） ───────────────────────── */

export interface SpawnArtFileSpec {
  readonly file: string;
  readonly label: string;
  readonly size: string;
  readonly kind: 'sprite' | 'atlas' | 'metadata' | 'sheet';
  readonly note: string;
}

export const SPAWN_ART_FILES: readonly SpawnArtFileSpec[] = [
  {
    file: DEPLOY_BANNER_ART.file,
    label: DEPLOY_BANNER_ART.name,
    size: `${SPAWN_BANNER_WIDTH} × ${SPAWN_BANNER_HEIGHT}`,
    kind: 'sprite',
    note: '透明底切角横幅 · ENGAGE / 加入战斗 · 锚点居中',
  },
  {
    file: RESPAWN_BANNER_ART.file,
    label: RESPAWN_BANNER_ART.name,
    size: `${SPAWN_BANNER_WIDTH} × ${SPAWN_BANNER_HEIGHT}`,
    kind: 'sprite',
    note: '透明底切角横幅 · REDEPLOY / 复活 · 锚点居中',
  },
  {
    file: DEPLOY_SEQUENCE_ART.filePlayer,
    label: '加入战斗序列帧 · 我方',
    size: `${SPAWN_ART_ATLAS_WIDTH} × ${SPAWN_ART_ATLAS_HEIGHT}`,
    kind: 'atlas',
    note: '4 列 × 2 行 × 512 帧 · 8 帧 · 0.10s/帧 · 天蓝阵营色 + 部署金',
  },
  {
    file: DEPLOY_SEQUENCE_ART.fileEnemy,
    label: '加入战斗序列帧 · 敌方',
    size: `${SPAWN_ART_ATLAS_WIDTH} × ${SPAWN_ART_ATLAS_HEIGHT}`,
    kind: 'atlas',
    note: '4 列 × 2 行 × 512 帧 · 8 帧 · 0.10s/帧 · 玫红阵营色 + 部署金',
  },
  {
    file: RESPAWN_SEQUENCE_ART.filePlayer,
    label: '复活序列帧 · 我方',
    size: `${SPAWN_ART_ATLAS_WIDTH} × ${SPAWN_ART_ATLAS_HEIGHT}`,
    kind: 'atlas',
    note: '4 列 × 2 行 × 512 帧 · 8 帧 · 0.11s/帧 · 天蓝阵营色 + 复生翡翠',
  },
  {
    file: RESPAWN_SEQUENCE_ART.fileEnemy,
    label: '复活序列帧 · 敌方',
    size: `${SPAWN_ART_ATLAS_WIDTH} × ${SPAWN_ART_ATLAS_HEIGHT}`,
    kind: 'atlas',
    note: '4 列 × 2 行 × 512 帧 · 8 帧 · 0.11s/帧 · 玫红阵营色 + 复生翡翠',
  },
  {
    file: RESPAWN_RING_ART.filePlayer,
    label: '复活倒计时环 · 我方',
    size: `${RESPAWN_RING_TEXTURE_SIZE} × ${RESPAWN_RING_TEXTURE_SIZE}`,
    kind: 'sprite',
    note: '透明底进度环 · 天蓝满环静态样张 · 锚点居中',
  },
  {
    file: RESPAWN_RING_ART.fileEnemy,
    label: '复活倒计时环 · 敌方',
    size: `${RESPAWN_RING_TEXTURE_SIZE} × ${RESPAWN_RING_TEXTURE_SIZE}`,
    kind: 'sprite',
    note: '透明底进度环 · 玫红满环静态样张 · 锚点居中',
  },
  {
    file: 'spawn-atlas.json',
    label: '图集与帧元数据',
    size: 'JSON',
    kind: 'metadata',
    note: '锚点 / 帧矩形 / 时间轴 / 横幅规格 / 色板 / 像素自检',
  },
  {
    file: 'spawn-sheet.png',
    label: '入场与复活美术总图',
    size: '1800 × 1200',
    kind: 'sheet',
    note: '横幅 + 序列帧 + 倒计时环 + 色板一览',
  },
];

/** 加入战斗与复活美术整体元信息（供烘焙脚本 / 测试统一读取） */
export const SPAWN_ART_MODEL = {
  name: '加入战斗与复活美术',
  nameEn: 'BATTLE JOIN & RESPAWN ART',
  frameSize: SPAWN_ART_FRAME_SIZE,
  masterSize: SPAWN_ART_MASTER_SIZE,
  scale: SPAWN_ART_SCALE,
  anchor: { x: SPAWN_ART_ANCHOR[0], y: SPAWN_ART_ANCHOR[1] },
  anchorMaster: { x: SPAWN_ART_ANCHOR_MASTER[0], y: SPAWN_ART_ANCHOR_MASTER[1] },
  cols: SPAWN_ART_COLS,
  rows: SPAWN_ART_ROWS,
  frameCount: SPAWN_ART_FRAME_COUNT,
  atlasWidth: SPAWN_ART_ATLAS_WIDTH,
  atlasHeight: SPAWN_ART_ATLAS_HEIGHT,
  maxRadius: SPAWN_ART_MAX_RADIUS,
  safeMargin: SPAWN_ART_SAFE_MARGIN,
  referenceRadiusCells: SPAWN_ART_REFERENCE_RADIUS_CELLS,
  seed: SPAWN_ART_SEED,
  banner: {
    width: SPAWN_BANNER_WIDTH,
    height: SPAWN_BANNER_HEIGHT,
    masterWidth: SPAWN_BANNER_MASTER_WIDTH,
    masterHeight: SPAWN_BANNER_MASTER_HEIGHT,
    anchor: SPAWN_BANNER_ANCHOR,
  },
  ring: {
    size: RESPAWN_RING_TEXTURE_SIZE,
    masterSize: RESPAWN_RING_MASTER_SIZE,
    scale: RESPAWN_RING_SCALE,
    outerRadius: RESPAWN_RING_ART.outerRadius,
    maxRadius: RESPAWN_RING_ART.maxRadius,
  },
  feedback: SPAWN_FEEDBACK,
  files: SPAWN_ART_FILES,
} as const;
