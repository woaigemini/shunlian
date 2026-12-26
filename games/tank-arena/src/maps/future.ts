import { type MapState } from '../mapModel';
import {
  T_GRASS,
  T_GROUND,
  T_LAVA,
  T_ROAD,
  T_SHRUB,
  T_TREES,
  WALL_BASTION,
  WALL_BRICK,
  WALL_ROCK,
  WALL_SANDBAG,
  WALL_STEEL,
} from '../mapTerrain';
import { ContinuousMapBuilder, type MapMeta } from './builder';

/**
 * 未来城主题独立地图：《星环方舟》
 * 纯连续几何：内外双椭圆星环磁轨路、环形等离子熔沟守护核心岛、四段开放式反应堆弧墙、放射状连接桥廊、生态穹顶绿岛，东西两端为对称基地。
 */

function buildFutureMap(): MapState {
  // 原设计稿 132 × 90 格，按原设计整图等比放大到 337 × 230 格（几何仍按下述设计稿坐标书写）
  const b = new ContinuousMapBuilder('future', '未来城 · 星环方舟', 337, 230, {
    designWidth: 132,
    designHeight: 90,
  });
  const cx = 66;
  const cy = 45;

  // 1. 外环星环磁轨路（巨大椭圆环道路，宽 5 格）
  b.ringTerrain(T_ROAD, cx, cy, 59, 39.5, 54, 34.5);
  // 内环星轨路（位于熔沟之外，宽 4.5 格）
  b.ringTerrain(T_ROAD, cx, cy, 35, 27.5, 30.5, 23);

  // 2. 内环椭圆等离子冷却熔沟（ring 地形，环宽 3.5 格）围住核心岛
  b.ringTerrain(T_LAVA, cx, cy, 28.5, 20.5, 25, 17);
  b.ellipseTerrain(T_GROUND, cx, cy, 24.8, 16.8); // 核心岛地面

  // 3. 放射状连接大道（连接外环与内环、内环与核心岛浮桥；连续曲线道路）
  // 东、西主放射路（贯通 P 和 E 到内环）
  b.roadPath([[5, cy], [28, cy], [40, cy]], 5.4);
  b.roadPath([[92, cy], [104, cy], [127, cy]], 5.4);
  // 北、南放射路（上下对称）
  b.roadPath([[cx, 3], [cx, 18], [cx, 26]], 5.2);
  b.roadPath([[cx, 64], [cx, 72], [cx, 87]], 5.2);
  // 四条斜向放射路（连接内外星环路，构成星环轮辐）
  b.symRoadPath([[28, 15], [39, 24], [43, 30]], 4.6);
  b.symRoadPath([[28, 75], [39, 66], [43, 60]], 4.6);

  // 4. 核心岛四方向能量浮桥（宽 4 格，后画在熔沟上覆盖熔沟形成安全桥面）
  b.bridge(cx - 31, cy, cx - 21.5, cy, 4.2); // 西浮桥
  b.bridge(cx + 21.5, cy, cx + 31, cy, 4.2); // 东浮桥
  b.bridge(cx, cy - 23, cx, cy - 13.5, 4.2); // 北浮桥
  b.bridge(cx, cy + 13.5, cx, cy + 23, 4.2); // 南浮桥

  // 5. 核心岛内部「方舟反应堆」：四段开放式防爆弧墙（四个宽门洞）+ 中心反应堆承重核墙 + 装甲岩芯掩体
  // 16 边轮廓，东西两侧各留 3 边宽大门、南北各留 1 边宽门洞（跳过边集合关于中轴严格镜像），其余为 4 段 2 边弧墙
  const rIn = 12.5;
  const ringPts: Array<[number, number]> = [];
  const n = 16;
  for (let i = 0; i < n; i += 1) {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    ringPts.push([cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn]);
  }
  const skip = [15, 0, 14, 7, 6, 8, 3, 11];
  b.polygonWall(ringPts, 1.2, WALL_STEEL, skip);
  // 反应堆核心承重核墙（最高耐久）与四周装甲岩芯 / 沙袋掩体（严格左右对称，无圆形立柱）
  b.seg(cx, cy - 2.0, cx, cy + 2.0, 1.6, WALL_BASTION);
  b.symSeg(cx - 8.0, cy - 6.2, cx - 5.0, cy - 3.8, 1.2, WALL_ROCK);
  b.symSeg(cx - 8.0, cy + 6.2, cx - 5.0, cy + 3.8, 1.2, WALL_ROCK);
  b.symSeg(cx - 7.6, cy - 7.6, cx - 4.8, cy - 8.2, 0.95, WALL_SANDBAG);
  b.symSeg(cx - 7.6, cy + 7.6, cx - 4.8, cy + 8.2, 0.95, WALL_SANDBAG);

  // 6. 四象限生态穹顶（位于内外星环路之间的扇区空地，有机草地与森林岛）
  b.symBlobTerrain(T_GRASS, 46, 18, 10, 6.5, { irregularity: 0.24, seed: 101 });
  b.symBlobTerrain(T_TREES, 45, 18, 6, 4.2, { irregularity: 0.22, seed: 102 });
  b.symBlobTerrain(T_SHRUB, 53, 21, 3.5, 2.2, { irregularity: 0.2, seed: 103 });
  b.symBlobTerrain(T_GRASS, 46, 72, 10, 6.5, { irregularity: 0.24, seed: 104 });
  b.symBlobTerrain(T_TREES, 45, 72, 6, 4.2, { irregularity: 0.22, seed: 105 });

  // 7. 外圈制造舱建筑组（开放式 L 形舱壁，朝环道敞开，无闭合舱体）
  b.symSeg(13.2, 25.4, 19.6, 18.2, 1.05, WALL_BRICK);
  b.symSeg(19.6, 18.2, 24.2, 19.8, 1.05, WALL_BRICK);
  b.symSeg(14.6, 66.6, 21.0, 73.8, 1.3, WALL_STEEL);
  b.symSeg(21.0, 73.8, 25.4, 72.0, 1.3, WALL_STEEL);
  // 外环路与内环路之间的防爆短墙（模块化防爆板：重炮 2 发 / 标准炮 5 发可破）
  b.symSeg(27.6, 38.8, 30.4, 40.6, 1.2, WALL_STEEL);
  b.symSeg(27.6, 51.2, 30.4, 49.4, 1.2, WALL_STEEL);
  // 生态穹顶南缘轻质隔断舱壁（重炮 1 发 / 标准炮 3 发可拆）与外侧新增隔断掩体
  b.symSeg(37.2, 18.4, 40.2, 17.6, 1.0, WALL_BRICK);
  b.symSeg(29.0, 21.2, 32.4, 22.0, 0.95, WALL_BRICK);

  // 8. 基地与出生区：基地平台 + 合金承重短墙与沙袋
  b.symEllipseTerrain(T_GROUND, 9, cy, 8, 12);
  b.roundedRectTerrain(T_GROUND, 6.98, cy, 2.4, 3.4, 0.8); // 西侧基地平台（压在主放射路起点）
  b.roundedRectTerrain(T_GROUND, b.mx(6.98), cy, 2.4, 3.4, 0.8); // 东侧基地平台（严格镜像）
  b.symSeg(13.6, cy - 5.8, 16.8, cy - 4.6, 1.15, WALL_BASTION);
  b.symSeg(13.6, cy + 5.8, 16.8, cy + 4.6, 1.15, WALL_BASTION);
  b.symSeg(16, cy - 2, 19, cy - 2, 1.0, WALL_SANDBAG);
  b.symSeg(16, cy + 2, 19, cy + 2, 1.0, WALL_SANDBAG);

  b.addSymLandmark('landmark', '西侧基地（玩家出生 / 复活点）', '东侧基地（敌方出生 / 复活点）', 9.6, cy, 10, 14, '基地落在西主放射路起点、停机坪后方约 2.6 格；两翼合金承重短墙（约 24 发重炮可凿穿）与沙袋护卫、中间留主放射路直通；基础视野 26 格大于炮塔 16 格射界，标准炮可沿大道在 16–19 格反制，重炮需借制造舱或生态穹顶绕翼压进 13 格。', '#f59e0b');
  b.addLandmark('landmark', '星环方舟核心岛（四浮桥争夺）', cx, cy, 62, 44, '椭圆等离子熔沟环抱核心岛（驶入即毁），四方向能量浮桥通往岛心四段开放式防爆钢弧墙围出的反应堆大厅（钢弧墙重炮 2 发/标准炮 5 发可破）；中心反应堆合金承重核墙为全图最高耐久结构（约 24 发重炮/50 发标准炮凿穿），四周装甲岩芯约 19 发重炮。', '#0284c7');
  b.addLandmark('landmark', '内外双椭圆星环磁轨路', cx, cy, 120, 81, '两条连续椭圆环路 + 放射轮辐大道构成未来交通网，轮式与轻装车沿环高速机动。', '#64748b');
  b.addSymLandmark('landmark', '西北生态穹顶（绿岛）', '东北生态穹顶（绿岛）', 46, 18, 25, 15, '环间绿地由连续草坪、灌木与树林组成，提供未来城稀缺的视线遮挡区。', '#22c55e');
  b.addSymLandmark('building-group', '西侧斜置制造舱群', '东侧斜置制造舱群', 20, 64, 20, 15, '开放式 L 形斜置舱壁（非闭合）：轻质隔断舱壁（砖墙）重炮 1 发/标准炮 3 发可拆，模块化防爆板（钢墙）重炮 2 发/标准炮 5 发破拆。', '#0284c7');
  b.addLandmark('landmark', '外环远射走廊（超宽直视线）', cx, 45, 122, 14, '东西向主放射路横跨超过 200 格（基础视野 26 格），标准炮超远直瞄控场。', '#0ea5e9');

  return b.finalize({ x: 8, y: cy });
}

