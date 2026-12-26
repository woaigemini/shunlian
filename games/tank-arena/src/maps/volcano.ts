import { type MapState } from '../mapModel';
import {
  T_GROUND,
  T_LAVA,
  T_ROAD,
  T_RUBBLE,
  T_SAND,
  WALL_BASTION,
  WALL_BRICK,
  WALL_ROCK,
  WALL_SANDBAG,
  WALL_STEEL,
} from '../mapTerrain';
import { ContinuousMapBuilder, type MapMeta } from './builder';

/**
 * 火山口主题独立地图：《熔岩火口湖》
 * 纯连续几何：外缘圆角矩形外环玄武岩环路、椭圆形火山口环状岩浆湖、蜿蜒分叉岩浆支流、黑曜石岩墙阵、开放式 U 形防爆钢墙站房，东西两端为对称基地。
 */

function buildVolcanoMap(): MapState {
  // 原设计稿 126 × 86 格，按原设计整图等比放大到 300 × 205 格（几何仍按下述设计稿坐标书写）
  const b = new ContinuousMapBuilder('volcano', '火山口 · 熔岩火口湖', 300, 205, {
    designWidth: 126,
    designHeight: 86,
  });
  const cx = 63;
  const cy = 43;

  // 1. 外环玄武岩环路：贴地图外缘的圆角矩形连续硬道（外轮廓 116×58、内圈 100×40 → 环带宽 8–9 格）
  //    先铺环路与内圈地面，后续岩浆、建筑、桥都画在其上；西北/东北两条斜向岩浆细流由短钢桥跨过，环道全程贯通。
  b.roundedRectTerrain(T_ROAD, cx, cy, 116, 58, 10); // 外轮廓 x 5..121, y 14..72
  b.roundedRectTerrain(T_GROUND, cx, cy, 100, 40, 4); // 挖出内圈 x 13..113, y 23..63

  // 2. 中心地标：椭圆环状岩浆护城河（外 rx=22, ry=15，内 rx=17.5, ry=10.5 → 环宽 4.5 格）
  b.ringTerrain(T_LAVA, cx, cy, 22, 15, 17.5, 10.5);
  // 中心熔岩核心岛（椭圆平滑地面）
  b.ellipseTerrain(T_GROUND, cx, cy, 17.4, 10.4);

  // 3. 从火口向外蜿蜒流淌的四条岩浆支流（左右严格对称的平滑曲线带，宽 4.2 格）
  b.symRibbonTerrain(T_LAVA, [
    [18, 24],
    [30, 26.5],
    [44, 27],
    [60, 28.2],
  ], 4.2);
  b.symRibbonTerrain(T_LAVA, [
    [18, 62],
    [30, 59.5],
    [44, 59],
    [60, 57.8],
  ], 4.2);

  // 外围斜向岩浆细流（装饰与切割边路，跨过处由短钢桥通行，不封死外环快道）
  b.symTerrainPath(T_LAVA, [
    [31, 27],
    [24, 14],
    [17, 7.5],
  ], 3.6);

  // 4. 跨岩浆冷却钢桥（在岩浆全部画完后放置，确保覆盖岩浆形成安全桥面）
  // 中心环湖四桥：正东西南北桥（宽 4 格）
  b.bridge(cx - 24, cy, cx - 15, cy, 4.2); // 西桥（跨西半环）
  b.bridge(cx + 15, cy, cx + 24, cy, 4.2); // 东桥
  b.bridge(cx, cy - 17.5, cx, cy - 8.5, 4.2); // 北桥（跨北半环，伸到岛心）
  b.bridge(cx, cy + 8.5, cx, cy + 17.5, 4.2); // 南桥
  // 外圈支流上的钢桥（全部用精确左右对称原语）：外端接外环快道、内端接中圈，让核心岛四桥外侧经外环互通
  b.symBridge(22, 20, 22, 31, 4.2);
  b.symBridge(38, 22.5, 38, 31.5, 4.0);
  b.symBridge(22, 55, 22, 66, 4.2);
  b.symBridge(38, 54.5, 38, 63.5, 4.0);
  b.symBridge(52, 22, 52, 33, 4.0);
  b.symBridge(52, 53, 52, 64, 4.0);
  // 外环快道跨西北/东北斜向岩浆细流的短钢桥（沿环道方向横跨整条环带，保证外环全线贯通）
  b.symBridge(21.5, 18.5, 31.5, 18.5, 9.0);

  // 5. 核心岛内部：熔核承重柱（全图最硬）+ 黑曜石岩墙阵（可凿穿）与沙袋屏障（无圆形重柱）
  b.seg(cx, cy - 1.8, cx, cy + 1.8, 1.5, WALL_BASTION); // 中心熔核承重柱（左右自镜像）
  b.symSeg(cx - 8.6, cy - 5.8, cx - 5.4, cy - 3.4, 1.25, WALL_ROCK);
  b.symSeg(cx - 8.6, cy + 5.8, cx - 5.4, cy + 3.4, 1.25, WALL_ROCK);
  b.symSeg(cx - 12, cy - 6, cx - 12, cy - 2.5, 1.0, WALL_SANDBAG);
  b.symSeg(cx - 12, cy + 2.5, cx - 12, cy + 6, 1.0, WALL_SANDBAG);

  // 6. 外围岛块：地热发电站（开口朝东的 U 形合金防爆墙 + 站内岩墙；背墙挡断基地中线）
  b.symSeg(20.4, 38.6, 34.6, 34.9, 1.35, WALL_STEEL);
  b.symSeg(20.4, 45.0, 34.6, 48.7, 1.35, WALL_STEEL);
  b.symSeg(20.4, 38.6, 20.4, 45.0, 1.35, WALL_STEEL);
  b.symSeg(25.2, 39.6, 25.2, 42.6, 1.15, WALL_ROCK);
  // 北侧玄武岩碎石减速滩与可拆砖墙掩体
  b.symBlobTerrain(T_RUBBLE, 32, 39, 5, 3.5, { irregularity: 0.25, seed: 61 });
  b.symSeg(14, 33, 19, 34.5, 1.05, WALL_BRICK);
  b.symSeg(14, 51, 19, 49.5, 1.05, WALL_BRICK);
  // 火口外侧玄武岩砖墙掩体（位于岩浆环外缘南北两侧，不压岩浆；重炮 1 发/标准炮 3 发可炸开）
  b.symSeg(40.2, 37.2, 43.8, 35.6, 1.2, WALL_BRICK);
  b.symSeg(40.2, 48.8, 43.8, 50.4, 1.2, WALL_BRICK);
  // 外环火山灰软地
  b.symBlobTerrain(T_SAND, 45, 10, 12, 3.5, { irregularity: 0.25, seed: 62 });
  b.symBlobTerrain(T_SAND, 45, 76, 12, 3.5, { irregularity: 0.25, seed: 63 });

  // 7. 基地与出生区：基地平台 + 翼侧岩墙与沙袋（站房背墙兼作正前方中线遮蔽）
  b.roundedRectTerrain(T_GROUND, 6.41, 43, 2.4, 3.4, 0.8); // 西侧基地平台
  b.roundedRectTerrain(T_GROUND, b.mx(6.41), 43, 2.4, 3.4, 0.8); // 东侧基地平台（严格镜像）
  b.symSeg(12.4, 36.6, 15.2, 38.4, 1.5, WALL_ROCK);
  b.symSeg(12.4, 49.4, 15.2, 47.6, 1.5, WALL_ROCK);
  b.symSeg(15.5, 41, 19, 40.5, 1.1, WALL_SANDBAG);
  b.symSeg(15.5, 45, 19, 45.5, 1.1, WALL_SANDBAG);

  b.addSymLandmark('landmark', '西侧基地（玩家出生 / 复活点）', '东侧基地（敌方出生 / 复活点）', 10.2, 43, 11, 15, '基地核心落在外环玄武岩环路内侧、停机坪后方约 2.6 格；翼侧岩墙与沙袋护卫，正前方约 33 格处为地热发电站合金防爆背墙，天然遮断中线；防御炮塔 16 格射界封锁外环快道入口，标准炮可在 16–19 格反制，重炮需绕站墙压进 13 格。', '#f59e0b');
  b.addLandmark('landmark', '火山口岩浆环湖与王座岛', cx, cy, 48, 34, '椭圆形岩浆环宽约 10.7 格（触碰即毁），核心岛仅东西南北四座冷却钢桥可达；中心熔核承重柱为全图最硬结构（约 24 发重炮 / 50 发标准炮才可凿穿）。', '#ff4d1c');
  b.addLandmark('landmark', '蜿蜒岩浆支流（分割外围）', cx, 26, 100, 12, '岩浆支流向南北分叉蜿蜒，阻断直线包抄；但炮弹可飞越岩浆，隔流对射常见。', '#fb491c');
  b.addSymLandmark('building-group', '西侧地热发电站', '东侧地热发电站', 26.5, 42, 18, 15, '开口朝东的 U 形合金防爆钢墙站房 + 站内黑曜石岩墙（非闭合）：钢墙重炮 2 发、标准炮 5 发可破（机枪约 1200 发、轻炮 13 发仅低速磨损）；站内岩墙约 19 发重炮凿穿。', '#fbbf24');
  b.addLandmark('landmark', '外环玄武岩环路（高速转移带）', cx, cy, 116, 58, '沿地图外缘的圆角矩形连续玄武岩硬道，宽约 19–21 格；西北/东北斜向岩浆细流由两座短钢桥跨过，环道全程贯通，适合高速转移与标准炮远程封锁。', '#94a3b8');

  return b.finalize({ x: 7.5, y: 43 });
}

