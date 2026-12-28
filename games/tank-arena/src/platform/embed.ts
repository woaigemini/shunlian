/**
 * 瞬连游戏库「全屏覆盖层」嵌入支持。
 *
 * 平台以 iframe 覆盖层启动游戏时会在入口 URL 追加 ?embed=1&from=platform：
 * - 游戏内部跳转需要继续携带该参数，保证战斗页 / 菜单页仍处于覆盖层；
 * - 游戏内「返回游戏库」与 Esc 键通过 postMessage 通知平台关闭覆盖层；
 * - 直接打开游戏（非 iframe、非 embed）时行为保持不变。
 */

const EXIT_MESSAGE = 'shunlian:exit-game'
const READY_MESSAGE = 'shunlian:game-ready'

/**
 * 通知平台「游戏界面已可交互」。
 *
 * 平台的加载遮罩原本要等 iframe 的 load 事件，而 load 会被加载页动画贴图等
 * 非关键资源拖住；改为在菜单 / 战场真正就绪时主动发消息，平台即可提前撤掉遮罩。
 */
export function notifyPlatformReady(): void {
  if (window.parent === window) return
  const origin = window.location.origin === 'null' ? '*' : window.location.origin
  try {
    window.parent.postMessage({ type: READY_MESSAGE }, origin)
  } catch {
    /* 跨域或父窗口不可用时忽略 */
  }
  // 嵌入模式下主动聚焦游戏文档：否则平台页面仍持有键盘焦点，WASD 会落在父页面
  try {
    window.focus()
  } catch {
    /* 浏览器拒绝聚焦时由用户点击画面兜底 */
  }
}

export function isEmbedded(): boolean {
  try {
    if (window.self !== window.top) return true
  } catch {
    return true
  }
  return new URLSearchParams(window.location.search).get('embed') === '1'
}

/** 给游戏内部相对链接补上 embed=1&from=platform，保持嵌入模式跨页面生效 */
export function withEmbedParams(url: string): string {
  if (!isEmbedded()) return url
  const hashIndex = url.indexOf('#')
  const hash = hashIndex >= 0 ? url.slice(hashIndex) : ''
  const base = hashIndex >= 0 ? url.slice(0, hashIndex) : url
  const queryIndex = base.indexOf('?')
  const path = queryIndex >= 0 ? base.slice(0, queryIndex) : base
  const params = new URLSearchParams(queryIndex >= 0 ? base.slice(queryIndex + 1) : '')
  params.set('embed', '1')
  if (!params.has('from')) params.set('from', 'platform')
  return `${path}?${params.toString()}${hash}`
}

/** 退出游戏覆盖层；非嵌入模式回退为跳转游戏库 */
export function exitToPlatform(): void {
  if (window.parent !== window) {
    const origin = window.location.origin === 'null' ? '*' : window.location.origin
    window.parent.postMessage({ type: EXIT_MESSAGE }, origin)
    return
  }
  window.location.href = '../../index.html#/game/tank-arena'
}

/** 嵌入模式下按 Esc 退出游戏；设置页改键捕获用 Esc 取消时（defaultPrevented）不退出 */
export function bindEmbedEscape(): void {
  if (!isEmbedded()) return
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
    event.preventDefault()
    exitToPlatform()
  })
}