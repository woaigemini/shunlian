/**
 * 基地选址：从地图现有出生点推导双方基地位置与三座防御炮塔落点，并提供逐图设计说明与净空校验
 *
 * 【选址规则（七张地图通用）】
 * - 出生 / 复活停机坪 = 地图原有出生点（map.player / map.enemy），不移动、不改图；
 * - 基地核心中心 = 停机坪向本方底线后退 BASE_SPEC.spawnApronDistance（2.6 格）：
 *   玩家在西侧向左退、敌人在东侧向右退，基地背靠本方边界墙；
 * - 基地核心是实体障碍（半径 1.5 格），平台（半径 2.4 格）不阻挡坦克；
 *   停机坪距核心中心 2.6 格，扣除核心 1.5 与车体碰撞半径 0.78 后仍留 0.32 格净空；
 * - 防御炮塔按 BASE_TURRET_LAYOUT 落地：核心同轴 1 座主炮塔 + 平台两侧（前方 1.4、侧向 ±3.9）
 *   2 座副炮塔，初始朝向均正对敌方基地；
 * - 城墙体（见 walls.ts）以核心为原点围合「凹字形瓮城」，城门正对敌方、停机坪位于城内；
 *   城墙为阵营专属特殊墙（ownerSide 标记）：不挡己方坦克 / 炮弹 / 炮塔视线，只挡敌方；
 * - 七张地图均为左右严格镜像，因此敌方基地、炮塔与城墙体天然是玩家一侧关于地图中线的镜像。
 *
 * 【逐图选址与防御评估（详见 BASE_SITE_DESIGN；瓮城整座（含塔楼门垛）统一采用该图墙体方案）】
 * - 沙漠：陶土砖墙瓮城 + 正前方低矮红砂岩照壁（可被约 19 发重炮凿穿），主炮塔可经城门与两翼开口覆盖正面；
 * - 平原：砖石城墙瓮城，正对中路乡道，18 格主炮塔封锁西岸入口，16–19 格留标准炮反制窗口；
 * - 雪山：冰晶雪壁瓮城，基础视野 16 格小于主炮塔 16 格射界，冰壁一炮即碎；
 * - 火山口：地热防爆钢墙瓮城，地热站背墙遮断中线，炮塔封锁外环入口；
 * - 城市：红砖外墙瓮城，主炮塔覆盖中路大道入口 18 格；
 * - 霓虹城市：防暴钢墙瓮城，主炮塔沿主街覆盖 18 格；
 * - 未来城：模块化防爆板瓮城，基础视野 26 格大于主炮塔射界，标准炮可沿大道反制。
 */

import {
  BORDER_THICKNESS,
  DEFAULT_CLEARANCE_RADIUS,
  clamp,
  dist,
  isLethalAtPoint,
  isPassableAt,
  raycastBulletWallDistance,
  wallSignedDistance,
  type MapState,
  type Point,
} from '../mapModel';
import type { BiomeId } from '../mapTerrain';
import { BASE_SPEC, BASE_SIDES, BASE_TURRET_LAYOUT, BASE_WALL_GEOMETRY } from './spec';
import type {
  BasePlacements,
  BasePlacementIssue,
  BaseSide,
  BaseSiteDesign,
  BaseSpec,
  BaseTurretMountPlacement,
} from './types';

