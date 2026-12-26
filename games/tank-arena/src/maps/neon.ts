import { type MapState } from '../mapModel';
import {
  T_GRASS,
  T_GROUND,
  T_RIVER,
  T_ROAD,
  T_SHRUB,
  T_TREES,
  WALL_BASTION,
  WALL_BRICK,
  WALL_SANDBAG,
  WALL_STEEL,
  WALL_WOOD,
} from '../mapTerrain';
import { ContinuousMapBuilder, type MapMeta } from './builder';

/**
 * 霓虹城市主题独立地图：《霓虹星环夜》
 * 纯连续几何：环形磁悬浮光带 + 放射斜街 + 四段开放式防爆弧墙竞技场（霓虹巨塔）横跨冷却暗河，
 * 深紫夜色中霓虹青/品红/紫发光描边与生态公园绿岛交映，东西两端为对称基地。
 */

function buildNeonMap(): MapState {
  // 原设计稿 126 × 86 格，按原设计整图等比放大到 339 × 232 格（几何仍按下述设计稿坐标书写）
  const b = new ContinuousMapBuilder('neon', '霓虹城市 · 霓虹星环夜', 339, 232, {
    designWidth: 126,
    designHeight: 86,
  });
  const cx = 63;
  const cy = 43;

  // 1. 中央蜿蜒冷却暗河（致命水面，曲线平滑）
  b.symmetricChannelTerrain(T_RIVER, [
    [60.4, 1.5],
    [58.5, 14],
    [60.6, 28],
    [59.2, 43],
    [60.5, 58],
    [58.2, 73],
    [60.4, 84.5],
  ]);

  // 2. 椭圆环形磁悬光道（ring 道路，环绕中心霓虹竞技场）+ 四条放射弯曲光道
  b.ringTerrain(T_ROAD, cx, cy, 44, 33, 39.5, 28.5);
  // 四条斜向放射道路（连接外环与中心环道），上下左右对称布置
  b.symRoadPath([[14, 14], [25, 21], [38, 31]], 4.4);
  b.symRoadPath([[14, 72], [25, 65], [38, 55]], 4.4);
  b.symRoadPath([[25, 43], [42, 43], [50, 43]], 4.8);

  // 3. 跨暗河的多座霓虹栈桥（先画暗河后画栈桥，栈桥覆盖水面）
  // 竞技场外环路直接跨河段已由 ring 道路覆盖（ring 在暗河之后画，因此 ring 经过暗河处自然形成桥面！）
  // 再额外加南北两座独立栈桥供外圈小股穿插
  b.bridge(53, 12, 73, 12, 3.6);
  b.bridge(53, 74, 73, 74, 3.6);
  b.bridge(53, 25.5, 73, 25.5, 3.8);
  b.bridge(53, 60.5, 73, 60.5, 3.8);

  // 4. 中心地标：霓虹巨塔竞技场（四段开放式防暴钢墙弧屏 + 馆内承重短墙，无闭合围墙、无圆形门垛）
  // 16 边轮廓，东西两侧各留 3 边宽大门、南北各留 1 边宽门洞（跳过边集合关于中轴严格镜像），其余为 4 段 2 边弧墙
  const r = 16.2;
  const arenaPts: Array<[number, number]> = [];
  const n = 16;
  for (let i = 0; i < n; i += 1) {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    arenaPts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  const skip = [15, 0, 14, 7, 6, 8, 3, 11];
  b.polygonWall(arenaPts, 1.35, WALL_STEEL, skip);
  // 竞技场内部地面夯实为硬地，中央暗河段铺连续桥板使西东贯通
  b.ellipseTerrain(T_GROUND, cx, cy, r - 2.5, r - 2.5);
  b.bridge(cx - r, cy, cx + r, cy, 6.5); // 馆内跨河观光桥廊
  // 馆内掩体：斜向防爆短墙与吧台箱（严格左右对称）
  b.symSeg(cx - 8.4, cy - 7.0, cx - 5.6, cy - 5.8, 1.15, WALL_BASTION);
  b.symSeg(cx - 8.4, cy + 7.0, cx - 5.6, cy + 5.8, 1.15, WALL_BASTION);
  b.symSeg(cx - 6, cy - 3.2, cx - 3.5, cy - 3.2, 0.9, WALL_WOOD);
  b.symSeg(cx - 6, cy + 3.2, cx - 3.5, cy + 3.2, 0.9, WALL_WOOD);

  // 5. 外圈生态公园绿岛（紧贴外边界，四条斜路旁）
  b.symBlobTerrain(T_GRASS, 10, 27, 7, 5, { irregularity: 0.25, seed: 91 });
  b.symBlobTerrain(T_TREES, 9.5, 27, 4, 3.2, { irregularity: 0.22, seed: 92 });
  b.symBlobTerrain(T_GRASS, 10, 59, 7, 5, { irregularity: 0.25, seed: 93 });
  b.symBlobTerrain(T_SHRUB, 12, 59.5, 4, 3, { irregularity: 0.2, seed: 94 });

  // 6. 外环之间斜向场馆建筑组（开放式 L 形砖墙，朝街口敞开，无闭合围合）
  b.symSeg(19.6, 13.6, 33.2, 8.4, 1.05, WALL_BRICK);
  b.symSeg(33.2, 8.4, 32.2, 4.4, 1.05, WALL_BRICK);
  b.symSeg(19.6, 72.4, 33.2, 77.6, 1.05, WALL_BRICK);
  b.symSeg(33.2, 77.6, 32.2, 81.6, 1.05, WALL_BRICK);
  // 内环与外环之间的中腰小店（斜向 L 形砖墙）
  b.symSeg(24.0, 38.6, 30.6, 34.6, 1.0, WALL_BRICK);
  b.symSeg(30.6, 34.6, 32.4, 37.2, 1.0, WALL_BRICK);
  b.symSeg(24.0, 47.4, 30.6, 51.4, 1.0, WALL_BRICK);
  b.symSeg(30.6, 51.4, 32.4, 48.8, 1.0, WALL_BRICK);

  // 7. 基地与出生区：基地平台 + 翼侧防爆短墙与沙袋 + 主街两侧防爆短墙
  b.roundedRectTerrain(T_ROAD, 6.03, 43, 2.4, 3.4, 0.8); // 西侧基地平台
  b.roundedRectTerrain(T_ROAD, b.mx(6.03), 43, 2.4, 3.4, 0.8); // 东侧基地平台（严格镜像）
  b.symSeg(11.4, 38.2, 14.2, 40.0, 1.1, WALL_STEEL);
  b.symSeg(11.4, 47.8, 14.2, 46.0, 1.1, WALL_STEEL);
  b.symSeg(14, 41.5, 16.5, 41.5, 0.9, WALL_SANDBAG);
  b.symSeg(14, 44.5, 16.5, 44.5, 0.9, WALL_SANDBAG);
  // 主街两侧防爆短墙（防暴钢墙：重炮 2 发/标准炮 5 发可破拆，夹出基地正面的主街射击走廊）
  b.symSeg(33.0, 38.6, 35.6, 38.6, 1.0, WALL_STEEL);
  b.symSeg(33.0, 47.4, 35.6, 47.4, 1.0, WALL_STEEL);
  // 内外环之间新增沙袋低掩体（快速部署的临时射击位）
  b.symSeg(26.5, 29.8, 29.5, 30.8, 0.95, WALL_SANDBAG);

  b.addSymLandmark('landmark', '西侧基地（玩家出生 / 复活点）', '东侧基地（敌方出生 / 复活点）', 9.0, 43, 10, 14, '基地核心位于停机坪后方约 2.6 格、背靠边界；两翼防爆钢短墙与沙袋护卫，正面由主街两侧防爆钢短墙夹出射击走廊；防御炮塔 16 格射界覆盖主街入口，雨夜基础视野仅 20 格，标准炮可在 16–19 格反制，重炮需借场馆斜巷压进 13 格。', '#f59e0b');
  b.addLandmark('landmark', '霓虹巨塔竞技场（跨暗河王座）', cx, cy, 40, 40, '四段开放式防暴钢墙弧屏（东西宽门、南北门洞，非闭合围合）：钢墙重炮 2 发、标准炮 5 发可破（机枪约 1200 发、轻炮 13 发仅低速磨损）；馆内承重短墙为最高耐久结构（约 24 发重炮）。', '#22d3ee');
  b.addLandmark('landmark', '地下冷却暗河与栈桥群', cx, 43, 20, 82, '蛇形暗河致命，多座约 9.7–10.2 格霓虹栈桥与环路桥廊支撑多点渗透。', '#38bdf8');
  b.addLandmark('landmark', '椭圆磁悬浮外环光道', cx, cy, 90, 68, '深灰发光的环形跑道串联全城放射斜街；轮式车辆环道疾驰快但易被内线远射。', '#67e8f9');
  b.addSymLandmark('building-group', '西北霓虹夜店区', '东北霓虹夜店区', 25, 14, 24, 18, '开放式 L 形斜向场馆与小店砖墙（非闭合）：砖墙重炮 1 发、标准炮 3 发、轻炮 7 发可拆可绕（机枪约 330 发），拐角极密，轻炮与机枪压制强。', '#f472b6');
  b.addSymLandmark('landmark', '西侧公园绿岛', '东侧公园绿岛', 10, 43, 17, 40, '两处绿色公园嵌在夜色街区外缘，草丛与树木提供隐蔽包抄的视线路径。', '#4ade80');

  return b.finalize({ x: 7, y: 43 });
}

export const NEON_META: MapMeta = {
  biome: 'neon',
  name: '霓虹城市',
  subtitle: '霓虹星环夜',
  tagline: '椭圆磁悬光道环绕四段开放式防爆弧墙竞技场，深紫夜色配霓虹发光描边；场馆与斜巷让近战武器大放异彩，两端设对称基地。',
  highlights: [
    '视觉配色：深紫黑夜色地面 + 霓虹青、品红发光描边墙体，金色防爆钢墙弧屏形成赛博夜城辨识度。',
    '连续布局：椭圆环形磁悬路 + 放射弯道 + 四段开放式防爆弧墙竞技场（东西宽门、南北门洞），彻底脱离方格街区。',
    '墙体博弈：全图无免疫墙与圆形障碍——竞技场与主街防暴钢墙重炮 2 发、标准炮 5 发可破（轻炮 13 发、机枪约 1200 发仅低速磨损）；馆内巨塔承重柱约 24 发重炮才可凿穿；外围夜店砖墙重炮 1 发/标准炮 3 发、木吧台机枪 4 发/炮 1 发、沙袋轻炮 6 发/标准炮 2 发。',
    '基地攻防：基地核心在停机坪后方 2.6 格，翼侧防爆钢短墙与沙袋护卫；炮塔 16 格射界封锁主街入口，标准炮可在 16–19 格反制，重炮需借场馆斜巷压进 13 格。',
    '战术节奏：场馆拐角密集且雨夜基础视野仅 20 格，重炮伸缩、轻炮点射与机枪压制远强于远程标准炮。',
  ],
  recommended: '重炮中/重坦打竞技场与巷战破墙；多机枪轻坦在场馆和公园绿岛间游走收割。',
  build: buildNeonMap,
};
