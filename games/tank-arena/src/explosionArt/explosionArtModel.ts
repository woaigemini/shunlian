/**
 * 坦克核心殉爆（坦克爆炸）美术建模层（纯几何 / 时间轴 / 调色数据，零 DOM、零外部资产依赖）
 *
 * 对应 src/chassis/coreExplosion.ts 的核心殉爆公式（爆炸半径 R = R_0 + k_R·E + k_Rt·炮伤，单位格），
 * 为「坦克被击毁 / 驶入致命地形时的核心殉爆」设计一套可烘焙、可预览、可自动化校验的爆炸美术贴图：
 *
 * 1. 8 帧爆炸序列（128 × 128 母版 → 256 × 256 @2× 输出，锚点 (64, 64) = 爆心）：
 *    起爆闪光 → 火球初爆 → 火球盛放 → 冲击波外扩 → 火球碎裂 → 浓烟余烬 → 烟尘渐散 → 焦痕余温；
 *    每帧的冲击波环半径 / 火球半径 / 烟团 / 余烬 / 残片参数全部数据化，随进度单调推进。
 * 2. 地面焦痕贴花（explosion-scorch.png，256 × 256 @2×）：爆炸熄灭后留在地面的焦黑烧灼斑，
 *    中心焦坑 + 放射状烟熏条纹 + 分叉裂纹 + 陶瓷 / 机械残片 + 余烬微光，运行时按爆炸半径等比缩放并淡出。
 * 3. 双方阵营识别只落在冲击波环上：我方天蓝 #38BDF8 / 敌方玫红 #FB7185（与基地 / 整合版标记色一致），
 *    火球 / 烟尘 / 焦痕沿用「精密沙盘」通用火色（白热 #FFFFFF、琥珀 #FB923C、烟尘 #334155、焦痕 #120E0D）。
 *
 * 母版坐标约定：
 * - 母版 128 × 128，锚点 (64, 64) = 爆心，四周留 4 px 安全边；
 * - 最大爆炸半径 EXPLOSION_ART_MAX_RADIUS = 60 母版 px：冲击波环完全展开（1.0 倍）时恰好落在该半径，
 *   对应玩法爆炸半径 blastRadius（格）；母版比例 1 格 = 20 母版 px，参考爆炸半径 3 格；
 * - 输出贴图默认 256 × 256（2× 母版 RGBA），运行时按 scale = 爆炸半径(格) × 每格像素 ÷ 60 等比缩放。
 *
 * 美术方向【精密沙盘 · 核心殉爆】：
 * - 冲击波环为四段式阵营色弧环 + 十字刻度（呼应基地反应堆四段光环与瞄准标尺），不做无意义噪点；
 * - 火球为三层锯齿火舌（外焰深橙 → 中焰橙 → 内焰亮黄 → 白热核心），低热量帧叠加暗斑表现碎裂；
 * - 残片是陶瓷装甲 / 机械蓝灰的切角小块（带深缝描边与内侧高光），让爆炸与坦克材质同源；
 * - 只有辉光、烟尘、焦痕与余烬使用柔和径向渐变，其余均为实色填充 + 深缝描边。
 */

export type ExplosionSide = 'player' | 'enemy';
export type ExplosionVec2 = readonly [number, number];

/* ───────────────────────── 母版与换算常量 ───────────────────────── */