/** 七张地图的基地选址设计说明（玩家基地位于西侧，敌方基地为严格镜像） */
export const BASE_SITE_DESIGN: Readonly<Record<BiomeId, BaseSiteDesign>> = Object.freeze({
  desert: {
    biome: 'desert',
    siteName: '西侧基地平台（出生照壁后方）',
    note: '基地核心落在出生停机坪后方约 2.6 格、背靠西边界；外围由陶土砖墙瓮城围合（机枪约 330 发、轻炮 7 发、标准炮 3 发、重炮 1 发可破，正面门洞净宽约 5.7 格；己方城墙不挡己方，只挡敌方）；正前方低矮红砂岩照壁挡断中线（岩石山体墙可被约 19 发重炮 / 40 发标准炮凿穿），主炮塔（16 格）与两座速射副塔（11 格）可越过自家城墙覆盖正面与两翼，敌方须经城门或凿开照壁进攻；标准炮可在 16–19 格从两翼隔壁反制，重炮需绕翼或破墙压进 13 格。',
  },
  plains: {
    biome: 'plains',
    siteName: '西岸基地平台（中路乡道起点）',
    note: '基地位于西岸出生点后方约 2.6 格、正对横贯东西的中路公路；砖石城墙瓮城围合（机枪约 330 发、轻炮 7 发、标准炮 3 发、重炮 1 发可破，门洞净宽约 5.7 格）；主炮塔 16 格射界经城门封锁西岸中路入口，两座速射副塔 11 格近防门口；16–19 格留标准炮反制窗口，进攻方可借北/南林带与河岸草丛隐蔽接近。',
  },
  snow: {
    biome: 'snow',
    siteName: '西侧冻土硬地出生区',
    note: '基地坐落在既有冻土硬地椭圆内、停机坪后方约 2.6 格；冰晶雪壁瓮城围合（机枪 6 发、轻炮 2 发、标准炮/重炮 1 发即碎，门洞净宽约 4.7 格）；基础屏幕视野 16 格等于主炮塔 16 格射界，进攻方进入 16 格即会被点名，深雪区视野仅约 8.8 格，重炮可轰碎冰壁开辟近路。',
  },
  volcano: {
    biome: 'volcano',
    siteName: '西侧外环玄武岩环路内侧',
    note: '基地落在外环玄武岩环路内侧、停机坪后方约 2.6 格；地热防爆钢墙瓮城围合（机枪约 1200 发、轻炮 13 发只能低速磨损，标准炮 5 发、重炮 2 发可破，门洞净宽约 4.7 格）；正前方约 33 格处地热站合金防爆背墙遮断中线；主炮塔 16 格与双副塔 11 格封锁环路入口与城门，标准炮可在 16–19 格反制，重炮需破墙或绕翼压进 13 格。',
  },
  city: {
    biome: 'city',
    siteName: '西侧中路大道起点（街垒后方）',
    note: '基地核心位于停机坪后方约 2.6 格、正对 6 格宽中路东西大道；红砖外墙瓮城围合（城墙与塔楼门垛均为砖墙：机枪约 330 发、轻炮 7 发、标准炮 3 发、重炮 1 发可破，门洞净宽约 4.7 格）；主炮塔 16 格覆盖大道入口、双副塔 11 格守门；标准炮可沿大道 16–19 格反制，进攻方需沿斜街、公园绿岛或拆砖墙迂回。',
  },
  neon: {
    biome: 'neon',
    siteName: '西侧磁悬主街起点（防爆钢墙瓮城）',
    note: '基地坐落在停机坪后方约 2.6 格；防暴闸门钢墙瓮城围合（机枪约 1200 发、轻炮 13 发低速磨损，标准炮 5 发、重炮 2 发可破，门洞净宽约 4.7 格）；主炮塔 16 格覆盖主街正面、双副塔 11 格封锁门口；雨夜基础视野 20 格，标准炮可在 16–19 格反制，重炮需借场馆斜巷或炸墙贴近。',
  },
  future: {
    biome: 'future',
    siteName: '西侧主放射路起点（基地平台）',
    note: '基地落在西主放射路起点、停机坪后方约 2.6 格；模块化防爆板瓮城围合（机枪约 1200 发、轻炮 13 发低速磨损，标准炮 5 发、重炮 2 发可破，门洞净宽约 4.7 格）；主炮塔 16 格与双副塔 11 格封锁城门走廊；基础视野 26 格大于主炮塔射界，标准炮可在 16–19 格沿大道反制，重炮需绕翼或破墙压进 13 格。',
  },
});

/** 取某地图的基地选址设计说明 */
export function baseSiteDesignOf(biome: BiomeId): BaseSiteDesign {
  return BASE_SITE_DESIGN[biome];
}

/** 读取某方出生点（缺省时与整合版 GameSim 使用同一兜底坐标） */
function spawnOf(map: MapState, side: BaseSide): Point {
  const existing = side === 'player' ? map.player : map.enemy;
  if (existing) return { x: existing.x, y: existing.y };
  return side === 'player'
    ? { x: 8, y: map.height / 2 }
    : { x: map.width - 8, y: map.height / 2 };
}

