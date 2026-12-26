import { type MapState } from '../mapModel';
import {
  T_GRASS,
  T_GROUND,
  T_RIVER,
  T_ROAD,
  T_RUBBLE,
  T_SAND,
  T_SHRUB,
  WALL_BRICK,
  WALL_ROCK,
  WALL_SANDBAG,
  WALL_WOOD,
} from '../mapTerrain';
import { ContinuousMapBuilder, type MapMeta } from './builder';

/**
 * 沙漠主题独立地图：《沙丘新月》
 *
 * 本轮重排重点：
 * - 四角不再留白：西北/西南各一处可守据点（风蚀石林营地、流沙驿馆），镜像到东北/东南；
 *   营地由岩墙/砖墙夹出射击位与入口卡口，接上外线便道，是绕后包抄和设伏的实打实战术点。
 * - 每段墙都有职责：营地防御（岩墙射击位 / 院落隔墙）、商道双卡口（前后两道检查站）、
 *   南北桥头（沙袋卡住桥面出口）、湖岸（岩墙掩护绕湖路线）、基地（门前照壁）。
 *   不再有只作装饰或单纯堵路的孤立短墙。
 * - 保留核心：月牙绿洲湖与湖心岛、南北两条新月商道、东西对称基地与基地门前红砂岩照壁。
 */

