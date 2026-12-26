/**
 * 墙体受击 / 摧毁音效模块统一出口（src/wallAudio/）
 *
 * 墙体系统（src/mapTerrain.ts · src/game/sim.ts）保持纯逻辑、不含音频；本目录以独立模块形式提供音效：
 * - wallAudio.ts       纯 TypeScript 离线合成内核（无 DOM 依赖，可在 Node 中烘焙 / 测试）
 * - wallAudioPlayer.ts Web Audio 实时播放封装（试听页与游戏整合层使用）
 */
export * from './wallAudio';
export * from './wallAudioPlayer';
