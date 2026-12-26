import { type MapState } from '../mapModel';
import { type BiomeId } from '../mapTerrain';
import { DESERT_META } from './desert';
import { PLAINS_META } from './plains';
import { SNOW_META } from './snow';
import { VOLCANO_META } from './volcano';
import { CITY_META } from './city';
import { NEON_META } from './neon';
import { FUTURE_META } from './future';
import type { MapMeta } from './builder';

export type { MapMeta } from './builder';

/**
 * 七张独立地图目录（按用户指定顺序）
 * 每张地图的完整几何与说明都在 src/maps/ 下各自的独立模块里维护：
 * - desert.ts / plains.ts / snow.ts / volcano.ts / city.ts / neon.ts / future.ts
 * 对应的独立 JSON 地图文件位于项目根目录 maps/<biome>.json（由 scripts/export-maps.mjs 导出）。
 */
export const MAP_CATALOG: readonly MapMeta[] = [
  DESERT_META,
  PLAINS_META,
  SNOW_META,
  VOLCANO_META,
  CITY_META,
  NEON_META,
  FUTURE_META,
];

export const MAP_MODULE_FILES: Readonly<Record<BiomeId, string>> = {
  desert: 'src/maps/desert.ts',
  plains: 'src/maps/plains.ts',
  snow: 'src/maps/snow.ts',
  volcano: 'src/maps/volcano.ts',
  city: 'src/maps/city.ts',
  neon: 'src/maps/neon.ts',
  future: 'src/maps/future.ts',
};

export function getMapMeta(biome: BiomeId): MapMeta {
  return MAP_CATALOG.find((m) => m.biome === biome) ?? MAP_CATALOG[0];
}

export function buildMapByBiome(biome: BiomeId): MapState {
  return getMapMeta(biome).build();
}

export function isBiomePresetId(value: string | null | undefined): value is BiomeId {
  return !!value && MAP_CATALOG.some((m) => m.biome === value);
}
