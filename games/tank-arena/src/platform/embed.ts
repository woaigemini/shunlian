/**
 * 瞬连游戏库「全屏覆盖层」嵌入支持。
 *
 * 平台以 iframe 覆盖层启动游戏时会在入口 URL 追加 ?embed=1&from=platform：
 * - 游戏内部跳转需要继续携带该参数，保证战斗页 / 菜单页仍处于覆盖层；
 * - 游戏内「返回游戏库」与 Esc 键通过 postMessage 通知平台关闭覆盖层；
 * - 直接打开游戏（非 iframe、非 embed）时行为保持不变。
 */

const EXIT_MESSAGE = 'shunlian:exit-game'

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