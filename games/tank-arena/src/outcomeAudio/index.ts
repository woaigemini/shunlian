/**
 * 终局音效模块统一出口（src/outcomeAudio/）
 *
 * 对局结束瞬间的两类声音（游戏胜利号角 + 基地摧毁爆炸），与基地防御 / 武器 / 炮塔 / 底盘音效同源同风格：
 * - outcomeAudio.ts       纯 TypeScript 离线合成内核（无 DOM 依赖，可在 Node 中烘焙 / 测试）
 * - outcomeAudioPlayer.ts Web Audio 实时播放封装（浏览器试听页与游戏整合层使用，支持延迟起播）
 */
export * from './outcomeAudio';
export * from './outcomeAudioPlayer';
