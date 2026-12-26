/**
 * 连续向量地图（非格子网格）设计自动化测试
 *
 * 验证目标：
 * - 地图模型使用连续浮点几何（曲线带 path、闭合样条 blob、椭圆环 ring、胶囊墙段 capsule、圆形掩体），不含格子数组；
 * - 河流与岩浆对坦克致命但不挡炮弹；桥梁覆盖在河面上时该处可安全通行；植被遮挡视线但不挡子弹；
 * - 7 种墙体全部可破坏、无免疫；破拆发数与真实武器公式 evaluateHit 完全一致；
 * - 7 张地图「分开做」：各自独立模块文件（src/maps/*.ts）与独立 JSON 文件（maps/*.json）存在且同步；
 * - 每张地图左右镜像公平、出生点安全、不拆墙北/中/南三走廊贯通、净空 BFS 可达；
 * - version 3 连续 JSON 序列化无损往返，旧格子格式明确拒绝并给出友好提示。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  type MapState,
  type TerrainShape,
  BORDER_THICKNESS,
  DEFAULT_CLEARANCE_RADIUS,
  createEmptyMap,
  countWallBreakdown,
  getTerrainAtPoint,
  isLethalAtPoint,
  isPassableAt,
  parseMapJson,
  raycastBulletWallDistance,
  raycastVisionDistance,
  buildVisionOccluders,
  serializeMap,
  wallSignedDistance,
} from '../src/mapModel';
import {
  BIOME_IDS,
  T_BRIDGE,
  T_GRASS,
  T_GROUND,
  T_LAVA,
  T_RIVER,
  T_SHRUB,
  T_SNOW,
  T_TREES,
  TERRAIN_SPECS,
  WALL_BASTION,
  WALL_BRICK,
  WALL_ICE,
  WALL_ROCK,
  WALL_SANDBAG,
  WALL_SPECS,
  WALL_STEEL,
  WALL_WOOD,
  getBiomePalette,
  getTerrainSpec,
  isDestructibleWall,
  isIndestructibleWall,
} from '../src/mapTerrain';
import { MAP_CATALOG, buildMapByBiome } from '../src/maps';
import { WEAPON_CATALOG } from '../src/weapons/catalog';
import { evaluateHit } from '../src/weapons/formulas';
import { assembleUnit, createDefaultUnitBlueprint } from '../src/unit';

// run-tests.mjs 会将测试打包到临时目录执行并设置 cwd 为项目根目录
const rootDir = process.cwd();
const CLEARANCE = DEFAULT_CLEARANCE_RADIUS;

interface SampleGrid {
  xs: number[];
  ys: number[];
}

function buildSampleGrid(map: MapState, step: number, yMin = BORDER_THICKNESS, yMax?: number): SampleGrid {
  const xs: number[] = [];
  const ys: number[] = [];
  const startY = Math.max(BORDER_THICKNESS + 1, yMin);
  const endY = Math.min(map.height - BORDER_THICKNESS - 1, yMax ?? map.height - BORDER_THICKNESS - 1);
  for (let x = BORDER_THICKNESS + 1; x <= map.width - BORDER_THICKNESS - 1; x += step) xs.push(x);
  for (let y = startY; y <= endY; y += step) ys.push(y);
  return { xs, ys };
}

/** 在可通行采样格上做 8 方向 Dijkstra，返回 P→E 的最短净空路线长度（格） */
function shortestPassablePath(map: MapState, step: number): number {
  if (!map.player || !map.enemy) return Number.POSITIVE_INFINITY;
  const cols = Math.ceil(map.width / step) + 1;
  const rows = Math.ceil(map.height / step) + 1;
  const pass = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      if (isPassableAt(map, i * step, j * step, CLEARANCE)) pass[j * cols + i] = 1;
    }
  }
  const nearestPassable = (p: { x: number; y: number }): number => {
    let best = -1;
    let bd = Infinity;
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < cols; i += 1) {
        if (!pass[j * cols + i]) continue;
        const d = Math.hypot(i * step - p.x, j * step - p.y);
        if (d < bd) {
          bd = d;
          best = j * cols + i;
        }
      }
    }
    return best;
  };
  const start = nearestPassable(map.player);
  const goal = nearestPassable(map.enemy);
  if (start < 0 || goal < 0) return Number.POSITIVE_INFINITY;
  const dist = new Float64Array(cols * rows).fill(Number.POSITIVE_INFINITY);
  dist[start] = 0;
  const heap: number[] = [start];
  const push = (idx: number): void => {
    heap.push(idx);
    let k = heap.length - 1;
    while (k > 0) {
      const parent = (k - 1) >> 1;
      if (dist[heap[parent]] <= dist[heap[k]]) break;
      [heap[parent], heap[k]] = [heap[k], heap[parent]];
      k = parent;
    }
  };
  const pop = (): number => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1;
        const r = l + 1;
        let m = k;
        if (l < heap.length && dist[heap[l]] < dist[heap[m]]) m = l;
        if (r < heap.length && dist[heap[r]] < dist[heap[m]]) m = r;
        if (m === k) break;
        [heap[m], heap[k]] = [heap[k], heap[m]];
        k = m;
      }
    }
    return top;
  };
  while (heap.length > 0) {
    const cur = pop();
    if (cur === goal) break;
    const ci = cur % cols;
    const cj = Math.floor(cur / cols);
    for (let dj = -1; dj <= 1; dj += 1) {
      for (let di = -1; di <= 1; di += 1) {
        if (di === 0 && dj === 0) continue;
        const ni = ci + di;
        const nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= cols || nj >= rows) continue;
        const nIdx = nj * cols + ni;
        if (!pass[nIdx]) continue;
        if (di !== 0 && dj !== 0 && (!pass[cj * cols + ni] || !pass[nj * cols + ci])) continue;
        const nd = dist[cur] + Math.hypot(di, dj) * step;
        if (nd < dist[nIdx]) {
          dist[nIdx] = nd;
          push(nIdx);
        }
      }
    }
  }
  return dist[goal];
}