/** 按布局规格生成某方全部炮塔的落地位置与初始朝向（全部瞄准敌方基地核心） */
function buildTurretMounts(
  side: BaseSide,
  center: Point,
  enemyCenter: Point,
): BaseTurretMountPlacement[] {
  const dir = side === 'player' ? 1 : -1;
  return BASE_TURRET_LAYOUT.map((mount) => {
    const position: Point = { x: center.x + dir * mount.localX, y: center.y + mount.localY };
    const initialAngle = Math.atan2(enemyCenter.y - position.y, enemyCenter.x - position.x);
    return {
      index: mount.index,
      role: mount.role,
      position,
      initialAngle,
      artScale: mount.artScale,
    };
  });
}

/** 推导双方基地选址（含出生朝向与三座防御炮塔落点 / 初始朝向） */
export function resolveBasePlacements(map: MapState, spec: BaseSpec = BASE_SPEC): BasePlacements {
  const playerSpawn = spawnOf(map, 'player');
  const enemySpawn = spawnOf(map, 'enemy');
  const minX = BORDER_THICKNESS + spec.coreRadius;
  const maxX = map.width - BORDER_THICKNESS - spec.coreRadius;
  const minY = BORDER_THICKNESS + spec.coreRadius;
  const maxY = map.height - BORDER_THICKNESS - spec.coreRadius;

  const playerCenter: Point = {
    x: clamp(playerSpawn.x - spec.spawnApronDistance, minX, maxX),
    y: clamp(playerSpawn.y, minY, maxY),
  };
  const enemyCenter: Point = {
    x: clamp(enemySpawn.x + spec.spawnApronDistance, minX, maxX),
    y: clamp(enemySpawn.y, minY, maxY),
  };

  const playerFaceAngle = Math.atan2(enemySpawn.y - playerSpawn.y, enemySpawn.x - playerSpawn.x);
  const enemyFaceAngle = Math.atan2(playerSpawn.y - enemySpawn.y, playerSpawn.x - enemySpawn.x);

  return {
    player: {
      side: 'player',
      biome: map.biome,
      center: playerCenter,
      spawn: playerSpawn,
      spawnFaceAngle: playerFaceAngle,
      turrets: buildTurretMounts('player', playerCenter, enemyCenter),
    },
    enemy: {
      side: 'enemy',
      biome: map.biome,
      center: enemyCenter,
      spawn: enemySpawn,
      spawnFaceAngle: enemyFaceAngle,
      turrets: buildTurretMounts('enemy', enemyCenter, playerCenter),
    },
  };
}

/**
 * 校验一套基地选址是否满足基地落地条件：
 * - 出生停机坪可通行且不在致命地形上；
 * - 基地平台完整位于边界墙以内、不压致命地形、与所有墙体保持不小于平台半径的距离；
 * - 停机坪到核心表面的净空不小于 DEFAULT_CLEARANCE_RADIUS（重坦也能安全停靠出生）；
 * - 全部防御炮塔落点在城内、不压墙、不在致命地形上，主炮塔到停机坪视线无遮挡；
 * - 双方基地关于地图中线严格镜像（公平），且相距足够远。
 * （城墙体本身能否落地另见 walls.ts 的 validateBaseWalls。）
 */
