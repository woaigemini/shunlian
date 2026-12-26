import { type MapState } from '../mapModel';
import {
  T_GROUND,
  T_ICE,
  T_ROAD,
  T_SNOW,
  T_TREES,
  WALL_ICE,
  WALL_ROCK,
  WALL_SANDBAG,
  WALL_WOOD,
} from '../mapTerrain';
import { ContinuousMapBuilder, type MapMeta } from './builder';

/**
 * 雪山主题独立地图：《白毛风冰谷》
 * 纯连续几何：蜿蜒深雪风雪谷、不规则平滑冰湖、弧形冰晶坝、斜向冰岩墙与墨绿雪松林，东西两端为对称基地。
 */

function buildSnowMap(): MapState {
  // 原设计稿 120 × 88 格，按原设计整图等比放大到 341 × 250 格（几何仍按下述设计稿坐标书写）
  const b = new ContinuousMapBuilder('snow', '雪山 · 白毛风冰谷', 341, 250, {
    designWidth: 120,
    designHeight: 88,
  });
  const cx = 60;
  const cy = 44;

  // 1. 上下两条蜿蜒深雪走廊（连续平滑曲线带，进入后屏幕视野 ×0.55）
  b.symRibbonTerrain(
    T_SNOW,
    [
      [1.5, 14],
      [18, 12.5],
      [36, 15.5],
      [60, 13],
    ],
    10.5,
  );
  b.symRibbonTerrain(
    T_SNOW,
    [
      [1.5, 75],
      [20, 77.5],
      [40, 74],
      [60, 76],
    ],
    10,
  );

  // 2. 中央大冰湖（有机平滑椭圆与次椭圆叠加成天然湖湾），中间一座弧形的冰碛石脊小岛链
  b.ellipseTerrain(T_ICE, cx, cy, 36, 16);
  b.symEllipseTerrain(T_ICE, cx - 22, cy - 3, 14, 11, 15);
  // 湖心纵向月牙硬雪沙洲（把冰湖分成上下两个滑冰湾，沙洲不缩视野且不打滑）
  b.closedContourTerrain(T_GROUND, [
    [cx - 3.2, cy - 11],
    [cx - 1.5, cy - 5],
    [cx - 2.5, cy],
    [cx - 1.2, cy + 5],
    [cx - 3.0, cy + 11],
    [cx + 3.0, cy + 11],
    [cx + 1.2, cy + 5],
    [cx + 2.5, cy],
    [cx + 1.5, cy - 5],
    [cx + 3.2, cy - 11],
  ]);
  // 沙洲上的短冻岩墙掩体（可被约 19 发重炮凿穿，常规交战等同硬掩体；左右自镜像）
  b.seg(cx - 1.0, cy - 6.5, cx + 1.0, cy - 6.5, 1.2, WALL_ROCK);
  b.seg(cx - 1.0, cy + 6.5, cx + 1.0, cy + 6.5, 1.2, WALL_ROCK);

  // 冰湖上的斜向冰壁与冻岩墙（漂移对炮时的开口掩体：冰壁一炮即碎，冻岩需持续攻城火力）
  b.symSeg(31.6, cy - 8.6, 34.2, cy - 7.4, 1.3, WALL_ICE);
  b.symSeg(37.6, cy + 7.8, 40.4, cy + 9.2, 1.3, WALL_ICE);
  b.symSeg(44.8, cy - 5.4, 47.2, cy - 3.6, 1.2, WALL_ROCK);
  b.symSeg(44.8, cy + 4.6, 47.2, cy + 6.4, 1.2, WALL_ROCK);

  // 3. 弧形冰晶薄墙坝（可一炮轰碎的冰墙，环绕冰湖南北岸局部，留出天然缺口也可破壁）
  // 北冰坝（左半多段弧排布，自动镜像到右半）
  const northIcePts: Array<[number, number]> = [
    [22, 29],
    [28, 27.5],
    [34, 26.8],
    [40, 27.2],
  ];
  for (let i = 0; i < northIcePts.length - 1; i += 1) {
    if (i === 1) continue; // 留出一个天然缺口
    const [x1, y1] = northIcePts[i];
    const [x2, y2] = northIcePts[i + 1];
    b.symSeg(x1, y1, x2, y2, 1.05, WALL_ICE);
  }
  // 南冰坝
  const southIcePts: Array<[number, number]> = [
    [24, 60],
    [30, 61],
    [36, 61.2],
    [42, 60.5],
  ];
  for (let i = 0; i < southIcePts.length - 1; i += 1) {
    if (i === 2) continue;
    const [x1, y1] = southIcePts[i];
    const [x2, y2] = southIcePts[i + 1];
    b.symSeg(x1, y1, x2, y2, 1.05, WALL_ICE);
  }

  // 4. 分隔雪山南北的弧状山脊（冻岩脊 + 冰脊组合，留出多个宽山口；无圆形巨岩）
  b.symSeg(9.8, 27.6, 14.6, 30.4, 1.9, WALL_ROCK);
  b.symSeg(16.4, 27.2, 20.2, 29.6, 1.6, WALL_ICE); // 近气象站冰脊：轻炮 2 发/标准炮 1 发可开捷径
  b.symSeg(48, 26, 55, 25.5, 2.2, WALL_ROCK); // 中央北侧山口在 x42..48 之间（净宽约 8 格）
  b.symSeg(13.4, 57.8, 18.4, 61.2, 1.8, WALL_ROCK);
  b.symSeg(47.4, 60.6, 52.4, 63.4, 1.6, WALL_ICE); // 冰湖南缘冰脊：可破壁抄近路
  // 中央山脊横向连接段，避免堵死中路
  b.symSeg(55.5, 22.8, 58.2, 22.4, 2.0, WALL_ROCK);
  b.symSeg(55.5, 65.2, 58.2, 65.6, 2.0, WALL_ROCK);

  // 5. 雪松林（有机林团落在深雪中，树林+深雪双重视线压制）
  b.symBlobTerrain(T_TREES, 24, 75, 7, 3.8, { irregularity: 0.28, seed: 51 });
  b.symBlobTerrain(T_TREES, 42, 76, 6.5, 3.5, { irregularity: 0.25, seed: 52 });
  b.symBlobTerrain(T_TREES, 34, 12.5, 6.5, 3.2, { irregularity: 0.25, seed: 53 });

  // 6. 建筑组：极地气象站（开放式 L 形冻岩主墙 + 雪屋木附墙）与雪林木屋营地（开放式 L 形木墙）
  // 把气象站地面清成冻土硬地（覆盖在深雪带上的一小块硬地，便于站内机动）
  b.symEllipseTerrain(T_GROUND, 24, 24, 6.5, 5);
  b.symSeg(19.4, 20.8, 28.8, 22.2, 1.3, WALL_ROCK);
  b.symSeg(28.8, 22.2, 28.2, 25.6, 1.3, WALL_WOOD);
  // 雪林木屋营地：L 形木墙 + 外侧沙袋短墙
  b.symSeg(22.0, 64.6, 31.4, 65.8, 1.05, WALL_WOOD);
  b.symSeg(31.4, 65.8, 30.8, 70.4, 1.05, WALL_WOOD);
  b.symSeg(33.6, 66.6, 36.8, 65.4, 1.05, WALL_SANDBAG);
  // 南北深雪走廊新增冰晶掩体（可一炮炸开改变近战走廊掩体格局）
  b.symSeg(26.5, 11.0, 30.5, 11.8, 0.95, WALL_ICE);
  b.symSeg(27.5, 76.8, 31.5, 76.0, 0.95, WALL_ICE);

  // 7. 基地与出生区：基地平台 + 冻土硬地 + 翼侧岩墙与沙袋
  b.symEllipseTerrain(T_GROUND, 8, 44, 8.5, 11);
  b.roundedRectTerrain(T_ROAD, 6.09, 44, 2.4, 3.4, 0.8); // 西侧基地平台
  b.roundedRectTerrain(T_ROAD, b.mx(6.09), 44, 2.4, 3.4, 0.8); // 东侧基地平台（严格镜像）
  b.symSeg(13.8, 39.4, 16.8, 38.8, 1.3, WALL_ROCK);
  b.symSeg(13.8, 48.6, 16.8, 49.2, 1.3, WALL_ROCK);
  b.symSeg(16, 42, 19, 42.5, 1.1, WALL_SANDBAG);
  b.symSeg(16, 46, 19, 45.5, 1.1, WALL_SANDBAG);

  b.addSymLandmark('landmark', '西侧基地（玩家出生 / 复活点）', '东侧基地（敌方出生 / 复活点）', 9.4, 44, 10, 14, '基地核心位于冻土硬地出生区、停机坪后方约 2.6 格；翼侧冻岩墙（约 19 发重炮可凿穿）与沙袋护卫、两翼留通道。雪山基础屏幕视野仅 16 格，小于炮塔 16 格射界，进攻方进入 16 格即会被炮塔点名，重炮需借翼侧岩墙压进 13 格。', '#f59e0b');
  b.addLandmark('landmark', '北线白毛风深雪谷（屏幕视野 ×0.55）', cx, 13, 116, 14, '雪山基础屏幕视野 16 格，深雪中再乘 0.55 只剩约 8.8 格：标准炮远射失效，重炮与机枪近战称王。', '#38bdf8');
  b.addLandmark('landmark', '月牙冰湖（低抓地漂移决斗场）', cx, 44, 76, 34, '冰面抓地力仅 0.42 易打滑，但冰面不缩屏幕视野；湖心硬雪沙洲贯通南北并有两段冻岩掩体；湖上冰壁一炮即碎，冻岩墙需持续攻城。', '#22d3ee');
  b.addSymLandmark('landmark', '西弧冰晶薄墙坝', '东弧冰晶薄墙坝', 32, 27.5, 24, 6, '弧形冰晶雪壁可一炮轰碎（机枪 6 发、轻炮 2 发、标准炮/重炮 1 发），从缺口或破口冲上冰湖抄近路。', '#67e8f9');
  b.addLandmark('landmark', '南线雪松深雪潜伏林', cx, 75, 116, 14, '深雪缩视野叠加雪松挡视线与减速，轻装车近身伏击的绝佳盲区。', '#16a34a');
  b.addSymLandmark('building-group', '极地气象站（冻岩主墙 + 木附墙）', '东极地气象站', 24, 24, 14, 11, '开放式 L 形冻岩主墙 + 雪屋木附墙（开口朝西南）：冻岩约 19 发重炮 / 40 发标准炮可凿穿，木墙机枪 4 发 / 炮 1 发即穿；站内冻土硬地保证重坦转身顺畅。', '#94a3b8');
  b.addSymLandmark('building-group', '雪林木屋营地', '东侧雪林木屋营地', 26, 64, 14, 10, '开放式 L 形雪屋木墙营地：机枪 4 发 / 炮 1 发即可扫穿，适合作为临时视线遮挡；外侧沙袋需轻炮 6 发/标准炮 2 发。', '#a16207');

  return b.finalize({ x: 7, y: 44 });
}

