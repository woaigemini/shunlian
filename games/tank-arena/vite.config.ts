import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = dirname(fileURLToPath(import.meta.url));

/**
 * 成品构建配置：只输出正式产品页面。
 * - index.html：成品入口（进入主菜单）
 * - menu.html：登录 / 主菜单 / 匹配对战 / 人机对战 / 坦克库 / 设置
 * - beta.html：战斗地图
 *
 * 调试台（地图编辑器、底盘与炮塔调试、按键操控调试）、美术预览页、
 * 音效实验室与平衡性报告页均属于开发资料，不参与成品构建。
 */
export default defineConfig({
  // 作为瞬连游戏库的子应用部署到 /games/tank-arena/，必须使用相对资源路径。
  base: './',
  build: {
    rollupOptions: {
      input: {
        index: resolve(rootDir, 'index.html'),
        menu: resolve(rootDir, 'menu.html'),
        beta: resolve(rootDir, 'beta.html'),
      },
    },
  },
});
