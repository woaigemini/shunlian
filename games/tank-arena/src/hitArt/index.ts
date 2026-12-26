/**
 * 坦克受击美术模块统一出口（建模 + 贴图 + 反馈规则）
 * 供预览页、烘焙脚本、整合版渲染与测试直接引用；与武器 / 生存纯逻辑模块分离，不修改伤害规则。
 */
export * from './hitArtModel';
export * from './hitArtTexture';
