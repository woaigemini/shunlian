import type { BiomeId } from '../mapTerrain';

/**
 * 菜单 / 大厅展示所需的最小地图信息。
 *
 * 完整地图目录（src/maps/index.ts）会连带 7 张地图的构图器、地形几何与渲染依赖，
 * 菜单只用名称与副标题，不应把它们全部打进首屏包。此文件保持零重依赖，
 * 数据变动时请与各地图模块的 *_META 同步（仅 name / subtitle 展示字段）。
 */
export interface MapSummary {
  readonly biome: BiomeId;
  readonly name: string;
  readonly subtitle: string;
}

export const MAP_SUMMARIES: readonly MapSummary[] = [
  { biome: 'desert', name: '沙漠', subtitle: '沙丘新月' },
  { biome: 'plains', name: '平原', subtitle: '曲水三渡' },
  { biome: 'snow', name: '雪山', subtitle: '白毛风冰谷' },
  { biome: 'volcano', name: '火山口', subtitle: '熔岩火口湖' },
  { biome: 'city', name: '城市', subtitle: '斜街环岛旧城' },
  { biome: 'neon', name: '霓虹城市', subtitle: '霓虹星环夜' },
  { biome: 'future', name: '未来城', subtitle: '星环方舟' },
];