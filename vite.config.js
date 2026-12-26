import {defineConfig} from 'vite'

/**
 * 瞬连 · 游戏启动平台
 * 独立游戏产物由 scripts/build-games.mjs 构建到 public/games/<id>/，
 * Vite 会随 public 目录一起发布，平台通过相对路径直接启动。
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1200
  },
  server: {
    host: true
  }
})