/** 母版边长（px）：与底盘 / 小地图母版同尺度 */
export const EXPLOSION_ART_MASTER_SIZE = 128;
/** 母版锚点：爆心（冲击波环 / 火球 / 焦痕同心） */
export const EXPLOSION_ART_ANCHOR: ExplosionVec2 = [64, 64];
/** 烘焙贴图默认边长（2× 母版） */
export const EXPLOSION_ART_TEXTURE_SIZE = 256;
export const EXPLOSION_ART_TEXTURE_SCALE = EXPLOSION_ART_TEXTURE_SIZE / EXPLOSION_ART_MASTER_SIZE;
/** 最大爆炸半径（母版 px）：冲击波环完全展开（1.0 倍）时的半径，对应玩法爆炸半径 blastRadius（格） */
export const EXPLOSION_ART_MAX_RADIUS = 60;
/** 母版比例：1 格 = 20 母版 px（60 母版 px = 3 格参考爆炸半径） */
export const EXPLOSION_ART_PX_PER_CELL = 20;
/** 参考爆炸半径（格）：母版下 60 px 对应的格数 */
export const EXPLOSION_ART_REFERENCE_RADIUS_CELLS = EXPLOSION_ART_MAX_RADIUS / EXPLOSION_ART_PX_PER_CELL;
/** 爆炸动画总时长（秒）：与整合版 explode 事件 life 0.95 s 同口径 */
export const EXPLOSION_ART_DURATION = 0.95;
/** 爆炸序列帧数 */
export const EXPLOSION_ART_FRAME_COUNT = 8;

/* ───────────────────────── 调色（与底盘 / 武器 / 基地精密沙盘色系一致） ───────────────────────── */

export const EXPLOSION_ART_PALETTE = {
  /** 精密沙盘共用材质色（与 CHASSIS_PALETTE / WEAPON_PALETTE 同值） */
  structure: '#0B1424',
  mechanical: '#1B2940',
  mechanicalHi: '#2E4364',
  mechanicalLight: '#46618A',
  ceramic: '#C7D3E4',
  ceramicShade: '#8EA0BA',
  highlight: '#EDF3FB',
  seam: '#07101E',
  /** 火球与余烬 */
  coreHot: '#FFFFFF',
  flash: '#FEF9C3',
  fireLight: '#FDE68A',
  fireMid: '#FBBF24',
  fire: '#F97316',
  fireDeep: '#9A3412',
  fireDark: '#7C2D12',
  ember: '#FB923C',
  /** 烟尘与焦痕 */
  smoke: '#334155',
  smokeDeep: '#1E293B',
  scorch: '#120E0D',
  debris: '#0E1626',
  void: '#070D19',
  /** 阵营识别色（与 BASE_ART_FACTIONS / 整合版标记色一致） */
  player: '#38BDF8',
  playerLight: '#7DD3FC',
  playerDeep: '#0C4A6E',
  enemy: '#FB7185',
  enemyLight: '#FDA4AF',
  enemyDeep: '#881337',
} as const;

export interface ExplosionFactionArt {
  readonly side: ExplosionSide;
  readonly name: string;
  readonly nameEn: string;
  /** 冲击波环主识别色 */
  readonly accent: string;
  /** 冲击波环内圈高光 / 十字刻度 */
  readonly accentLight: string;
  readonly accentDeep: string;
  readonly designNote: string;
}

export const EXPLOSION_ART_FACTIONS: Readonly<Record<ExplosionSide, ExplosionFactionArt>> = {
  player: {
    side: 'player',
    name: '我方殉爆',
    nameEn: 'ALLIED DETONATION',
    accent: '#38BDF8',
    accentLight: '#7DD3FC',
    accentDeep: '#0C4A6E',
    designNote: '我方坦克核心殉爆：四段式冲击波环与十字刻度使用天蓝 #38BDF8 / #7DD3FC，与基地阵营识别同口径。',
  },
  enemy: {
    side: 'enemy',
    name: '敌方殉爆',
    nameEn: 'HOSTILE DETONATION',
    accent: '#FB7185',
    accentLight: '#FDA4AF',
    accentDeep: '#881337',
    designNote: '敌方坦克核心殉爆：四段式冲击波环与十字刻度使用玫红 #FB7185 / #FDA4AF，与基地阵营识别同口径。',
  },
};

/* ───────────────────────── 序列帧模型 ───────────────────────── */

