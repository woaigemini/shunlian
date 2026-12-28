import { copyFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const rootDir = dirname(fileURLToPath(import.meta.url));

/**
 * 运行时资源引用改写到压缩格式：
 * 源码 / 测试继续使用 WAV / PNG 原始烘焙文件；
 * 生产构建使用 optimize-assets 生成的 MP3 / WebP，开发服务器必须保留原始资源，
 * 否则缺少压缩资源（例如干净检出 / 未安装 ffmpeg）时菜单配乐会静默消失。
 */
function compressedAssetRefs(): Plugin {
  return {
    name: 'compressed-asset-refs',
    enforce: 'post',
    transform(code, id) {
      const cleanId = id.split('?')[0];
      if (!/\.(ts|js|css|json)$/i.test(cleanId) || cleanId.includes('/node_modules/')) return;
      const next = code.replace(/\.wav\b/g, '.mp3').replace(/\.png\b/g, '.webp');
      return next === code ? null : { code: next, map: null };
    },
  };
}

/** 把平台根目录的 Service Worker 复制到游戏构建产物，完整版独立部署也能缓存资源。 */
function copyServiceWorker(): Plugin {
  return {
    name: 'copy-service-worker',
    apply: 'build',
    closeBundle() {
      const source = resolve(rootDir, '../../public/sw.js');
      if (existsSync(source)) copyFileSync(source, resolve(rootDir, 'dist/sw.js'));
    },
  };
}

/**
 * 成品构建配置：只输出正式产品页面。
 * - index.html：成品入口（进入主菜单）
 * - menu.html：登录 / 主菜单 / 匹配对战 / 人机对战 / 坦克库 / 设置
 * - local.html：本地版入口（由 scripts/gen-local-html.mjs 从 menu.html 生成，仅离线功能）
 * - beta.html：战斗地图
 *
 * 调试台（地图编辑器、底盘与炮塔调试、按键操控调试）、美术预览页、
 * 音效实验室与平衡性报告页均属于开发资料，不参与成品构建。
 */
export default defineConfig(({ command }) => {
  const plugins: Plugin[] = command === 'build' ? [compressedAssetRefs()] : [];
  if (command === 'build') plugins.push(copyServiceWorker());
  return {
    // 作为瞬连游戏库的子应用部署到 /games/tank-arena/，必须使用相对资源路径。
    base: './',
    // 仅生产构建改写压缩资源；开发服务器继续使用 public/ 下可信的原始 WAV / PNG。
    plugins,
    server: {
      watch: {
        // 忽略临时目录（浏览器调试配置、日志等），避免文件被锁定时监听器抛出 EBUSY 导致进程崩溃。
        ignored: ['**/.tmp/**', '**/.screenshots/**', '**/dist/**', '**/*.log'],
      },
    },
    build: {
      // 每次构建先清空 dist，避免旧的源码包 / 旧 chunk 残留进部署产物
      emptyOutDir: true,
      // 兼容联想浏览器（SLBrowser 9 / 旧 Chromium）与 Edge 等主流内核
      target: 'es2018',
      rollupOptions: {
        input: {
          index: resolve(rootDir, 'index.html'),
          menu: resolve(rootDir, 'menu.html'),
          local: resolve(rootDir, 'local.html'),
          beta: resolve(rootDir, 'beta.html'),
        },
      },
    },
  };
});