function canCrossBandContinuous(map: MapState, yMin: number, yMax: number): boolean {
  const { xs, ys } = buildSampleGrid(map, 1.25, yMin, yMax);
  const pass = (i: number, j: number): boolean => isPassableAt(map, xs[i], ys[j], CLEARANCE);
  const seen = new Uint8Array(xs.length * ys.length);
  const queue: Array<[number, number]> = [];

  for (let i = 0; i < 6; i += 1) {
    for (let j = 0; j < ys.length; j += 1) {
      if (pass(i, j)) {
        seen[j * xs.length + i] = 1;
        queue.push([i, j]);
      }
    }
  }

  for (let k = 0; k < queue.length; k += 1) {
    const [i, j] = queue[k];
    if (i >= xs.length - 6) return true;
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const ni = i + di;
      const nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= xs.length || nj >= ys.length) continue;
      const idx = nj * xs.length + ni;
      if (!seen[idx] && pass(ni, nj)) {
        seen[idx] = 1;
        queue.push([ni, nj]);
      }
    }
  }
  return false;
}

describe('地形与墙体基础规则（连续设计沿用同一套数值）', () => {
  it('地形 ID 与颜色唯一；墙体 ID 唯一且 7 种墙体全部可破坏（无不可摧毁墙）', () => {
    const ids = new Set<number>();
    const colors = new Set<string>();
    for (const t of TERRAIN_SPECS) {
      assert.ok(!ids.has(t.id));
      assert.ok(!colors.has(t.color), `地形颜色重复 ${t.color}`);
      ids.add(t.id);
      colors.add(t.color);
      assert.ok(!('char' in t), '连续地形不再需要格子字符');
    }
    assert.equal(WALL_SPECS.length, 7);
    const wIds = new Set<number>();
    for (const w of WALL_SPECS) {
      assert.ok(!wIds.has(w.id));
      wIds.add(w.id);
      assert.equal(w.destructible, true, `${w.name} 应可被武器摧毁`);
      assert.equal(isDestructibleWall(w.id), true, `${w.name} 应可被武器摧毁`);
      assert.equal(isIndestructibleWall(w.id), false, `${w.name} 不应为不可摧毁墙`);
    }
    assert.equal(isDestructibleWall(WALL_WOOD), true);
    assert.equal(isDestructibleWall(WALL_BRICK), true);
    assert.equal(isDestructibleWall(WALL_SANDBAG), true);
    assert.equal(isDestructibleWall(WALL_STEEL), true);
    assert.equal(isDestructibleWall(WALL_ICE), true);
    assert.equal(isDestructibleWall(WALL_ROCK), true);
    assert.equal(isDestructibleWall(WALL_BASTION), true);
  });

  it('可摧毁墙破拆发数与真实武器公式 evaluateHit 完全一致', () => {
    for (const spec of WALL_SPECS.filter((w) => w.destructible)) {
      const weapons = [
        ['machineGun', WEAPON_CATALOG['machine-gun']],
        ['lightCannon', WEAPON_CATALOG['light-cannon']],
        ['standardCannon', WEAPON_CATALOG['standard-cannon']],
        ['heavyCannon', WEAPON_CATALOG['heavy-cannon']],
      ] as const;
      for (const [key, weapon] of weapons) {
        const hit = evaluateHit(weapon, spec.defense, { distance: 0 });
        const expected = hit.damage <= 0 ? Number.POSITIVE_INFINITY : Math.ceil(spec.hp / hit.damage);
        assert.equal(spec.shotsToBreak[key], expected, `${spec.name} 对 ${weapon.name} 破拆标注错误`);
      }
    }
  });

  it('河流/岩浆致命、雪缩屏幕视野、植被视野层级参数正确', () => {
    assert.equal(getTerrainSpec(T_RIVER).lethalToTank, true);
    assert.equal(getTerrainSpec(T_LAVA).lethalToTank, true);
    assert.equal(getTerrainSpec(T_RIVER).blocksBullet, false);
    assert.equal(getTerrainSpec(T_LAVA).blocksBullet, false);
    assert.ok(getTerrainSpec(T_SNOW).screenVisionMultiplier < 1);
    assert.equal(getTerrainSpec(T_GRASS).visionMode, 'conceal');
    assert.equal(getTerrainSpec(T_SHRUB).visionMode, 'block');
    assert.equal(getTerrainSpec(T_TREES).visionMode, 'block');
    for (const id of [T_GRASS, T_SHRUB, T_TREES]) assert.equal(getTerrainSpec(id).blocksBullet, false);
  });
});

