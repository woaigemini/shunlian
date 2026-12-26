import { type MapState } from '../mapModel';
import {
  T_GRASS,
  T_GROUND,
  T_RIVER,
  T_ROAD,
  T_RUBBLE,
  T_SHRUB,
  T_TREES,
  WALL_BASTION,
  WALL_BRICK,
  WALL_SANDBAG,
  WALL_WOOD,
} from '../mapTerrain';
import { ContinuousMapBuilder, type MapMeta } from './builder';

/**
 * 城市主题独立地图：《斜街环岛旧城》
 * 纯连续几何：斜向十字大道与环形环岛、蜿蜒穿城运河、开放式斜角砖墙街块、街心花园，东西两端为对称基地。
 * 刻意避免正交方格棋盘：街区带倾角、有放射斜街与圆形广场。
 */

function buildCityMap(): MapState {
  // 原设计稿 128 × 88 格，按原设计整图等比放大到 336 × 231 格（几何仍按下述设计稿坐标书写）
  const b = new ContinuousMapBuilder('city', '城市 · 斜街环岛旧城', 336, 231, {
    designWidth: 128,
    designHeight: 88,
  });
  const cx = 64;
  const cy = 44;

  // 1. 穿城运河（蜿蜒连续曲线，两岸镜像保证公平）
  b.symmetricChannelTerrain(T_RIVER, [
    [59.4, 1.5],
    [57.5, 14],
    [59.2, 28],
    [57.0, 44],
    [59.4, 60],
    [57.8, 75],
    [59.5, 86.5],
  ]);

  // 2. 斜向与弯曲林荫大道（柏油路 path，连续平滑）
  // 北斜向景观大道（左下向右上倾斜，镜像右半形成对称的 V 字斜街汇向运河桥）
  b.symRoadPath([[4, 28], [20, 23], [38, 19], [64, 19]], 5.4);
  b.symRoadPath([[4, 60], [20, 65], [38, 69], [64, 69]], 5.4);
  // 中路东西大道（贯通至运河桥口，左右对称）
  b.symRoadPath([[4, 44], [26, 42], [48, 43.5], [64, 44]], 6.0);

  // 3. 跨河三桥（后画覆盖运河水面；中央大直桥两端接入环岛广场）
  b.bridge(52, 19, 76, 19, 5.0); // 北跨河大桥（接北斜街）
  b.bridge(50, 44, 78, 44, 6.2); // 中央运河大直桥
  b.bridge(52, 69, 76, 69, 5.0); // 南跨河大桥

  // 4. 圆形中央环岛广场（压在最上层：广场地面 + 喷泉花坛绿化环 + 纪念碑碑墙）
  b.ellipseTerrain(T_GROUND, cx, cy, 11, 9);
  b.ringTerrain(T_GRASS, cx, cy, 4.6, 4.6, 2.5, 2.5); // 绿化环：环形花坛草坪
  b.ellipseTerrain(T_ROAD, cx, cy, 2.5, 2.5); // 中心喷泉铺装圆台
  b.seg(cx, cy - 1.5, cx, cy + 1.5, 1.2, WALL_BASTION); // 承重纪念碑碑墙（全城最硬，约 24 发重炮可凿穿；左右自镜像）

  // 5. 建筑街区：倾角各异的开放式 L 形红砖街墙（朝街口敞开，无闭合院落、无圆形立柱）
  // 北翼西片
  b.symSeg(9.6, 17.6, 24.2, 14.0, 1.1, WALL_BRICK);
  b.symSeg(24.2, 14.0, 23.2, 9.6, 1.1, WALL_BRICK);
  // 北翼中片
  b.symSeg(32.0, 13.6, 44.4, 12.2, 1.1, WALL_BRICK);
  b.symSeg(44.4, 12.2, 43.4, 7.6, 1.1, WALL_BRICK);
  // 北中路之间的大街区（斜向 L 形街墙）
  b.symSeg(29.6, 28.6, 39.4, 36.2, 1.1, WALL_BRICK);
  b.symSeg(39.4, 36.2, 42.6, 30.2, 1.1, WALL_BRICK);
  // 南翼建筑群
  b.symSeg(10.2, 71.4, 23.6, 74.4, 1.1, WALL_BRICK);
  b.symSeg(23.6, 74.4, 24.4, 79.6, 1.1, WALL_BRICK);
  b.symSeg(33.2, 76.2, 45.2, 78.2, 1.1, WALL_BRICK);
  b.symSeg(45.2, 78.2, 44.2, 82.6, 1.1, WALL_BRICK);
  // 中路与南斜街之间
  b.symSeg(26.6, 54.4, 35.4, 60.4, 1.1, WALL_BRICK);
  b.symSeg(35.4, 60.4, 37.8, 54.8, 1.1, WALL_BRICK);
  // 街角短墙（一组承重墙 + 两组砖砌转角，替代圆形立柱）
  b.symSeg(9.2, 10.0, 11.2, 11.2, 1.0, WALL_BASTION);
  b.symSeg(26.6, 25.4, 28.8, 27.0, 1.0, WALL_BRICK);
  b.symSeg(43.2, 25.4, 45.4, 26.8, 1.0, WALL_BRICK);

  // 6. 东西对称街心公园（有机草坪、树林、灌木）
  b.symBlobTerrain(T_GRASS, 17, 49.5, 7.5, 5, { irregularity: 0.25, seed: 71 });
  b.symBlobTerrain(T_TREES, 16, 50, 4.5, 3.2, { irregularity: 0.25, seed: 72 });
  b.symBlobTerrain(T_SHRUB, 22, 47, 2.5, 2, { irregularity: 0.2, seed: 73 });
  b.symBlobTerrain(T_GRASS, 46, 82.5, 7, 3, { irregularity: 0.2, seed: 74 });

  // 7. 瓦砾废墟减速区与可拆木箱街垒、沙袋检查站
  b.symBlobTerrain(T_RUBBLE, 48, 33, 4.5, 3, { irregularity: 0.2, seed: 75 });
  b.symSeg(26, 38, 31, 37.2, 1.0, WALL_SANDBAG);
  b.symSeg(26, 50, 31, 50.8, 1.0, WALL_SANDBAG);
  b.symSeg(44, 40, 47, 40.2, 1.0, WALL_WOOD);
  b.symSeg(44, 48, 47, 47.8, 1.0, WALL_WOOD);
  // 桥头沙袋（放在桥两侧空地上）
  b.symSeg(46, 13.5, 50, 13.2, 1.05, WALL_SANDBAG);
  b.symSeg(46, 24.5, 50, 24.2, 1.05, WALL_SANDBAG);

  // 8. 基地与出生区：基地平台 + 出生点街垒（V 形红砖斜墙，开口朝东；重炮 1 发 / 标准炮 3 发可破）
  b.roundedRectTerrain(T_GROUND, 6.51, 44, 2.4, 3.4, 0.8); // 西侧基地平台
  b.roundedRectTerrain(T_GROUND, b.mx(6.51), 44, 2.4, 3.4, 0.8); // 东侧基地平台（严格镜像）
  b.symSeg(11.5, 40.5, 13.5, 42.5, 1.3, WALL_BRICK);
  b.symSeg(11.5, 45.5, 13.5, 47.5, 1.3, WALL_BRICK);
  // 街心公园外缘新增沙袋掩体（快速部署的临时射击位）
  b.symSeg(38.0, 33.5, 41.0, 34.2, 1.0, WALL_SANDBAG);

  b.addSymLandmark('landmark', '西侧基地（玩家出生 / 复活点）', '东侧基地（敌方出生 / 复活点）', 9.2, 44, 10, 14, '基地核心位于中路大道起点、停机坪后方约 2.6 格，背靠边界；两翼 V 形红砖街垒护住停机坪（重炮 1 发 / 标准炮 3 发 / 轻炮 7 发可破）、开口朝东；防御炮塔 16 格射界覆盖大道入口，标准炮可沿大道在 16–19 格反制，进攻方需沿斜街、公园绿岛或拆穿红砖街墙迂回。', '#f59e0b');
  b.addLandmark('landmark', '斜街与中央运河大桥', cx, 44, 80, 10, '约 16 格宽斜向景观大道在环岛交汇，过运河大桥视野开阔，标准炮可长街直瞄。', '#f87171');
  b.addLandmark('landmark', '蜿蜒城市运河（约 16–18 格致命水）', cx, 44, 16, 84, '曲线运河穿城而过，入水即毁；跨河依赖北、中、南三座大桥，桥面宽度充足。', '#38bdf8');
  b.addLandmark('landmark', '中央环岛喷泉广场', cx, 44, 24, 20, '环岛广场中心是承重纪念碑碑墙（约 24 发重炮 / 50 发标准炮才可凿穿）与绿化环，四周被多方向街口包夹。', '#fbbf24');
  b.addSymLandmark('building-group', '西北斜角红砖街区', '东北斜角红砖街区', 28, 18, 44, 30, '开放式 L 形斜向砖墙街区（朝街口敞开，非闭合院落）：砖墙重炮 1 发、标准炮 3 发、轻炮 7 发可轰穿（机枪约 330 发），街角承重短墙约 24 发重炮凿穿。', '#f87171');
  b.addSymLandmark('building-group', '西南斜切仓库街坊', '东南斜切仓库街坊', 29, 68, 36, 28, '开放式 L 形斜切砖墙构成的窄巷网，重炮卡拐角破墙极强势。', '#fb923c');
  b.addSymLandmark('landmark', '街心公园绿岛', '东侧街心公园绿岛', 17, 50, 16, 13, '草坪、树林与灌木遮挡视线，给装甲车提供沿街迂回时的隐蔽通道。', '#4ade80');

  return b.finalize({ x: 7.5, y: 44 });
}