export const SNOW_META: MapMeta = {
  biome: 'snow',
  name: '雪山',
  subtitle: '白毛风冰谷',
  tagline: '风雪压缩屏幕视野：深雪区白雾茫茫只有约 8.8 格视距；中央平滑冰湖低抓地漂移对炮。',
  highlights: [
    '屏幕视野：全图风雪基础视野 16 格，蜿蜒深雪带内屏幕视野再乘 0.55（约 8.8 格），画面被白雾笼罩。',
    '武器博弈：深雪走廊里标准炮 19 格射程看不见目标，重炮（13 格满伤）与机枪（8 格）成近战霸主。',
    '连续地形：天然湖湾形冰面低抓地（×0.42）易漂移中弹；湖心月牙硬雪沙洲是快速且不打滑的中路争夺线。',
    '墙体：全图无免疫墙与圆形障碍——冰晶薄墙/冰坝/冰壁机枪 6 发、轻炮 2 发、标准炮 1 发即碎；雪屋木墙机枪 4 发/炮 1 发；冻岩脊与山脊墙可被约 19 发重炮（40 发标准炮）持续凿穿。',
    '基地攻防：基地坐落在冻土硬地出生区，核心在停机坪后方 2.6 格；炮塔 16 格射界等于雪山 16 格基础视野，进攻方须借翼侧岩墙掩护压进 13 格重炮位或拆冰墙开近路。',
  ],
  recommended: '重炮重坦/双塔中坦进深雪走廊打近战；轻坦配标准炮在冰湖外缘借冰墙掩护远射。',
  build: buildSnowMap,
};