describe('连续几何模型（非格子）核心规则验证', () => {
  it('新模型不含格子数组，坐标支持任意浮点连续位置', () => {
    const m = createEmptyMap(120, 80, 'desert');
    assert.equal(m.version, 3);
    assert.equal(m.format, 'continuous');
    assert.ok(!('cells' in m) && !('terrain' in m) && !('cols' in m));
    m.walls.push({ id: 'w1', wallId: WALL_ROCK, shape: 'capsule', x1: 12.34, y1: 20.56, x2: 19.87, y2: 24.12, thickness: 1.25 });
    // 胶囊墙段内部为负距离、外部为正距离
    assert.ok(wallSignedDistance(m.walls[0], 16, 22.3) < 0);
    assert.ok(wallSignedDistance(m.walls[0], 16, 30) > 0);
  });

  it('河流与岩浆挡车但不挡子弹；桥梁覆盖河面后该处安全可通行', () => {
    const m = createEmptyMap(100, 80, 'plains');
    // 宽 10 格竖向河流横贯地图中央 x∈[45,55]
    m.terrains.push({ id: 'r1', terrainId: T_RIVER, kind: 'rect', x: 45, y: 0, w: 10, h: 80, radius: 0 });
    assert.equal(isLethalAtPoint(m, 50, 40), true, '河流中心必须致命');
    assert.equal(isPassableAt(m, 50, 40, CLEARANCE), false);
    assert.equal(getTerrainAtPoint(m, 35, 40), T_GROUND);
    // 没有墙挡在河道上时，子弹从 (30,40) 直线飞到 (70,40) 不会被河流销毁
    assert.equal(raycastBulletWallDistance(m, 30, 40, 70, 40), null, '子弹应飞越河流不被水挡住');

    // 放一座桥在 y=40 处：桥面后画覆盖河流，桥中心不再是致命水面
    m.terrains.push({ id: 'b1', terrainId: T_BRIDGE, kind: 'rect', x: 40, y: 37.5, w: 20, h: 5, radius: 0.4 });
    assert.equal(getTerrainAtPoint(m, 50, 40), T_BRIDGE, '桥板应覆盖下层河流');
    assert.equal(isLethalAtPoint(m, 50, 40), false, '桥面上坦克不应被河流杀死');
    assert.equal(isPassableAt(m, 50, 40, CLEARANCE), true);
    assert.equal(isLethalAtPoint(m, 50, 20), true, '桥外河道仍然致命');

    // 在弹道线上加一堵连续胶囊墙：子弹撞墙即停，被墙拦截距离 < 到目标距离
    m.walls.push({ id: 'w-block', wallId: WALL_BRICK, shape: 'capsule', x1: 40, y1: 37, x2: 40, y2: 43, thickness: 1.2 });
    const hitDist = raycastBulletWallDistance(m, 30, 40, 70, 40);
    assert.ok(hitDist !== null && hitDist > 9 && hitDist < 10.5, `子弹应在砖墙处停下（实测 ${hitDist}）`);
  });

  it('树林与灌木遮挡视线射线，但子弹穿林而过不被拦截', () => {
    const m = createEmptyMap(100, 80, 'plains');
    m.terrains.push({ id: 'forest1', terrainId: T_TREES, kind: 'ellipse', cx: 50, cy: 40, rx: 8, ry: 8 });
    // 子弹穿过树林中心 (40,40)->(60,40)：无墙时返回 null（子弹直达）
    assert.equal(raycastBulletWallDistance(m, 40, 40, 60, 40), null, '子弹不应被树木拦截');

    // 视线从树林边缘外 (40,40) 射向右侧：视线被树林边界截断，走不远
    const occ = buildVisionOccluders(m);
    const visDist = raycastVisionDistance(m, 41, 40, 0, 25, occ);
    assert.ok(visDist < 3, `视线应在树林边缘被遮挡（实测可视距离 ${visDist}）`);

    // 草丛不截断外部视线射线（草丛只隐蔽内部单位）
    m.terrains.push({ id: 'g1', terrainId: T_GRASS, kind: 'ellipse', cx: 50, cy: 20, rx: 8, ry: 6 });
    const occ2 = buildVisionOccluders(m);
    assert.ok(raycastVisionDistance(m, 41, 20, 0, 25, occ2) > 20, '草丛不应像墙一样截断视线射线');
  });
});