export function validateBasePlacements(
  map: MapState,
  placements: BasePlacements,
  spec: BaseSpec = BASE_SPEC,
): BasePlacementIssue[] {
  const issues: BasePlacementIssue[] = [];
  const push = (side: BaseSide, code: string, message: string): void => {
    issues.push({ side, code, message });
  };
  const g = BASE_WALL_GEOMETRY;

  for (const side of BASE_SIDES) {
    const p = placements[side];
    const fp = spec.footprintRadius;

    if (!isPassableAt(map, p.spawn.x, p.spawn.y, DEFAULT_CLEARANCE_RADIUS)) {
      push(side, 'spawn-blocked', '出生停机坪被墙体或致命地形阻塞，坦克无法出生');
    }
    if (isLethalAtPoint(map, p.spawn.x, p.spawn.y)) {
      push(side, 'spawn-lethal', '出生停机坪位于河流/岩浆等致命地形上');
    }

    if (
      p.center.x - fp < BORDER_THICKNESS ||
      p.center.x + fp > map.width - BORDER_THICKNESS ||
      p.center.y - fp < BORDER_THICKNESS ||
      p.center.y + fp > map.height - BORDER_THICKNESS
    ) {
      push(side, 'footprint-outside', '基地平台超出地图外边界墙以内范围');
    }

    if (isLethalAtPoint(map, p.center.x, p.center.y)) {
      push(side, 'center-lethal', '基地核心位于致命地形上');
    }

    let nearestWall = Number.POSITIVE_INFINITY;
    for (const wall of map.walls) {
      nearestWall = Math.min(nearestWall, wallSignedDistance(wall, p.center.x, p.center.y));
    }
    if (nearestWall < fp) {
      push(
        side,
        'wall-overlap',
        `基地平台与最近墙体距离 ${nearestWall.toFixed(2)} 格，小于平台半径 ${fp} 格`,
      );
    }

    const apronClearance = dist(p.spawn.x, p.spawn.y, p.center.x, p.center.y) - spec.coreRadius;
    if (apronClearance < DEFAULT_CLEARANCE_RADIUS) {
      push(
        side,
        'apron-too-close',
        `停机坪到基地核心表面仅 ${apronClearance.toFixed(2)} 格，小于安全净空 ${DEFAULT_CLEARANCE_RADIUS} 格`,
      );
    }

    const dir = side === 'player' ? 1 : -1;
    for (const mount of p.turrets) {
      const pos = mount.position;
      const u = (pos.x - p.center.x) * dir;
      const v = pos.y - p.center.y;
      // 炮塔架设在城墙塔楼上：允许落在门楼塔 (gateU, 0) 与前角角楼 (frontCornerU, ±halfWidth)
      if (
        u < g.backU - 0.5 ||
        u > g.gateU + 0.5 ||
        Math.abs(v) > g.halfWidth + 0.5
      ) {
        push(side, 'turret-outside-yard', `炮塔 ${mount.index} 落在基地瓮城范围之外`);
      }
      if (
        pos.x < BORDER_THICKNESS + 0.5 ||
        pos.x > map.width - BORDER_THICKNESS - 0.5 ||
        pos.y < BORDER_THICKNESS + 0.5 ||
        pos.y > map.height - BORDER_THICKNESS - 0.5
      ) {
        push(side, 'turret-outside', `炮塔 ${mount.index} 超出地图边界墙以内范围`);
      }
      if (isLethalAtPoint(map, pos.x, pos.y)) {
        push(side, 'turret-lethal', `炮塔 ${mount.index} 位于致命地形上`);
      }
      for (const wall of map.walls) {
        if (wallSignedDistance(wall, pos.x, pos.y) < 0.6) {
          push(side, 'turret-blocked', `炮塔 ${mount.index} 与既有墙体距离过近`);
          break;
        }
      }
    }

    const mainTurret = p.turrets[0]?.position ?? p.center;
    if (raycastBulletWallDistance(map, mainTurret.x, mainTurret.y, p.spawn.x, p.spawn.y) !== null) {
      push(side, 'apron-occluded', '主炮塔与出生停机坪之间存在墙体遮挡');
    }
  }

  const player = placements.player;
  const enemy = placements.enemy;
  const mirrorTolerance = 0.05;
  if (
    Math.abs(enemy.center.x - (map.width - player.center.x)) > mirrorTolerance ||
    Math.abs(enemy.center.y - player.center.y) > mirrorTolerance ||
    Math.abs(enemy.spawn.x - (map.width - player.spawn.x)) > mirrorTolerance ||
    Math.abs(enemy.spawn.y - player.spawn.y) > mirrorTolerance
  ) {
    push('enemy', 'not-mirrored', '双方基地未关于地图中线严格镜像，存在公平性偏差');
  }

  if (player.turrets.length !== enemy.turrets.length || player.turrets.length === 0) {
    push('enemy', 'turret-layout-mismatch', '双方炮塔布局数量不一致或缺少炮塔');
  } else {
    for (let i = 0; i < player.turrets.length; i += 1) {
      const pt = player.turrets[i]!;
      const et = enemy.turrets[i]!;
      if (
        Math.abs(et.position.x - (map.width - pt.position.x)) > mirrorTolerance ||
        Math.abs(et.position.y - pt.position.y) > mirrorTolerance
      ) {
        push('enemy', 'turret-not-mirrored', `炮塔 ${i} 未关于地图中线严格镜像`);
      }
    }
  }

  if (dist(player.center.x, player.center.y, enemy.center.x, enemy.center.y) < spec.coreRadius * 2 + 20) {
    push('player', 'too-close', '双方基地距离过近');
  }

  return issues;
}