export const CITY_META: MapMeta = {
  biome: 'city',
  name: '城市',
  subtitle: '斜街环岛旧城',
  tagline: '不做正交方格街：斜向林荫大道、放射斜街与环岛广场；红砖街墙可拆穿开路，承重结构与纪念碑碑墙需持续重炮攻城；两端设对称基地。',
  highlights: [
    '连续城市肌理：斜向景观大道（带倾角）、弯曲小街与环形中央环岛，街块用开放式 L 形连续墙段拼合，无方格感。',
    '破墙战术：全图无免疫墙与圆形障碍——开放式红砖街墙重炮 1 发、标准炮 3 发、轻炮 7 发即可打穿（机枪约 330 发）；街角承重短墙与纪念碑碑墙可被约 24 发重炮（50 发标准炮）凿穿；木箱货箱机枪 4 发/炮 1 发、沙袋轻炮 6 发/标准炮 2 发。',
    '基地攻防：基地核心在中路大道起点、停机坪后方 2.6 格，两翼 V 形红砖街垒护卫（重炮 1 发/标准炮 3 发可破）；炮塔 16 格射界覆盖大道入口，标准炮可沿大道 16–19 格反制，重炮需沿斜街/公园迂回压进 13 格。',
    '地形分割：蜿蜒穿城运河（致命水）把城市分为两岸，北/中/南三座桥承担跨河交通，两岸可隔河互射。',
    '视野差异：宽阔大道适合标准炮 19 格远射；街心公园树木灌木遮挡视线，窄斜巷利好重炮与轻炮。',
  ],
  recommended: '重炮中/重坦拆墙破屋与卡斜巷拐角；装甲车沿斜向大道路面高速穿插，避开广场交叉火力。',
  build: buildCityMap,
};
