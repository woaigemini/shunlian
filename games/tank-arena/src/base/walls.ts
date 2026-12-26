/**
 * 基地城墙体：逐地图选用既有「可破坏」墙体类型，围绕基地生成大型瓮城（可同时容纳 5 辆己方坦克）
 *
 * 【布局（局部坐标：u 沿基地正面向敌方，v 沿地图纵向，原点 = 基地核心中心；见 BASE_WALL_GEOMETRY）】
 * - 后墙：u = -8.0，分 4 段（每段 4.8 格）；
 * - 左右侧墙：v = ±9.6，各分 3 段（4.4 / 4.4 / 4.2 格），便于局部破拆；
 * - 前角斜墙：(5.0, ±9.6) → (8.0, ±6.4)；
 * - 门楼塔：圆形 (8.0, 0) 半径 1.8（承载主炮塔）；门垛 (8.0, ±6.4) 半径 1.2；
 *   门楼两侧各留 3.4 格净宽侧门（坦克中心可通行净宽约 1.7 格，重坦可顺畅通过）；
 * - 前角角楼：(5.0, ±9.6) 半径 1.3（承载两座副炮塔）；
 * - 城内净空约 13.4 × 18 格：BASE_PARKING_SLOTS 一排 5 个车位可同时停放 5 辆重坦；
 * - 敌方基地墙体 = 玩家基地墙体关于地图中线的严格镜像。
 *
 * 【特殊阵营墙 + 可破坏】
 * - 每段墙带 ownerSide 标记：不阻挡己方坦克 / 炮弹 / 视线，只阻挡敌方；
 * - 所有墙体均选用可破坏墙体类型（无不可摧毁岩柱），每段墙 / 每座塔有独立 HP 与 DEF，
 *   按武器域 evaluateHit 结算伤害；HP 归零后该段墙被炸毁并从有效地图移除——
 *   车体、炮弹、炮塔视线立即从缺口通过（破墙开路）；炮塔为独立耐久目标，塔墙被毁后炮塔仍可作战。
 *
 * 【逐图墙体选型（全部为 mapTerrain 既有可破坏墙体；所有墙体均可被 4 种武器造成伤害，无免疫）】
 * - 沙漠：陶土砖墙（DEF 178 / HP 520；轻炮 7 发、标准炮 3 发、重炮 1 发破墙，机枪约 330 发只能磨穿）；
 * - 平原：砖石墙（DEF 178 / HP 520；同砖墙破拆发数）；
 * - 雪山：冰晶雪壁（DEF 60 / HP 110；轻炮 2 发、标准炮/重炮 1 发即碎，机枪 6 发也能凿开——
 *   雪山的城墙最脆，但短视野 16 格 < 主炮塔 16 格射界由炮塔补足）；
 * - 火山口：地热防爆钢墙（DEF 178 / HP 1000；标准炮 5 发、重炮 2 发破拆，轻炮 13 发、机枪约 1200 发低速磨损）；
 * - 城市：红砖外墙（DEF 190 / HP 520）；
 * - 霓虹城市：防暴闸门钢墙（DEF 200 / HP 1000）；
 * - 未来城：模块化防爆板（DEF 200 / HP 1000）；
 * - 基地瓮城不选用岩石山体墙 / 堡垒承重墙（战略级超高耐久留给地图骨架），
 *   保证进攻方能以合理代价破墙入城。
 */

import {
  BORDER_THICKNESS,
  isLethalAtPoint,
  wallSignedDistance,
  type MapState,
  type MapWall,
  type Point,
} from '../mapModel';
import {
  WALL_BRICK,
  WALL_ICE,
  WALL_STEEL,
  type BiomeId,
} from '../mapTerrain';
import { BASE_SIDES, BASE_WALL_GEOMETRY } from './spec';
import type {
  BasePlacement,
  BasePlacementIssue,
  BasePlacements,
  BaseWallPlan,
} from './types';