describe('7 张独立连续主题地图', () => {
  it('按顺序包含用户指定的 7 张地图，且各自独立成文件', () => {
    assert.deepEqual(
      MAP_CATALOG.map((m) => m.biome),
      ['desert', 'plains', 'snow', 'volcano', 'city', 'neon', 'future'],
    );
    for (const meta of MAP_CATALOG) {
      const tsFile = path.join(rootDir, 'src', 'maps', `${meta.biome}.ts`);
      const jsonFile = path.join(rootDir, 'maps', `${meta.biome}.json`);
      assert.ok(fs.existsSync(tsFile), `缺少独立地图模块文件 ${tsFile}`);
      assert.ok(fs.existsSync(jsonFile), `缺少独立 JSON 地图文件 ${jsonFile}`);

      // 磁盘上的独立 JSON 与当前生成器导出的连续 JSON 完全一致
      const diskText = fs.readFileSync(jsonFile, 'utf8');
      const parsed = parseMapJson(diskText);
      assert.equal(parsed.biome, meta.biome);
      assert.equal(serializeMap(parsed), serializeMap(meta.build()), `${meta.biome}.json 与生成器不同步，请运行 node scripts/export-maps.mjs`);
    }
  });

  it('7 张地图的主题基础地面色与强调色均不重复（颜色区分明显）', () => {
    const grounds = new Set<string>();
    const accents = new Set<string>();
    for (const meta of MAP_CATALOG) {
      grounds.add(getBiomePalette(meta.biome).groundColor);
      accents.add(getBiomePalette(meta.biome).accentColor);
    }
    assert.equal(grounds.size, 7);
    assert.equal(accents.size, 7);
  });

  it('七张地图均不出现圆形墙体与闭合墙环（墙体只组成开放式墙段/折线掩体）', () => {
    const segPointDist = (ax: number, ay: number, bx: number, by: number, px: number, py: number): number => {
      const dx = bx - ax;
      const dy = by - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
    };
    for (const meta of MAP_CATALOG) {
      const map = meta.build();
      const circles = map.walls.filter((w) => w.shape === 'circle');
      assert.equal(circles.length, 0, `${meta.biome} 不应出现圆形墙体（实测 ${circles.length} 个）`);

      // 胶囊墙段接触图：墙段本体 + 相互接触边若形成环，即为闭合墙体
      const caps = map.walls.filter((w) => w.shape === 'capsule');
      const parent = Array.from({ length: caps.length * 2 }, (_, i) => i);
      const find = (i: number): number => {
        let k = i;
        while (parent[k] !== k) {
          parent[k] = parent[parent[k]];
          k = parent[k];
        }
        return k;
      };
      const union = (a: number, b: number): boolean => {
        const ra = find(a);
        const rb = find(b);
        if (ra === rb) return false;
        parent[ra] = rb;
        return true;
      };
      for (let i = 0; i < caps.length; i += 1) union(i * 2, i * 2 + 1);
      let cycles = 0;
      for (let i = 0; i < caps.length; i += 1) {
        for (let j = i + 1; j < caps.length; j += 1) {
          const a = caps[i];
          const b = caps[j];
          const dist = Math.min(
            segPointDist(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1),
            segPointDist(a.x1, a.y1, a.x2, a.y2, b.x2, b.y2),
            segPointDist(b.x1, b.y1, b.x2, b.y2, a.x1, a.y1),
            segPointDist(b.x1, b.y1, b.x2, b.y2, a.x2, a.y2),
          );
          if (dist > a.thickness / 2 + b.thickness / 2 + 0.25) continue;
          let best = Number.POSITIVE_INFINITY;
          let ai = 0;
          let bi = 0;
          const ae: Array<[number, number]> = [
            [a.x1, a.y1],
            [a.x2, a.y2],
          ];
          const be: Array<[number, number]> = [
            [b.x1, b.y1],
            [b.x2, b.y2],
          ];
          for (let p = 0; p < 2; p += 1) {
            for (let q = 0; q < 2; q += 1) {
              const d = Math.hypot(ae[p][0] - be[q][0], ae[p][1] - be[q][1]);
              if (d < best) {
                best = d;
                ai = p;
                bi = q;
              }
            }
          }
          if (!union(i * 2 + ai, j * 2 + bi)) cycles += 1;
        }
      }
      assert.equal(cycles, 0, `${meta.biome} 存在 ${cycles} 处闭合墙环（墙体首尾相接成闭合围合）`);
    }
  });

  for (const meta of MAP_CATALOG) {
    describe(`${meta.name} · ${meta.subtitle}（src/maps/${meta.biome}.ts）`, () => {
      const map = buildMapByBiome(meta.biome);

      it('使用纯连续几何元素（样条/椭圆环地形 + 胶囊墙段/圆形掩体），非格子方块', () => {
        assert.equal(map.version, 3);
        assert.equal(map.format, 'continuous');
        assert.ok(map.terrains.length >= 8, '应有充足的连续地形区域');
        const hasSmoothTerrain = map.terrains.some((t) => t.kind === 'blob' || t.kind === 'path' || t.kind === 'ring' || t.kind === 'ellipse');
        assert.ok(hasSmoothTerrain, '必须包含平滑连续曲线地形');
        const hasCapsuleOrCircle = map.walls.some((w) => w.shape === 'capsule' || w.shape === 'circle');
        assert.ok(hasCapsuleOrCircle, '必须使用连续胶囊墙段或圆形掩体');

        // 非整数墙厚或浮点坐标证明非整数格吸附
        const hasFloatGeometry = map.walls.some(
          (w) => (w.shape === 'capsule' && !Number.isInteger(w.thickness)) || (w.shape === 'circle' && !Number.isInteger(w.radius)),
        );
        assert.ok(hasFloatGeometry, '墙体厚度/半径应为连续浮点尺寸而非整格块');
      });

      it('尺寸超出一屏，需要移动才能看完', () => {
        assert.ok(map.width >= 100 && map.height >= 80);
        assert.ok(map.width * 32 >= 3200 && map.height * 32 >= 2500);
      });

      it('最快装甲车（默认蓝图）沿最短净空路线从 P 开到 E 约需 1 分钟', () => {
        const car = assembleUnit(createDefaultUnitBlueprint('armored-car')).summary;
        // 口径基准：四类底盘中最快的装甲车。核心动力曲线再设计（轻底盘峰功率压低 0.370→0.300、中/重抬高）
        // 后默认蓝图极速 5.04 → 4.40 格/s，地图东西向穿越约 68s；若数值平衡变动需同步复核地图尺度
        assert.ok(car.maxSpeed > 4.35 && car.maxSpeed < 4.45, `默认装甲车极速基准变动：${car.maxSpeed}`);
        const route = shortestPassablePath(map, 0.75);
        assert.ok(Number.isFinite(route), 'P→E 应存在不拆墙可通行路线');
        const seconds = route / car.maxSpeed;
        assert.ok(
          seconds >= 64 && seconds <= 73,
          `默认装甲车全速走 P→E 最短路线 ${route.toFixed(1)} 格约需 ${seconds.toFixed(2)}s，应约 1 分钟量级（64–73s）`,
        );
        // 直线距离也不能靠绕路凑时长：即使无障碍全速直开也应接近 1 分钟
        const straight = Math.hypot(map.enemy.x - map.player.x, map.enemy.y - map.player.y);
        assert.ok(
          straight / car.maxSpeed >= 50,
          `P→E 直线全速仅 ${(straight / car.maxSpeed).toFixed(2)}s，地图东西向仍偏短`,
        );
      });

      it('左右连续可通行区域与地形基本严格镜像对称（公平性）', () => {
        let terrainMismatch = 0;
        let wallFieldMaxDiff = 0;
        const minWallDist = (px: number, py: number): number => {
          let m = Infinity;
          for (const w of map.walls) m = Math.min(m, wallSignedDistance(w, px, py));
          return m;
        };
        for (let x = BORDER_THICKNESS + 1.3; x < map.width / 2; x += 1.9) {
          for (let y = BORDER_THICKNESS + 1.3; y < map.height - BORDER_THICKNESS - 1; y += 1.9) {
            const mx = map.width - x;
            if (getTerrainAtPoint(map, x, y) !== getTerrainAtPoint(map, mx, y)) terrainMismatch += 1;
            const diff = Math.abs(minWallDist(x, y) - minWallDist(mx, y));
            if (diff > wallFieldMaxDiff) wallFieldMaxDiff = diff;
          }
        }
        assert.equal(terrainMismatch, 0, `地形左右镜像不一致采样点：${terrainMismatch}`);
        assert.ok(wallFieldMaxDiff < 1e-5, `墙体距离场左右镜像不对称（最大误差 ${wallFieldMaxDiff} 格）`);
      });

      it('出生点安全且互为镜像（有碰撞净空、不在致命液体上）', () => {
        assert.ok(map.player && map.enemy);
        assert.ok(Math.abs(map.enemy.x - (map.width - map.player.x)) < 0.05);
        assert.ok(Math.abs(map.enemy.y - map.player.y) < 0.05);
        assert.ok(isPassableAt(map, map.player.x, map.player.y, CLEARANCE));
        assert.ok(isPassableAt(map, map.enemy.x, map.enemy.y, CLEARANCE));
      });

      it('不拆墙也能从 P 到 E，且北/中/南三走廊连续贯通、净空可达率 ≥98%', () => {
        assert.ok(map.player && map.enemy);
        const { xs, ys } = buildSampleGrid(map, 1.5);
        const pass = new Uint8Array(xs.length * ys.length);
        for (let j = 0; j < ys.length; j += 1) {
          for (let i = 0; i < xs.length; i += 1) {
            if (isPassableAt(map, xs[i], ys[j], CLEARANCE)) pass[j * xs.length + i] = 1;
          }
        }

        // 找离 P 与 E 最近的可通行采样点
        const nearestPassableIdx = (p: { x: number; y: number }): number => {
          let best = -1;
          let bd = Infinity;
          for (let j = 0; j < ys.length; j += 1) {
            for (let i = 0; i < xs.length; i += 1) {
              if (!pass[j * xs.length + i]) continue;
              const d = Math.hypot(xs[i] - p.x, ys[j] - p.y);
              if (d < bd) {
                bd = d;
                best = j * xs.length + i;
              }
            }
          }
          return best;
        };
        const startIdx = nearestPassableIdx(map.player);
        const enemyIdx = nearestPassableIdx(map.enemy);
        const seen = new Uint8Array(pass.length);
        seen[startIdx] = 1;
        const queue = [startIdx];
        for (let k = 0; k < queue.length; k += 1) {
          const cur = queue[k];
          const ci = cur % xs.length;
          const cj = Math.floor(cur / xs.length);
          for (const [di, dj] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]) {
            const ni = ci + di;
            const nj = cj + dj;
            if (ni < 0 || nj < 0 || ni >= xs.length || nj >= ys.length) continue;
            const nIdx = nj * xs.length + ni;
            if (!seen[nIdx] && pass[nIdx]) {
              seen[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }
        assert.equal(seen[enemyIdx], 1, '不拆墙时 P 无法到达 E');

        let openCount = 0;
        for (let i = 0; i < pass.length; i += 1) if (pass[i]) openCount += 1;
        assert.ok(queue.length / openCount >= 0.98, `净空可达率过低：${((queue.length / openCount) * 100).toFixed(1)}%`);

        const h = map.height;
        assert.ok(canCrossBandContinuous(map, 4, h * 0.3), '北侧走廊未贯通');
        assert.ok(canCrossBandContinuous(map, h * 0.35, h * 0.65), '中路走廊未贯通');
        assert.ok(canCrossBandContinuous(map, h * 0.7, h - 4), '南侧走廊未贯通');
      });

      it('墙体全部可摧毁（无不可摧毁墙）、墙体类型多样、地形与地标标注齐全', () => {
        const wb = countWallBreakdown(map);
        assert.equal(wb.indestructible, 0, `不应存在不可摧毁墙：实测 ${wb.indestructible} 处`);
        assert.ok(wb.destructible >= 25, `可摧毁墙对象偏少：${wb.destructible}`);
        const wallTypes = new Set(map.walls.map((w) => w.wallId));
        assert.ok(wallTypes.size >= 4, `墙体类型偏少：仅 ${wallTypes.size} 种`);
        const terrainIds = new Set(map.terrains.map((t) => t.terrainId));
        assert.ok(terrainIds.size >= 4, '应使用至少 4 种不同地形');
        const kinds = new Set(map.landmarks.map((l) => l.kind));
        assert.ok(kinds.has('landmark'));
        assert.ok(kinds.has('building-group'));
        for (const lm of map.landmarks) {
          assert.ok(lm.x >= 0 && lm.y >= 0 && lm.x + lm.w <= map.width && lm.y + lm.h <= map.height);
        }
      });

      it('version 3 连续 JSON 序列化与解析往返稳定', () => {
        const s1 = serializeMap(map);
        const p1 = parseMapJson(s1);
        assert.equal(p1.width, map.width);
        assert.equal(p1.height, map.height);
        assert.equal(p1.terrains.length, map.terrains.length);
        assert.equal(p1.walls.length, map.walls.length);
        assert.equal(p1.landmarks.length, map.landmarks.length);
        assert.equal(serializeMap(p1), s1, '二次序列化应与首次完全一致（无损）');
      });
    });
  }
});

describe('连续 JSON 导入校验', () => {
  it('拒绝旧版格子网格 JSON（version 1/2 带 grid 数组）并给出明确说明', () => {
    const legacy = JSON.stringify({ version: 2, cols: 25, rows: 17, grid: Array(17).fill('x') });
    assert.throws(() => parseMapJson(legacy), /旧版格子网格/);
  });

  it('拒绝把出生点放在河流/岩浆或墙体内的地图', () => {
    const m = createEmptyMap(100, 80, 'plains');
    m.terrains.push({ id: 'lava1', terrainId: T_LAVA, kind: 'ellipse', cx: 50, cy: 40, rx: 8, ry: 8 });
    m.player = { x: 50, y: 40 };
    assert.throws(() => parseMapJson(serializeMap(m)), /致命地形/);

    const m2 = createEmptyMap(100, 80, 'desert');
    m2.walls.push({ id: 'rw', wallId: WALL_ROCK, shape: 'circle', x: 20, y: 20, radius: 4 });
    m2.enemy = { x: 20, y: 20 };
    assert.throws(() => parseMapJson(serializeMap(m2)), /墙体内部/);
  });

  it('地形图层覆盖顺序符合预期（后画的地形覆盖先画的地形）', () => {
    const m: MapState = createEmptyMap(80, 60, 'snow');
    const snowShape: TerrainShape = { id: 's', terrainId: T_SNOW, kind: 'ellipse', cx: 40, cy: 30, rx: 15, ry: 10 };
    const roadShape: TerrainShape = { id: 'r', terrainId: 1, kind: 'ellipse', cx: 40, cy: 30, rx: 6, ry: 4 };
    m.terrains.push(snowShape, roadShape);
    assert.equal(getTerrainAtPoint(m, 40, 30), 1, '后画的道路覆盖深雪');
    assert.equal(getTerrainAtPoint(m, 40, 36), T_SNOW, '道路之外仍是深雪');
  });
});