export const FUTURE_META: MapMeta = {
  biome: 'future',
  name: '未来城',
  subtitle: '星环方舟',
  tagline: '内外双椭圆星环路与放射大道构成未来都市，中央环形等离子熔沟守护方舟核心岛。',
  highlights: [
    '配色：冷白青银合金地面 + 亮橙等离子熔沟 + 浅灰蓝与黄色点缀墙，明亮清爽，视野基础半径达 26 格。',
    '连续布局：双椭圆星环磁轨路 + 放射轮辐道路 + 四段开放式防爆钢弧墙（东西宽门、南北门洞），整体呈向心星环结构，毫无方格感。',
    '地形博弈：内环约 8.9 格宽等离子熔沟阻挡地面推进（炮弹可飞越），仅东南西北四座能量浮桥上岛。',
    '墙体博弈：全图无免疫墙与圆形障碍——模块化防爆板（钢墙）重炮 2 发、标准炮 5 发可破（轻炮 13 发、机枪约 1200 发仅低速磨损）；反应堆弧墙为钢墙、中心核墙与基地翼墙为合金承重框架（约 24 发重炮）、四周装甲岩芯约 19 发重炮；轻质隔断舱壁（砖墙）重炮 1 发/标准炮 3 发即拆。',
    '路线层次：外环直路适合标准炮超远狙击；内外环间的生态穹顶绿岛藏有植被遮挡，开放式 L 形制造舱壁可拆墙穿舱。',
    '基地攻防：基地核心在主放射路起点、停机坪后方 2.6 格，两翼合金承重短墙与沙袋护卫；基础视野 26 格大于炮塔 16 格射界，标准炮可沿大道 16–19 格反制，重炮需借制造舱或绿岛绕翼压进 13 格。',
  ],
  recommended: '标准炮中坦沿外环放射大道远射压制；重炮突击队从四浮桥强攻核心岛，轻坦钻生态穹顶偷环道。',
  build: buildFutureMap,
};
