/**
 * 基地模块统一出口（src/base/）
 *
 * 新版块「基地」：坦克的出生与复活地点、独立耐久、一主两副多炮塔防御、逐图城墙体瓮城、
 * 被打爆即判负的胜负规则。
 * 设计基准与标定说明见 ./spec.ts 顶部注释；逐图选址说明见 ./placement.ts 的 BASE_SITE_DESIGN；
 * 逐图城墙体选型见 ./walls.ts 的 BASE_WALL_PLANS。纯数据 + 纯逻辑，不含美术 / 渲染 / 音频。
 */
export * from './types';
export * from './spec';
export * from './placement';
export * from './walls';
export * from './defense';
export * from './battle';