export const VOLCANO_META: MapMeta = {
  biome: 'volcano',
  name: '火山口',
  subtitle: '熔岩火口湖',
  tagline: '椭圆环状岩浆湖怀抱中心王座岛，蜿蜒熔岩支流切分外围；重炮破拆防爆钢墙能改写进攻路线。',
  highlights: [
    '连续地形：椭圆环状岩浆护城河与分叉蜿蜒岩浆流，彻底摆脱方形城池感；岩浆触车即毁但炮弹飞越。',
    '中心争夺：王座岛面积广阔但仅四座钢桥连通，外圈机枪封不住岛，需重炮架桥口威慑。',
    '墙体：全图无免疫墙与圆形障碍——地热站 U 形合金防爆钢墙重炮 2 发、标准炮 5 发可破（机枪约 1200 发、轻炮 13 发仅低速磨损）；中心岛屿黑曜石岩墙约 19 发重炮凿穿、熔核承重柱约 24 发重炮；玄武岩砖墙重炮 1 发/标准炮 3 发。',
    '基地攻防：基地核心在停机坪后方 2.6 格、落在外环环路内侧；地热站背墙挡断中线直射，炮塔 16 格射界覆盖环路入口；标准炮 16–19 格反制，重炮可炸穿站墙或绕翼压进 13 格。',
    '机动：外环玄武岩硬道（约 19–21 格宽圆角矩形环线）干净平坦，适合绕行包抄；火山碎石滩与软灰局部减速。',
  ],
  recommended: '队伍配置重炮破防爆墙与守桥；中坦在外环快道机动，步兵式坦克勿盲目冲桥。',
  build: buildVolcanoMap,
};