export interface ExplosionFrameModel {
  readonly index: number;
  readonly key: string;
  readonly label: string;
  readonly nameEn: string;
  /** 该帧在总时长中的归一化起点（含） */
  readonly start: number;
  /** 该帧在总时长中的归一化终点（不含；末帧含 1） */
  readonly end: number;
  /** 冲击波环半径（占最大爆炸半径比例 0–1） */
  readonly shockRadius: number;
  /** 冲击波环不透明度 0–1 */
  readonly shockAlpha: number;
  /** 冲击波环主弧宽度（母版 px） */
  readonly shockWidth: number;
  /** 火球外缘半径（占最大爆炸半径比例 0–1；0 = 已熄灭） */
  readonly fireballRadius: number;
  /** 火球热量 0–1：1 = 白热，越低越偏暗橙并在火球内出现暗斑 */
  readonly fireballHeat: number;
  /** 白热核心半径（占最大爆炸半径比例 0–1；0 = 无核心） */
  readonly coreRadius: number;
  /** 起爆十字星芒长度（母版 px；0 = 无星芒） */
  readonly flareLength: number;
  /** 装甲 / 机械残片数量 */
  readonly debris: number;
  /** 残片飞散半径（占最大爆炸半径比例 0–1） */
  readonly debrisRadius: number;
  /** 残片不透明度 0–1 */
  readonly debrisAlpha: number;
  /** 烟团数量 */
  readonly smoke: number;
  /** 烟团扩散半径（占最大爆炸半径比例 0–1） */
  readonly smokeRadius: number;
  /** 烟团不透明度 0–1 */
  readonly smokeAlpha: number;
  /** 余烬数量 */
  readonly embers: number;
  /** 地面焦痕不透明度 0–1 */
  readonly scorchAlpha: number;
  /** 帧说明（预览页 / 总图展示用） */
  readonly note: string;
}

/**
 * 8 帧核心殉爆序列（时间轴连续覆盖 0–1，参数随帧推进：冲击波环单调外扩、火球先胀后碎、
 * 热量单调下降、烟尘先增后散、残片单调外抛）。
 */
