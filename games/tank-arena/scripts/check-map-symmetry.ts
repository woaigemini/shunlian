/**
 * 临时校验脚本：检查七张地图左右镜像对称性。
 * 采样地形 ID 与墙体占据情况，比较 (x, y) 与 (width - x, y)。
 * 输出每个地图的不一致采样点数。
 */
import { MAP_CATALOG, buildMapByBiome } from '../src/maps/index';
import { getTerrainAtPoint, isPointInWall } from '../src/mapModel';

for (const meta of MAP_CATALOG) {
  const map = buildMapByBiome(meta.biome);
  let terrainMismatch = 0;
  let wallMismatch = 0;
  let samples = 0;
  const examples: string[] = [];
  for (let y = 1; y < map.height; y += 2) {
    for (let x = 1; x < map.width; x += 2) {
      const mx = map.width - x;
      if (mx < 0 || mx >= map.width) continue;
      samples += 1;
      const t1 = getTerrainAtPoint(map, x, y);
      const t2 = getTerrainAtPoint(map, mx, y);
      if (t1 !== t2) {
        terrainMismatch += 1;
        if (examples.length < 3) examples.push(`terrain (${x},${y})=${t1} vs (${mx},${y})=${t2}`);
      }
      const w1 = map.walls.some((w) => isPointInWall(w, x, y));
      const w2 = map.walls.some((w) => isPointInWall(w, mx, y));
      if (w1 !== w2) {
        wallMismatch += 1;
        if (examples.length < 6) examples.push(`wall (${x},${y})=${w1} vs (${mx},${y})=${w2}`);
      }
    }
  }
  console.log(
    `${meta.biome}: samples=${samples} terrainMismatch=${terrainMismatch} wallMismatch=${wallMismatch} ${terrainMismatch === 0 && wallMismatch === 0 ? 'SYMMETRIC' : 'ASYMMETRIC'}`,
  );
  for (const e of examples) console.log('  ', e);
}