function buildDesertMap(): MapState {
  // 原设计稿 126 × 84 格，按原设计整图等比放大到 310 × 206 格（几何仍按下述设计稿坐标书写）
  const b = new ContinuousMapBuilder('desert', '沙漠 · 沙丘新月', 310, 206, {
    designWidth: 126,
    designHeight: 84,
  });
  const cx = 63;
  const cy = 42;

  // 1. 松沙带：贴着四角与商道外侧铺，轮式绕外线会被软沙拖慢（角落因此有取舍价值）
  b.symBlobTerrain(T_SAND, 30, 14.5, 13, 6.0, { irregularity: 0.26, seed: 11, rotationDeg: 8 });
  b.symBlobTerrain(T_SAND, 30, 69.5, 13, 6.0, { irregularity: 0.26, seed: 12, rotationDeg: -8 });
  b.symBlobTerrain(T_SAND, 15.5, 25, 7.5, 4.2, { irregularity: 0.22, seed: 13, rotationDeg: 20 });
  b.symBlobTerrain(T_SAND, 15.5, 59, 7.5, 4.2, { irregularity: 0.22, seed: 14, rotationDeg: -20 });
  b.ellipseTerrain(T_SAND, cx, 12.5, 15, 5.5);

  // 2. 两条蜿蜒硬沙商道（铺装道路类快道，弧形贯穿不直不硬）
  b.roadPath(
    [
      [5, 28],
      [24, 25],
      [45, 26.5],
      [cx, 23.5],
      [81, 26.5],
      [102, 25],
      [121, 28],
    ],
    5.2,
  );
  b.roadPath(
    [
      [5, 58],
      [26, 61],
      [47, 58],
      [cx, 61],
      [79, 58],
      [100, 61],
      [121, 58],
    ],
    5,
  );
  // 2.1 四角营地便道：把两处营地接入北/南商道，让外线包抄有清晰可走的路线
  b.symRoadPath([[19, 12], [23, 17], [27, 23]], 3.0);
  b.symRoadPath([[19, 73], [23, 69], [27, 63]], 3.0);

  // 3. 中心地标：弯月绿洲湖（有机平滑湖岸）+ 椭圆湖心绿洲岛
  b.ellipseTerrain(T_RIVER, cx, cy, 13.5, 8.8, 0);
  b.symBlobTerrain(T_RIVER, cx - 7.5, cy, 7.5, 6.5, { irregularity: 0.18, seed: 21 });
  b.ellipseTerrain(T_GRASS, cx, cy, 4.4, 3.4);
  b.ellipseTerrain(T_GROUND, cx, cy, 3.5, 2.6);
  b.bridge(cx, cy - 10.8, cx, cy - 2.0, 3.6);
  b.bridge(cx, cy + 2.0, cx, cy + 10.8, 3.6);
  b.seg(cx, cy - 1.1, cx, cy + 1.1, 0.35, WALL_ROCK);

  // 4. 湖岸草丛与灌木带（对称生态绿洲，仅作隐蔽，不挡主视野）
  b.symBlobTerrain(T_GRASS, 48.8, cy, 3.2, 6.2, { irregularity: 0.2, seed: 22 });
  b.symBlobTerrain(T_SHRUB, 49.6, 34.8, 4.0, 2.2, { irregularity: 0.2, seed: 23 });

  // 5. 西北「风蚀石林营地」（镜像东北）：可守的半开放据点
  //    北侧岩墙背靠边界挡北向火力，南侧岩墙夹出入口朝东南开向便道，内部隔墙把营地分成两个射击位；
  //    入口沙袋卡住车辆直冲，补给木箱提供近身掩体。整组墙体控制北商道西段侧翼。
  b.symBlobTerrain(T_RUBBLE, 14, 11, 12, 7.5, { irregularity: 0.3, seed: 31, rotationDeg: -8 });
  b.symSeg(4.8, 5.8, 12.0, 4.9, 0.35, WALL_ROCK);
  b.symSeg(12.0, 4.9, 16.0, 8.2, 0.35, WALL_ROCK);
  b.symSeg(5.4, 17.2, 11.0, 18.8, 0.32, WALL_ROCK);
  b.symSeg(11.0, 18.8, 15.2, 15.8, 0.32, WALL_ROCK);
  b.symSeg(8.0, 10.2, 11.6, 11.4, 0.32, WALL_ROCK);
  b.symSeg(16.6, 11.0, 19.8, 11.8, 0.3, WALL_SANDBAG);
  b.symSeg(13.8, 14.2, 16.2, 14.8, 0.26, WALL_WOOD);

  // 6. 西南「流沙驿馆」（镜像东南）：可藏车的驿馆院落
  //    砖墙 L 形正屋朝北开口，院内隔墙断开直射；木墙货棚与砖屋形成夹角，南缘沙袋守后门。
  b.symBlobTerrain(T_GRASS, 13, 72.5, 11, 7.0, { irregularity: 0.24, seed: 33 });
  b.symBlobTerrain(T_SHRUB, 10, 70.5, 4.0, 2.8, { irregularity: 0.2, seed: 34 });
  b.symBlobTerrain(T_RUBBLE, 22, 69, 5.5, 3.5, { irregularity: 0.24, seed: 35 });
  b.symSeg(4.6, 66.8, 13.8, 66.0, 0.32, WALL_BRICK);
  b.symSeg(13.8, 66.0, 13.2, 73.6, 0.32, WALL_BRICK);
  b.symSeg(7.0, 69.6, 11.0, 70.2, 0.3, WALL_BRICK);
  b.symSeg(17.4, 76.6, 23.2, 76.2, 0.28, WALL_WOOD);
  b.symSeg(23.2, 76.2, 23.6, 71.8, 0.28, WALL_WOOD);
  b.symSeg(19.0, 72.4, 21.4, 72.9, 0.24, WALL_WOOD);
  b.symSeg(6.6, 78.8, 11.2, 79.4, 0.3, WALL_SANDBAG);

  // 7. 北商道双卡口：近营地卡口先减速，中段 V 形检查站形成交叉火力
  //    近营地：路南沙袋 + 路北木箱，逼车辆走中路或被营地侧射
  b.symSeg(24.6, 27.6, 28.2, 28.4, 0.3, WALL_SANDBAG);
  b.symSeg(30.2, 23.4, 32.8, 24.0, 0.26, WALL_WOOD);
  //    中段：北侧路肩 V 形沙袋 + 南侧木箱，封锁直射走廊的侧翼停靠位
  b.symSeg(37.8, 22.6, 41.0, 21.6, 0.3, WALL_SANDBAG);
  b.symSeg(41.0, 21.6, 43.8, 23.4, 0.3, WALL_SANDBAG);
  b.symSeg(46.2, 28.8, 49.0, 29.4, 0.26, WALL_WOOD);

  // 8. 南商道双卡口：与北线镜像同构，守住南线近营地与中段两处咽喉
  b.symSeg(24.6, 56.4, 28.2, 55.6, 0.3, WALL_SANDBAG);
  b.symSeg(30.2, 61.8, 32.8, 61.2, 0.26, WALL_WOOD);
  b.symSeg(36.6, 62.6, 39.8, 63.6, 0.3, WALL_SANDBAG);
  b.symSeg(39.8, 63.6, 42.8, 61.8, 0.3, WALL_SANDBAG);
  b.symSeg(46.2, 55.6, 49.0, 55.0, 0.26, WALL_WOOD);

  // 9. 湖岸与桥头：南北桥口两组沙袋卡住桥面出口，西岸两段岩墙掩护绕湖路线
  b.symSeg(58.6, 30.6, 61.0, 31.2, 0.3, WALL_SANDBAG);
  b.symSeg(58.6, 53.4, 61.0, 52.8, 0.3, WALL_SANDBAG);
  b.symSeg(54.2, 31.8, 57.0, 33.4, 0.35, WALL_ROCK);
  b.symSeg(54.2, 52.2, 57.0, 50.6, 0.35, WALL_ROCK);

  // 10. 基地防御线：门前低矮红砂岩照壁 + 两翼沙袋，照壁挡中线、沙袋护两翼
  b.symBlobTerrain(T_SAND, 11.5, 42, 1.8, 3.2, { irregularity: 0.26, seed: 41 });
  b.roundedRectTerrain(T_ROAD, 6.44, 42, 2.4, 3.4, 0.8); // 西侧基地平台
  b.roundedRectTerrain(T_ROAD, b.mx(6.44), 42, 2.4, 3.4, 0.8); // 东侧基地平台（严格镜像）
  b.symSeg(11.5, 40.9, 11.5, 43.1, 0.6, WALL_ROCK);


  b.addSymLandmark('landmark', '西侧基地（玩家出生 / 复活点）', '东侧基地（敌方出生 / 复活点）', 9.0, 42, 10, 14,
    '基地核心位于出生停机坪后方约 2.6 格、背靠边界；正前方低矮红砂岩照壁立在门前沙丘上，挡断中线直射（岩石山体墙，可被约 19 发重炮 / 40 发标准炮凿穿），南北两翼完全开放；防御炮塔射界 16 格，进攻方可在 16–19 格标准炮反制窗口从两翼隔墙压制。', '#f59e0b');
  b.addLandmark('landmark', '月牙绿洲湖与湖心岛', cx, cy, 32, 23,
    '深潭入水即毁；湖心绿岛经南北约 8.8 格宽栈桥可达，岛中央红砂岩碑墙为硬质掩体（可被持续攻城火力凿穿）；南北桥口各有沙袋卡口，西岸两段岩墙掩护绕湖路线。', '#f59e0b');
  b.addLandmark('landmark', '北线新月商道（远射走廊）', cx, 25, 112, 11,
    '蜿蜒硬沙大道提供约 49 格连续直视线，适合标准炮远射压制；沿线设近营地卡口与中段 V 形检查站两道防线，卡口之间是交叉火力区，拆掩体或绕路肩才能推进。', '#38bdf8');
  b.addLandmark('landmark', '南线沙海迂回道', cx, 59, 112, 11,
    '南侧弯道与沙袋掩体较多，适合中坦稳步推进；近营地卡口与中段 V 形检查站同样构成两道防线。', '#38bdf8');
  b.addSymLandmark('landmark', '西侧松沙流动沙丘', '东侧松沙流动沙丘', 30, 14.5, 28, 14,
    '松沙中轮式速度降至约 0.66，履带车约 0.78；四角松沙是绕外线的代价，注意绕行硬沙商道。', '#d97706');
  b.addSymLandmark('building-group', '西北风蚀石林营地', '东北风蚀石林营地', 14, 11, 24, 15,
    '贴着北边界的半开放岩墙据点：北/南岩墙夹出入口（朝东南接外线便道），内部隔墙分出两个射击位，入口沙袋卡住车辆直冲，补给木箱提供近身掩体；控制北商道西段侧翼。岩石墙可被约 19 发重炮 / 40 发标准炮凿穿，入口沙袋轻炮 6 发 / 标准炮 2 发可清。', '#fbbf24');
  b.addSymLandmark('building-group', '西南流沙驿馆', '东南流沙驿馆', 13, 72.5, 23, 14,
    '绿洲上的可藏车院落：砖墙 L 形正屋朝北开口，院内隔墙断开直射路线；木墙货棚与砖屋形成夹角阵地，南缘沙袋守后门；控制南商道西段与外线便道。砖墙重炮 1 发 / 标准炮 3 发 / 轻炮 7 发可破，木墙货棚机枪 4 发 / 炮 1 发即穿。', '#fbbf24');
  b.addSymLandmark('landmark', '北线商道双卡口', '南线商道双卡口', 36.0, 24.8, 34, 12,
    '近营地卡口（路南沙袋 + 路北木箱）先逼车辆减速改线，中段 V 形检查站（沙袋 + 木箱）形成交叉火力；两处卡口都可拆掩体强开，也可从四角营地外线绕开。', '#94a3b8');

  return b.finalize({ x: 7.5, y: 42 });
}