export const EXPLOSION_ART_FRAMES: readonly ExplosionFrameModel[] = [
  {
    index: 0,
    key: 'flash',
    label: '起爆闪光',
    nameEn: 'DETONATION FLASH',
    start: 0,
    end: 0.1,
    shockRadius: 0.3,
    shockAlpha: 0.95,
    shockWidth: 3.2,
    fireballRadius: 0.22,
    fireballHeat: 1,
    coreRadius: 0.14,
    flareLength: 36,
    debris: 0,
    debrisRadius: 0,
    debrisAlpha: 0,
    smoke: 0,
    smokeRadius: 0,
    smokeAlpha: 0,
    embers: 10,
    scorchAlpha: 0.1,
    note: '核心白热闪爆：白热核心 + 四向十字星芒 + 阵营色冲击波初环，坦克轮廓被瞬间吞没。',
  },
  {
    index: 1,
    key: 'burst',
    label: '火球初爆',
    nameEn: 'FIREBALL BURST',
    start: 0.1,
    end: 0.22,
    shockRadius: 0.42,
    shockAlpha: 0.92,
    shockWidth: 2.9,
    fireballRadius: 0.36,
    fireballHeat: 0.96,
    coreRadius: 0.14,
    flareLength: 22,
    debris: 6,
    debrisRadius: 0.42,
    debrisAlpha: 1,
    smoke: 0,
    smokeRadius: 0,
    smokeAlpha: 0,
    embers: 16,
    scorchAlpha: 0.2,
    note: '火球破壳而出：白热核心外包橙红火舌，首批陶瓷 / 机械残片向外飞散。',
  },
  {
    index: 2,
    key: 'bloom',
    label: '火球盛放',
    nameEn: 'FIREBALL BLOOM',
    start: 0.22,
    end: 0.36,
    shockRadius: 0.56,
    shockAlpha: 0.88,
    shockWidth: 2.6,
    fireballRadius: 0.5,
    fireballHeat: 0.88,
    coreRadius: 0.12,
    flareLength: 8,
    debris: 10,
    debrisRadius: 0.56,
    debrisAlpha: 1,
    smoke: 2,
    smokeRadius: 0.36,
    smokeAlpha: 0.2,
    embers: 20,
    scorchAlpha: 0.3,
    note: '火球快速膨胀：三层锯齿火舌 + 白热核心，四段式冲击波环成形，残片与余烬加速外抛。',
  },
  {
    index: 3,
    key: 'shockwave',
    label: '冲击波外扩',
    nameEn: 'SHOCKWAVE EXPANSION',
    start: 0.36,
    end: 0.5,
    shockRadius: 0.72,
    shockAlpha: 0.8,
    shockWidth: 2.2,
    fireballRadius: 0.52,
    fireballHeat: 0.76,
    coreRadius: 0.09,
    flareLength: 0,
    debris: 14,
    debrisRadius: 0.68,
    debrisAlpha: 1,
    smoke: 4,
    smokeRadius: 0.5,
    smokeAlpha: 0.34,
    embers: 22,
    scorchAlpha: 0.4,
    note: '火球膨胀至峰值（0.52 倍爆炸半径）：阵营色冲击波环推进至 0.72 倍，黑烟开始从火球内部翻出。',
  },
  {
    index: 4,
    key: 'breakup',
    label: '火球碎裂',
    nameEn: 'FIREBALL BREAKUP',
    start: 0.5,
    end: 0.64,
    shockRadius: 0.86,
    shockAlpha: 0.62,
    shockWidth: 1.8,
    fireballRadius: 0.44,
    fireballHeat: 0.58,
    coreRadius: 0.05,
    flareLength: 0,
    debris: 16,
    debrisRadius: 0.8,
    debrisAlpha: 1,
    smoke: 6,
    smokeRadius: 0.62,
    smokeAlpha: 0.48,
    embers: 20,
    scorchAlpha: 0.48,
    note: '火球碎裂成暗橙火块并被黑烟侵蚀，冲击波环接近满半径，残片飞至外圈。',
  },
  {
    index: 5,
    key: 'smoke',
    label: '浓烟余烬',
    nameEn: 'SMOKE & EMBERS',
    start: 0.64,
    end: 0.78,
    shockRadius: 1,
    shockAlpha: 0.4,
    shockWidth: 1.5,
    fireballRadius: 0.3,
    fireballHeat: 0.38,
    coreRadius: 0,
    flareLength: 0,
    debris: 14,
    debrisRadius: 0.88,
    debrisAlpha: 0.9,
    smoke: 8,
    smokeRadius: 0.76,
    smokeAlpha: 0.64,
    embers: 16,
    scorchAlpha: 0.54,
    note: '冲击波环抵达满半径（1.0 倍爆炸半径）并转淡，浓烟占据爆心，余烬四散。',
  },
  {
    index: 6,
    key: 'embers',
    label: '烟尘渐散',
    nameEn: 'EMBER DRIFT',
    start: 0.78,
    end: 0.9,
    shockRadius: 1,
    shockAlpha: 0.22,
    shockWidth: 1.2,
    fireballRadius: 0.16,
    fireballHeat: 0.22,
    coreRadius: 0,
    flareLength: 0,
    debris: 10,
    debrisRadius: 0.92,
    debrisAlpha: 0.72,
    smoke: 7,
    smokeRadius: 0.88,
    smokeAlpha: 0.58,
    embers: 10,
    scorchAlpha: 0.5,
    note: '冲击波环只剩淡淡一圈，烟团扩散变淡，余烬与残片逐渐落地。',
  },
  {
    index: 7,
    key: 'residue',
    label: '焦痕余温',
    nameEn: 'SCORCH RESIDUE',
    start: 0.9,
    end: 1,
    shockRadius: 1,
    shockAlpha: 0,
    shockWidth: 0.8,
    fireballRadius: 0,
    fireballHeat: 0,
    coreRadius: 0,
    flareLength: 0,
    debris: 6,
    debrisRadius: 0.94,
    debrisAlpha: 0.5,
    smoke: 4,
    smokeRadius: 1,
    smokeAlpha: 0.36,
    embers: 5,
    scorchAlpha: 0.42,
    note: '爆炸熄灭：地面留下焦痕、残片与几点余烬，随后由焦痕贴花接管。',
  },
];

