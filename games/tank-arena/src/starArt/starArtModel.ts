/**
 * 星道具美术建模层（纯几何 / 色板 / 伪 3D 投影，零 DOM、零外部依赖）
 *
 * 设计目标：地图四角的星不是一张平面图标，而是一枚会发光的立体星形令牌：
 * - 星体由 10 个星角轮廓点沿 Z 方向拉伸成厚 6.8 单位的星形棱柱（20 个顶点 / 12 个面）；
 * - 绕 Y 轴持续旋转，叠加轻微俯仰（tiltX）与透视投影，旋转到侧面时能看到侧壁厚度；
 * - 星体表面以“精密沙盘”语言绘制：实色金面 + 深缝描边 + 内侧高光，
 *   发光只用于光晕、轨道、粒子和拾取爆闪；
 * - 色板与现有底盘 / 武器 / 基地的深蓝机械色系兼容，星本身使用高辨识度的金色。
 *
 * 本文件只负责几何与纯函数；Canvas 绘制在 ./starArtTexture。
 */

export interface StarArtVec2 {
  x: number;
  y: number;
}

export interface StarArtVec3 {
  x: number;
  y: number;
  z: number;
}

export type StarArtFaceKind = 'front' | 'back' | 'side';

export interface StarArtFace {
  kind: StarArtFaceKind;
  /** 顶点索引（指向 StarArtMesh.vertices） */
  indices: readonly number[];
  /** 局部空间外法线（朝向星体外侧） */
  normal: StarArtVec3;
}

export interface StarArtMesh {
  vertices: readonly StarArtVec3[];
  faces: readonly StarArtFace[];
}

/** 星道具色板：金色主星体 + 深褐描边 + 暖色光晕（与精密沙盘深色背景高对比） */
export const STAR_ART_PALETTE = {
  white: '#FFFFFF',
  core: '#FFFDE7',
  goldLight: '#FEF3C7',
  gold: '#FDE047',
  goldMid: '#FACC15',
  goldDeep: '#CA8A04',
  amber: '#D97706',
  ember: '#B45309',
  edge: '#78350F',
  edgeDeep: '#451A03',
  ground: '#0B1424',
  glow: '#FEF08A',
  glowWarm: '#FBBF24',
  spark: '#FDE68A',
  shadow: '#020617',
  warn: '#FB923C',
} as const;

/**
 * 母版与动画参数：
 * - 坐标单位 = 64 × 64 母版 px；anchor (32, 52) = 星落地面的锚点；
 * - 星体在锚点上方 hoverHeight 处浮动，地面环 / 影子 / 光柱都以锚点为基准；
 * - spinSpeed 为绕 Y 轴角速度（rad/s），约 4.2s 转一圈；
 * - depth 是星形棱柱厚度，保证转成侧身时仍能看到立体厚度。
 */
export const STAR_ART_MODEL = {
  masterSize: 64,
  anchor: [32, 52] as const,
  outerRadius: 23,
  innerRadius: 9.8,
  depth: 6.8,
  projectionDistance: 92,
  tiltX: -0.18,
  spinSpeed: 1.5,
  hoverHeight: 16,
  bobAmplitude: 2.8,
  groundRingRadius: 27,
  orbitRadius: 31,
  orbitFlatten: 0.32,
  /** 星本体 + 光晕在母版中的安全半径（2px 安全边内） */
  safeRadius: 30,
  /** 每个星位的初始自转相位差（siteIndex × 该值） */
  spinSeedStep: 1.7,
  /** 拾取爆闪持续时间（秒） */
  pickupBurstLife: 0.55,
} as const;

/** 默认烘焙 / 预览输出边长（4× 母版） */
export const STAR_ART_TEXTURE_SIZE = 256;
export const STAR_ART_TEXTURE_SCALE = STAR_ART_TEXTURE_SIZE / STAR_ART_MODEL.masterSize;

export const STAR_ART_VERTEX_COUNT = 20;
export const STAR_ART_FACE_COUNT = 12;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(value) ? value : lo));
}

/** 星形轮廓：10 个点，外尖角 / 内凹角交替（顶部为第一个尖角，母版坐标 y 向下） */
export function starArtPerimeterPoints(
  outerRadius = STAR_ART_MODEL.outerRadius,
  innerRadius = STAR_ART_MODEL.innerRadius,
): StarArtVec2[] {
  const points: StarArtVec2[] = [];
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? Math.max(0, outerRadius) : Math.max(0, innerRadius);
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    points.push({
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius,
    });
  }
  return points;
}

