/**
 * 炮台转盘探测器美术模块统一出口（建模 + 贴图 + 探测特效）
 * 供预览页、烘焙脚本、GameApp 与测试直接引用；
 * 与 src/turret/detector.ts 纯逻辑模块分离，不修改探测规则。
 */
export * from './detectorArtModel';
export * from './detectorArtTexture';
export * from './detectorFxArtModel';
export * from './detectorFxArtTexture';
export * from './detectorVisionArt';