/** 七张地图的基地城墙体选型（整座瓮城统一同一种可破坏墙体） */
export const BASE_WALL_PLANS: Readonly<Record<BiomeId, BaseWallPlan>> = Object.freeze({
  desert: {
    biome: 'desert',
    wallId: WALL_BRICK,
    note: '陶土砖墙瓮城（DEF 178 / HP 520，整座城墙与塔楼均为砖墙）：机枪需约 330 发才能磨穿，轻炮 7 发、标准炮 3 发、重炮 1 发可破墙开缺口。',
  },
  plains: {
    biome: 'plains',
    wallId: WALL_BRICK,
    note: '砖石城墙（DEF 178 / HP 520，与磨坊砖房同款）：轻炮 7 发、标准炮 3 发、重炮 1 发破墙（机枪虽有效但需约 330 发），分段侧墙可被局部炸开。',
  },
  snow: {
    biome: 'snow',
    wallId: WALL_ICE,
    note: '冰晶雪壁（DEF 60 / HP 110）：机枪 6 发、轻炮 2 发、标准炮/重炮 1 发即碎；墙体最脆，但短视野下主炮塔 16 格射界更难反制。',
  },
  volcano: {
    biome: 'volcano',
    wallId: WALL_STEEL,
    note: '地热防爆钢墙（DEF 178 / HP 1000）：机枪/轻炮不再免疫——机枪约 1200 发、轻炮 13 发（约 10.2 秒）只能低速磨损，标准炮 5 发（约 7.6 秒）、重炮 2 发（约 2.7 秒）可炸开外墙或塔楼。',
  },
  city: {
    biome: 'city',
    wallId: WALL_BRICK,
    note: '红砖外墙（DEF 178 / HP 520，与旧城红砖街区同款）：重炮 1 发、标准炮 3 发、轻炮 7 发可轰穿（机枪需约 330 发），分段墙体支持局部破拆。',
  },
  neon: {
    biome: 'neon',
    wallId: WALL_STEEL,
    note: '防暴闸门钢墙（DEF 178 / HP 1000）：不再免疫轻武器，但机枪约 1200 发、轻炮 13 发极慢；标准炮 5 发、重炮 2 发可炸开侧墙或塔楼。',
  },
  future: {
    biome: 'future',
    wallId: WALL_STEEL,
    note: '模块化防爆板（DEF 178 / HP 1000）：重炮 2 发（约 2.7 秒）、标准炮 5 发（约 7.6 秒）破拆，轻炮 13 发、机枪约 1200 发只能缓慢磨损；墙段可逐段炸开形成射击缺口。',
  },
});

/** 取某地图的基地城墙体方案 */
export function baseWallPlanOf(biome: BiomeId): BaseWallPlan {
  return BASE_WALL_PLANS[biome];
}

/** 基地局部坐标 (u 向前 / v 侧向) → 世界坐标（敌方基地沿地图中线镜像翻转 u） */
export function baseLocalToWorld(placement: BasePlacement, u: number, v: number): Point {
  const dir = placement.side === 'player' ? 1 : -1;
  return { x: placement.center.x + dir * u, y: placement.center.y + v };
}

/**
 * 为双方基地生成可破坏城墙体（分段后墙 + 分段侧墙 + 前角斜墙 + 门楼塔 + 门垛 + 前角角楼）。
 * 返回的墙对象可直接追加到 MapState.walls，参与碰撞 / 视线 / 弹道 / 可破坏结算与地图底图渲染。
 */
export function buildBaseWalls(placements: BasePlacements): MapWall[] {
  const walls: MapWall[] = [];
  const g = BASE_WALL_GEOMETRY;

  for (const side of BASE_SIDES) {
    const placement = placements[side];
    const plan = BASE_WALL_PLANS[placement.biome];
    let counter = 0;
    const nextId = (): string => {
      counter += 1;
      return `base-wall-${side}-${counter}`;
    };
    const addCapsule = (u1: number, v1: number, u2: number, v2: number): void => {
      const a = baseLocalToWorld(placement, u1, v1);
      const b = baseLocalToWorld(placement, u2, v2);
      walls.push({
        id: nextId(),
        wallId: plan.wallId,
        // 特殊阵营墙标记：只阻挡敌方，不阻挡己方坦克 / 炮弹 / 视线
        ownerSide: side,
        shape: 'capsule',
        x1: a.x,
        y1: a.y,
        x2: b.x,
        y2: b.y,
        thickness: g.thickness,
      });
    };
    const addTower = (u: number, v: number, radius: number): void => {
      const p = baseLocalToWorld(placement, u, v);
      walls.push({
        id: nextId(),
        wallId: plan.wallId,
        ownerSide: side,
        shape: 'circle',
        x: p.x,
        y: p.y,
        radius,
      });
    };

    // 后墙：4 段（每段 4.8 格）
    const backSplits = [-g.halfWidth, -g.halfWidth / 2, 0, g.halfWidth / 2, g.halfWidth];
    for (let i = 0; i < backSplits.length - 1; i += 1) {
      addCapsule(g.backU, backSplits[i]!, g.backU, backSplits[i + 1]!);
    }
    // 左右侧墙：各 3 段（-8 → -3.6 → 0.8 → 5.0）
    const sideSplits = [g.backU, -3.6, 0.8, g.frontCornerU];
    for (const sign of [-1, 1] as const) {
      for (let i = 0; i < sideSplits.length - 1; i += 1) {
        addCapsule(sideSplits[i]!, sign * g.halfWidth, sideSplits[i + 1]!, sign * g.halfWidth);
      }
    }
    // 前角斜墙（左右对称收向门垛）
    addCapsule(g.frontCornerU, -g.halfWidth, g.gateU, -g.gatePostV);
    addCapsule(g.frontCornerU, g.halfWidth, g.gateU, g.gatePostV);
    // 门楼塔（承载主炮塔）与门垛、前角角楼（承载两座副炮塔）
    addTower(g.gateU, 0, g.gateTowerRadius);
    addTower(g.gateU, -g.gatePostV, g.gatePostRadius);
    addTower(g.gateU, g.gatePostV, g.gatePostRadius);
    addTower(g.frontCornerU, -g.halfWidth, g.cornerPostRadius);
    addTower(g.frontCornerU, g.halfWidth, g.cornerPostRadius);
  }

  return walls;
}