export function crossStarVectors(a: StarArtVec3, b: StarArtVec3): StarArtVec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function dotStarVectors(a: StarArtVec3, b: StarArtVec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function normalizeStarVector(v: StarArtVec3): StarArtVec3 {
  const length = Math.hypot(v.x, v.y, v.z);
  if (length <= 1e-9) return { x: 0, y: 0, z: 1 };
  return { x: v.x / length, y: v.y / length, z: v.z / length };
}

function faceNormalFromVertices(vertices: readonly StarArtVec3[], indices: readonly number[]): StarArtVec3 {
  const a = vertices[indices[0]];
  const b = vertices[indices[1]];
  const c = vertices[indices[2]];
  if (!a || !b || !c) return { x: 0, y: 0, z: 1 };
  const normal = normalizeStarVector(
    crossStarVectors({ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, { x: c.x - b.x, y: c.y - b.y, z: c.z - b.z }),
  );
  // 侧面法线必须朝外：用面中心与局部原点的方向做一次朝向校正
  const center = indices.reduce(
    (acc, index) => {
      const p = vertices[index];
      return p ? { x: acc.x + p.x, y: acc.y + p.y, z: acc.z + p.z } : acc;
    },
    { x: 0, y: 0, z: 0 },
  );
  if (dotStarVectors(normal, center) < 0) {
    return { x: -normal.x, y: -normal.y, z: -normal.z };
  }
  return normal;
}

/**
 * 构建星形棱柱网格：
 * - 前 / 后各 10 个顶点（z = ±depth/2），轮廓顺序一致；
 * - 前 / 后面各 1 个面，四周 10 个侧面；
 * - 所有面法线朝外，供渲染层按视角做明暗分层。
 */
export function buildStarArtMesh(model = STAR_ART_MODEL): StarArtMesh {
  const perimeter = starArtPerimeterPoints(model.outerRadius, model.innerRadius);
  const halfDepth = model.depth / 2;
  const vertices: StarArtVec3[] = [
    ...perimeter.map((p) => ({ x: p.x, y: p.y, z: halfDepth })),
    ...perimeter.map((p) => ({ x: p.x, y: p.y, z: -halfDepth })),
  ];
  const faces: StarArtFace[] = [
    { kind: 'front', indices: Array.from({ length: 10 }, (_, i) => i), normal: { x: 0, y: 0, z: 1 } },
    {
      kind: 'back',
      indices: Array.from({ length: 10 }, (_, i) => 19 - i),
      normal: { x: 0, y: 0, z: -1 },
    },
  ];
  for (let i = 0; i < 10; i += 1) {
    const j = (i + 1) % 10;
    const indices = [i, j, 10 + j, 10 + i];
    faces.push({ kind: 'side', indices, normal: faceNormalFromVertices(vertices, indices) });
  }
  return { vertices, faces };
}

/**
 * 伪 3D 旋转：先绕 Y 轴（竖直轴）旋转 yaw，再绕 X 轴俯仰 pitch。
 * 坐标使用母版局部系：+X 向右、+Y 向下、+Z 朝向镜头。
 */
export function rotateStarPoint(point: StarArtVec3, yaw: number, pitch = 0): StarArtVec3 {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const x1 = point.x * cy + point.z * sy;
  const z1 = -point.x * sy + point.z * cy;
  const cx = Math.cos(pitch);
  const sx = Math.sin(pitch);
  return {
    x: x1,
    y: point.y * cx - z1 * sx,
    z: point.y * sx + z1 * cx,
  };
}

/** 透视投影：返回投影后的局部 x / y 与缩放系数（z 越大越靠近镜头） */
export function projectStarPoint(point: StarArtVec3, cameraDistance = STAR_ART_MODEL.projectionDistance): {
  x: number;
  y: number;
  z: number;
  scale: number;
} {
  const distance = Math.max(0.001, cameraDistance);
  const denominator = Math.max(0.001, distance - point.z);
  const scale = distance / denominator;
  return { x: point.x * scale, y: point.y * scale, z: point.z, scale };
}

/** 自转角度（rad）：siteIndex 用作相位差，同一帧所有星不会同步转动 */
export function starSpinAngle(time: number, seed = 0, speed = STAR_ART_MODEL.spinSpeed): number {
  return (Number.isFinite(time) ? time : 0) * speed + (Number.isFinite(seed) ? seed : 0) * STAR_ART_MODEL.spinSeedStep;
}

/** 上下浮动偏移（母版 px）：慢速正弦，与自转错开节奏 */
export function starBobOffset(time: number, seed = 0): number {
  return Math.sin((Number.isFinite(time) ? time : 0) * 2.2 + seed * 1.9) * STAR_ART_MODEL.bobAmplitude;
}

/** 呼吸脉冲 0–1：用于光晕、轨道与高光强度 */
export function starPulse(time: number, seed = 0): number {
  return 0.5 + 0.5 * Math.sin((Number.isFinite(time) ? time : 0) * 2.8 + seed * 2.3);
}

/** 轨道相位（rad）：让轨道粒子绕星缓慢公转 */
export function starOrbitAngle(time: number, seed = 0): number {
  return (Number.isFinite(time) ? time : 0) * 1.05 + seed * 2.1;
}

/** 把任意数值夹在 [0,1]（渲染层对 alpha / progress 的安全兜底） */
export function clampStarAlpha(value: number): number {
  return clamp(value, 0, 1);
}