export const DESERT_META: MapMeta = {
  biome: 'desert',
  name: '沙漠',
  subtitle: '沙丘新月',
  tagline: '四角据点半开放可守、商道双卡口、桥头沙袋封锁；每段墙都卡在路线、射界或据点上，没有空地摆设。尺寸 310 × 206 格（连续坐标）。',
  highlights: [
    '四角据点：西北风蚀石林营地（岩墙夹出两个射击位 + 入口沙袋卡口）与西南流沙驿馆（砖屋/货棚夹角 + 院内隔墙），镜像东北/东南，各自控制一条外线便道。',
    '商道双卡口：北线近营地卡口（路南沙袋 + 路北木箱）与中段 V 形检查站形成交叉火力；南线同构，逼进攻方绕路肩或先拆掩体。',
    '桥头封锁：南北桥口各有一组沙袋卡住桥面出口，西岸两段岩墙掩护绕湖路线；中路争夺从桥面延伸到两岸。',
    '连续地形：弯月形绿洲深潭与松沙流丘没有格子边界；湖水入车即毁，但炮弹可越湖直射。',
    '战术路线：北线新月商道平直开阔（利好标准炮 19 格远射），南线弯道迂回掩体多，中路争夺湖心绿岛；四角营地提供第三条外线包抄。',
    '墙体：全图无免疫墙与圆形障碍——红砂岩墙与基地门前照壁可被约 19 发重炮（40 发标准炮）凿穿；陶砖墙重炮 1 发、标准炮 3 发、轻炮 7 发可破；沙袋需轻炮 6 发/标准炮 2 发，木箱机枪 4 发/炮 1 发即毁。',
    '基地攻防：基地核心位于出生点后方 2.6 格，防御炮塔 16 格射界被正前方照壁遮断中线；标准炮可隔照壁在两翼 16–19 格反制，重炮需绕翼压进 13 格，也可投入约 19 发重炮凿穿照壁开辟直射通道。',
  ],
  recommended: '履带中坦/重坦越野穿插沙丘，标准炮控北线商道；轻坦带重炮从四角营地破墙绕后。',
  build: buildDesertMap,
};
