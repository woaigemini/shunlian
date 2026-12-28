/**
 * 游戏独立版的 Service Worker 支持。
 *
 * 平台版由平台根目录的 `sw.js` 统一控制；完整版（直接部署游戏 dist）没有平台外壳，
 * 需要菜单 / 战斗页自己注册，才能让二次进入与菜单空闲预取命中缓存。
 */

export function registerGameServiceWorker(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  const isProd = (import.meta as ImportMeta & { env?: { PROD?: boolean } }).env?.PROD !== false
  if (!isProd) return
  let refreshing = false
  // 新 SW 接管后自动刷新一次，确保完整版独立站点也能立即拿到新版本，而不是继续使用旧缓存。
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing) return
    refreshing = true
    window.location.reload()
  })
  void navigator.serviceWorker
    .register('./sw.js')
    .then(registration => registration.update())
    .catch(() => {
      /* 浏览器不支持或部署环境不允许 SW 时静默降级 */
    })
}

/** 等待 SW 激活（最多 timeoutMs），供菜单空闲预取使用。 */
export async function waitForGameServiceWorker(timeoutMs = 5000): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false
  try {
    await Promise.race([
      navigator.serviceWorker.ready.then(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, timeoutMs)),
    ])
    return true
  } catch {
    return false
  }
}