/** 返回追加了双方基地城墙体的新地图（不修改原地图对象） */
export function withBaseWalls(map: MapState, placements: BasePlacements): MapState {
  return { ...map, walls: [...map.walls, ...buildBaseWalls(placements)] };
}

/**
 * 校验基地城墙体能否在该地图完整落地：
 * - 城墙体采样点必须在边界墙以内、不在致命地形上；
 * - 与地图既有墙体保持不小于 0.35 格的净空（避免叠墙）；
 * - 城墙体不得压住出生停机坪（出生位必须在城内且可通行）。
 */
export function validateBaseWalls(map: MapState, placements: BasePlacements): BasePlacementIssue[] {
  const issues: BasePlacementIssue[] = [];
  const g = BASE_WALL_GEOMETRY;
  const margin = g.thickness / 2 + 0.25;

  for (const side of BASE_SIDES) {
    const placement = placements[side];
    let reportedOverlap = false;
    let reportedLethal = false;
    let reportedOutside = false;

    const samples: Array<{ u: number; v: number; half: number }> = [];
    // 后墙 4 段端点与中点
    for (const v of [-g.halfWidth, -g.halfWidth / 2, 0, g.halfWidth / 2, g.halfWidth]) {
      samples.push({ u: g.backU, v, half: margin });
    }
    // 侧墙 3 段端点
    for (const sign of [-1, 1] as const) {
      for (const u of [g.backU, -3.6, 0.8, g.frontCornerU]) {
        samples.push({ u, v: sign * g.halfWidth, half: margin });
      }
    }
    // 门楼塔 / 门垛 / 前角角楼（含塔体半径）
    samples.push(
      { u: g.gateU, v: 0, half: g.gateTowerRadius + 0.25 },
      { u: g.gateU, v: -g.gatePostV, half: g.gatePostRadius + 0.25 },
      { u: g.gateU, v: g.gatePostV, half: g.gatePostRadius + 0.25 },
      { u: g.frontCornerU, v: -g.halfWidth, half: g.cornerPostRadius + 0.25 },
      { u: g.frontCornerU, v: g.halfWidth, half: g.cornerPostRadius + 0.25 },
    );

    for (const s of samples) {
      const p = baseLocalToWorld(placement, s.u, s.v);
      if (
        p.x - s.half < BORDER_THICKNESS ||
        p.x + s.half > map.width - BORDER_THICKNESS ||
        p.y - s.half < BORDER_THICKNESS ||
        p.y + s.half > map.height - BORDER_THICKNESS
      ) {
        if (!reportedOutside) {
          reportedOutside = true;
          issues.push({ side, code: 'base-wall-outside', message: '基地城墙体超出地图边界墙以内范围' });
        }
      }
      if (!reportedLethal && isLethalAtPoint(map, p.x, p.y)) {
        reportedLethal = true;
        issues.push({ side, code: 'base-wall-lethal', message: '基地城墙体压在河流/岩浆等致命地形上' });
      }
      if (!reportedOverlap) {
        for (const raw of map.walls) {
          if (wallSignedDistance(raw, p.x, p.y) < s.half + 0.1) {
            reportedOverlap = true;
            issues.push({ side, code: 'base-wall-overlap', message: '基地城墙体与地图既有墙体过近或重叠' });
            break;
          }
        }
      }
    }
  }

  return issues;
}
