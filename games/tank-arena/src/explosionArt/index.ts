/**
 * 坦克核心殉爆美术模块统一出口（建模 + 贴图）
 * 供预览页、烘焙脚本、整合版渲染与测试直接引用；与 src/chassis/coreExplosion 纯逻辑公式分离，不修改爆炸规则。
 */
export * from './explosionArtModel';
export * from './explosionArtTexture';
