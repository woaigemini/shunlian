/**
 * 基地防御音效模块统一出口（src/baseAudio/）
 *
 * 基地模块（src/base/）保持纯逻辑、不含音频；本目录以独立模块的形式为其提供防御音效：
 * - baseAudio.ts       纯 TypeScript 离线合成内核（无 DOM 依赖，可在 Node 中烘焙 / 测试）
 * - baseAudioPlayer.ts Web Audio 实时播放封装（浏览器试听页与游戏整合层使用）
 * - demoScene.ts       防御全流程演示时间线（试听页画面与离线演示 WAV 共用）
 */
export * from './baseAudio';
export * from './baseAudioPlayer';
export * from './demoScene';
