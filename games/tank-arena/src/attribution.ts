/**
 * 作品署名与来源信息（公开版本）
 *
 * 署名只使用公开昵称 `@woaigemini`，不包含姓名、学校、手机号、邮箱等隐私信息。
 * 本模块只负责展示与来源说明，不参与任何授权校验，也不影响游戏运行。
 */

export const ATTRIBUTION = Object.freeze({
  author: '@woaigemini',
  work: '坦克对战 / TANK ARENA',
  watermark: 'TANK ARENA · @woaigemini',
  footer: 'TANK ARENA · 作者 @woaigemini',
});

/** 启动时写入控制台的公开署名信息 */
export function attributionConsoleLine(): string {
  return `[${ATTRIBUTION.work}] 作者：${ATTRIBUTION.author} · 保留署名与来源`;
}