/**
 * 加载界面战斗美术贴图烘焙脚本
 *
 * 用法：npm run bake:loading（或 node scripts/bake-loading-art.mjs）
 *
 * 流程：
 * 1. 启动进程内 Vite 开发服务器；
 * 2. 启动无头 Chrome / Edge，通过 CDP 打开 loading-art.html；
 * 3. 在浏览器中调用 src/loading/loadingBattleArt.ts 的 renderLoadingArtPack()；
 * 4. 导出 PNG（源）与 WebP（运行时）到 public/assets/loading/；
 * 5. 生成 loading-atlas.json 与 loading-sheet 总览图，并做像素自检。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'loading');

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

function findBrowser() {
  for (const candidate of BROWSER_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('未找到 Chrome 或 Edge，可通过环境变量 CHROME_PATH 指定浏览器路径');
}

async function waitForFile(filePath, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf8').trim();
      if (content) return content;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`等待浏览器调试端口超时: ${filePath}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

const ASSET_FILES = {
  tankPlayer: 'tank-player',
  tankEnemy: 'tank-enemy',
  tankPlayerWreck: 'tank-player-wreck',
  tankEnemyWreck: 'tank-enemy-wreck',
  muzzleFlash: 'muzzle-flash',
  shell: 'shell',
  hitSpark: 'hit-spark',
  smoke: 'smoke',
  sheet: 'loading-sheet',
};

function saveDataUrl(filePath, dataUrl) {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. 启动 Vite
  const vite = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
  });
  await vite.listen();
  const address = vite.httpServer.address();
  const vitePort = typeof address === 'object' && address ? address.port : 5173;
  const baseUrl = `http://127.0.0.1:${vitePort}`;
  console.log(`[bake-loading] Vite dev server: ${baseUrl}`);

  // 2. 启动无头浏览器
  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loading-bake-'));
  const browser = spawn(
    browserPath,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--hide-scrollbars',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let cdp;
  try {
    const portInfo = (await waitForFile(path.join(userDataDir, 'DevToolsActivePort'))).split(/\r?\n/);
    const debugPort = portInfo[0].trim();
    let targets = [];
    for (let i = 0; i < 50; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        targets = await res.json();
        if (targets.some((t) => t.type === 'page')) break;
      } catch {
        // retry
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget) throw new Error('未找到可用的浏览器页面 target');

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.navigate', { url: `${baseUrl}/loading-art.html` });
    await new Promise((r) => setTimeout(r, 600));

    // 3. 浏览器内绘制全部贴图，并做像素自检
    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const mod = await import('/src/loading/loadingBattleArt.ts');
        const pack = mod.renderLoadingArtPack();
        window.__loadingArtPack = pack;

        const checks = [];
        const px = (canvas, x, y) => Array.from(canvas.getContext('2d').getImageData(x, y, 1, 1).data);

        // 坦克：四角透明、中心区域有像素
        for (const key of ['tankPlayer', 'tankEnemy', 'tankPlayerWreck', 'tankEnemyWreck']) {
          const canvas = pack.canvases[key];
          const corners = [
            px(canvas, 0, 0)[3],
            px(canvas, canvas.width - 1, 0)[3],
            px(canvas, 0, canvas.height - 1)[3],
            px(canvas, canvas.width - 1, canvas.height - 1)[3],
          ];
          const centerAlpha = px(canvas, Math.round(canvas.width / 2), Math.round(canvas.height / 2))[3];
          checks.push({ key, corners, centerAlpha, pass: corners.every((a) => a === 0) && centerAlpha > 0 });
        }

        // 炮口火光：中心必须白热
        const flash = pack.canvases.muzzleFlash;
        const flashCenter = px(flash, 80, 80);
        checks.push({ key: 'muzzleFlash', center: flashCenter, pass: flashCenter[3] > 240 && flashCenter[0] > 240 });

        // 弹丸：头部亮、尾部透明
        const shell = pack.canvases.shell;
        const head = px(shell, 82, 12);
        const tail = px(shell, 2, 12);
        checks.push({ key: 'shell', head, tail, pass: head[3] > 200 && tail[3] < 30 });

        // 爆炸帧：每帧非空，且帧间存在差异
        const explosionStats = [];
        let prev = null;
        for (let i = 0; i < pack.meta.explosion.frames; i += 1) {
          const canvas = pack.canvases['explosion' + i];
          const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let nonEmpty = 0;
          for (let k = 3; k < data.length; k += 4) if (data[k] > 0) nonEmpty += 1;
          let diff = 0;
          if (prev) {
            for (let k = 0; k < data.length; k += 4) {
              if (Math.abs(data[k] - prev[k]) > 18 || Math.abs(data[k + 3] - prev[k + 3]) > 18) diff += 1;
            }
          }
          explosionStats.push({ frame: i, nonEmpty, diff });
          prev = data;
        }
        checks.push({
          key: 'explosion',
          frames: explosionStats,
          pass: explosionStats.every((s) => s.nonEmpty > 2000) && explosionStats.slice(1).every((s) => s.diff > 2000),
        });

        return {
          checks,
          meta: pack.meta,
          keys: Object.keys(pack.canvases),
          sizes: Object.fromEntries(Object.entries(pack.canvases).map(([k, c]) => [k, [c.width, c.height]])),
          sheetSize: [pack.canvases.sheet.width, pack.canvases.sheet.height],
        };
      })()`,
    });

    if (evalResult.exceptionDetails) {
      throw new Error(`页面内绘制失败: ${evalResult.exceptionDetails.text} ${evalResult.exceptionDetails.exception?.description || ''}`);
    }
    const result = evalResult.result?.value;
    if (!result) throw new Error('未收到渲染结果');
    console.log('[bake-loading] 像素自检:', result.checks.every((c) => c.pass) ? '通过' : '失败');
    for (const check of result.checks) {
      if (!check.pass) console.log('  未通过:', JSON.stringify(check));
    }
    if (!result.checks.every((c) => c.pass)) throw new Error('贴图像素自检未通过');

    // 4. 逐个导出 dataURL（避免单条 CDP 消息过大）
    const files = [];
    for (const [key, baseName] of Object.entries(ASSET_FILES)) {
      const png = await cdp.send('Runtime.evaluate', {
        expression: `window.__loadingArtPack.canvases[${JSON.stringify(key)}].toDataURL('image/png')`,
        returnByValue: true,
      });
      const webp = await cdp.send('Runtime.evaluate', {
        expression: `window.__loadingArtPack.canvases[${JSON.stringify(key)}].toDataURL('image/webp', 0.92)`,
        returnByValue: true,
      });
      saveDataUrl(path.join(OUT_DIR, `${baseName}.png`), png.result.value);
      saveDataUrl(path.join(OUT_DIR, `${baseName}.webp`), webp.result.value);
      files.push(`${baseName}.png`, `${baseName}.webp`);
    }

    for (let i = 0; i < result.meta.explosion.frames; i += 1) {
      const key = `explosion${i}`;
      const png = await cdp.send('Runtime.evaluate', {
        expression: `window.__loadingArtPack.canvases[${JSON.stringify(key)}].toDataURL('image/png')`,
        returnByValue: true,
      });
      const webp = await cdp.send('Runtime.evaluate', {
        expression: `window.__loadingArtPack.canvases[${JSON.stringify(key)}].toDataURL('image/webp', 0.92)`,
        returnByValue: true,
      });
      saveDataUrl(path.join(OUT_DIR, `explosion-${i}.png`), png.result.value);
      saveDataUrl(path.join(OUT_DIR, `explosion-${i}.webp`), webp.result.value);
      files.push(`explosion-${i}.png`, `explosion-${i}.webp`);
    }

    // 5. 写 atlas JSON
    const atlas = {
      version: 1,
      generatedAt: new Date().toISOString(),
      generator: 'scripts/bake-loading-art.mjs',
      ...result.meta,
      files,
      sizes: result.sizes,
      sheet: result.sheetSize,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'loading-atlas.json'), `${JSON.stringify(atlas, null, 2)}\n`, 'utf8');

    console.log(`[bake-loading] 完成：${files.length} 个贴图文件 → ${path.relative(ROOT, OUT_DIR)}`);
    console.log(`[bake-loading] 炮口锚点：玩家 ${result.meta.tanks.player.muzzle.x} / 敌方 ${result.meta.tanks.enemy.muzzle.x}`);
  } finally {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    browser.kill('SIGKILL');
    await vite.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('[bake-loading] 失败:', error);
  process.exitCode = 1;
});