/* ───────────────────────── 焦痕贴花模型 ───────────────────────── */

export interface ExplosionScorchModel {
  readonly file: string;
  readonly label: string;
  readonly nameEn: string;
  /** 焦痕主斑半径（母版 px，≤ 最大爆炸半径） */
  readonly radius: number;
  /** 放射状烟熏条纹数量 */
  readonly sootRays: number;
  /** 分叉裂纹数量 */
  readonly cracks: number;
  /** 散落残片数量 */
  readonly debrisBits: number;
  /** 余烬数量 */
  readonly embers: number;
  readonly note: string;
}

export const EXPLOSION_ART_SCORCH: ExplosionScorchModel = {
  file: 'explosion-scorch.png',
  label: '地面焦痕贴花',
  nameEn: 'SCORCH DECAL',
  radius: 54,
  sootRays: 11,
  cracks: 6,
  debrisBits: 8,
  embers: 5,
  note: '爆炸熄灭后残留在地面的焦黑烧灼斑：中心焦坑 + 放射状烟熏条纹 + 分叉裂纹 + 陶瓷 / 机械残片 + 余烬微光；运行时以爆炸半径等比缩放并随存活时间淡出。',
};

/* ───────────────────────── 换算与查询 ───────────────────────── */

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

/**
 * 运行时缩放系数：把爆炸贴图从母版 px 缩放到屏幕 px。
 * 让冲击波环完全展开（1.0 倍）时的半径 = 爆炸半径（格）× 每格像素。
 */
export function explosionArtScaleForRadius(radiusCells: number, cellPx: number): number {
  const r = Math.max(0, Number.isFinite(radiusCells) ? radiusCells : 0);
  const c = Math.max(0, Number.isFinite(cellPx) ? cellPx : 0);
  return (r * c) / EXPLOSION_ART_MAX_RADIUS;
}

/** 进度（0–1）→ 序列帧序号（0–7）；越界与非法输入被钳制 */
export function explosionFrameAt(progress: number): number {
  const p = clamp01(progress);
  for (let i = EXPLOSION_ART_FRAMES.length - 1; i >= 0; i -= 1) {
    if (p >= EXPLOSION_ART_FRAMES[i].start) return i;
  }
  return 0;
}

/** 按序号取序列帧模型（越界 / 非法输入被钳制到 0–7） */
export function explosionFrameModel(index: number): ExplosionFrameModel {
  const n = Number.isFinite(index) ? Math.round(index) : 0;
  const i = Math.min(EXPLOSION_ART_FRAMES.length - 1, Math.max(0, n));
  return EXPLOSION_ART_FRAMES[i];
}

/** 按进度取序列帧模型 */
export function explosionFrameAtProgress(progress: number): ExplosionFrameModel {
  return explosionFrameModel(explosionFrameAt(progress));
}

/** 序列帧的秒级时间区间（供预览页 / 图集元数据使用） */
export function explosionFrameTimeRange(frame: ExplosionFrameModel): { start: number; end: number } {
  return {
    start: Number((frame.start * EXPLOSION_ART_DURATION).toFixed(4)),
    end: Number((frame.end * EXPLOSION_ART_DURATION).toFixed(4)),
  };
}

/** 爆炸美术整体元信息（供烘焙脚本 / 测试统一读取） */
export const EXPLOSION_ART_MODEL = {
  masterSize: EXPLOSION_ART_MASTER_SIZE,
  anchor: EXPLOSION_ART_ANCHOR,
  textureSize: EXPLOSION_ART_TEXTURE_SIZE,
  textureScale: EXPLOSION_ART_TEXTURE_SCALE,
  maxRadius: EXPLOSION_ART_MAX_RADIUS,
  pxPerCell: EXPLOSION_ART_PX_PER_CELL,
  referenceRadiusCells: EXPLOSION_ART_REFERENCE_RADIUS_CELLS,
  duration: EXPLOSION_ART_DURATION,
  frameCount: EXPLOSION_ART_FRAME_COUNT,
  scorch: EXPLOSION_ART_SCORCH,
} as const;
