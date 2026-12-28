/**
 * 瞬连 · 静态资源缓存 Service Worker
 *
 * 目标：GitHub Pages 等静态托管在国内网络下首次加载可能很慢，
 * 用 CacheFirst 缓存游戏脚本 / 贴图 / 音频后，二次进入游戏近乎秒开。
 *
 * 策略：
 * - 导航请求（HTML）：NetworkFirst，网络失败时回退缓存，保证能更新版本；
 * - 带指纹的脚本 / 样式：CacheFirst，命中后不再走网络；
 * - 固定路径的贴图 / 音频 / 清单 JSON：NetworkFirst，避免旧缓存把旧贴图、旧音频
 *   一直留在本地（这是「贴图错乱 / 音乐杂音不更新」的常见根因）；
 * - Range 请求（<audio> 拖动进度）不拦截，交给浏览器原生处理；
 * - 只处理同源 GET，绝不缓存跨域或接口响应。
 */

const CACHE_NAME = 'shunlian-static-v4-20261228'
const STATIC_EXT = /\.(?:html|js|mjs|css|json|webp|png|jpe?g|gif|svg|mp3|m4a|ogg|wav|woff2?|ttf|otf)$/i
// 固定文件名资源必须走网络优先：内容更新后不能被旧 Service Worker 缓存继续命中
const VOLATILE_ASSET_EXT = /\.(?:json|webp|png|jpe?g|gif|svg|mp3|m4a|ogg|wav)$/i

self.addEventListener('install', () => {
  void self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(
        keys
          .filter((key) => key.startsWith('shunlian-static-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.endsWith('/sw.js')) return
  // 音频 / 视频 Range 请求不缓存部分响应，交给浏览器处理
  if (request.headers.has('range')) return

  if (request.mode === 'navigate') {
    // 全站 HTML 统一网络优先：确保修复版本立即生效，避免旧缓存继续运行旧逻辑；
    // 网络不可用时再回退缓存，离线 / 弱网仍可进入。
    event.respondWith(networkFirst(request))
    return
  }
  if (VOLATILE_ASSET_EXT.test(url.pathname)) {
    event.respondWith(networkFirst(request))
    return
  }
  if (STATIC_EXT.test(url.pathname)) {
    event.respondWith(cacheFirst(request))
  }
})

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME)
  const hit = await cache.match(request)
  if (hit) return hit
  const response = await fetch(request)
  if (response.ok) {
    cache.put(request, response.clone()).catch(() => {
      /* 配额不足等异常忽略，不影响本次响应 */
    })
  }
  return response
}


async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME)
  try {
    const response = await fetch(request)
    if (response.ok) {
      cache.put(request, response.clone()).catch(() => {
        /* 忽略缓存写入失败 */
      })
    }
    return response
  } catch (error) {
    const hit = await cache.match(request, { ignoreSearch: true })
    if (hit) return hit
    throw error
  }
}