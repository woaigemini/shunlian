/**
 * 基地受击与爆炸美术模块出口
 *
 * - baseFxArtModel：建模数据 / 色板 / 爆炸帧规格 / 反馈规则（纯数据，零 DOM）
 * - baseFxArtTexture：程序化贴图绘制与浏览器画布渲染（烘焙 / 预览）
 * - baseFxController：运行时特效控制器（纯逻辑，零 DOM）
 * - baseFxPaint：世界空间绘制层（消费控制器快照）
 */

export * from './baseFxArtModel';
export * from './baseFxArtTexture';
export * from './baseFxController';
export * from './baseFxPaint';
