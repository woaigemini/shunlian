/**
 * 坦克受击与核心殉爆音效模块统一出口（src/tankCombatAudio/）
 *
 * 坦克战斗反馈的两类声音（车体受击 + 核心殉爆），与基地防御 / 武器 / 炮塔 / 底盘音效同源同风格：
 * - tankCombatAudio.ts       纯 TypeScript 离线合成内核（无 DOM 依赖，可在 Node 中烘焙 / 测试）
 * - tankCombatAudioPlayer.ts Web Audio 实时播放封装（浏览器试听页与游戏整合层使用，支持延迟起播）
 */
export * from './tankCombatAudio';
export * from './tankCombatAudioPlayer';
