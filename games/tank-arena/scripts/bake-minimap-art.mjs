/**
 * 小地图美术贴图烘焙脚本
 *
 * 用法：npm run bake:minimap-art （或 node scripts/bake-minimap-art.mjs）
 *
 * 产物目录：public/assets/minimap/
 * - minimap-player.png / minimap-enemy.png（256×256 RGBA：我方箭头 / 敌方裂菱）
 * - minimap-base-player.png / minimap-base-enemy.png（256×256 RGBA：双方基地信标）
 * - minimap-ping-player.png / minimap-ping-enemy.png（256×256 RGBA：回波扩散环）
 * - minimap-reticle.png（256×256 RGBA：雷达原点准星）
 * - minimap-frame-corner.png（256×256 RGBA：边框角标，锚点左上）
 * - minimap-grid.png（256×256 RGBA：128×128 网格平铺块 @2×）
 * - minimap-sweep.png（512×512 RGBA：旋转扫描扇面）
 * - minimap-atlas.png（768×768，3 列 × 3 行图集）
 * - minimap-atlas.json（帧矩形、锚点、旋转约定、扫描 / 网格规格、调色板与自检摘要）
 * - minimap-sheet.png（贴图总览 + 真实渲染器雷达模拟展示总图）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'minimap');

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

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const vite = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0 },
  });
  await vite.listen();
  const address = vite.httpServer.address();
  const vitePort = typeof address === 'object' && address ? address.port : 5173;
  const baseUrl = `http://127.0.0.1:${vitePort}`;
  console.log(`[bake-minimap-art] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minimap-art-bake-'));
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
    for (let i = 0; i < 50; i++) {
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/minimap-art-preview.html` });

    for (let i = 0; i < 120; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `document.querySelectorAll('.ma-card').length`,
        returnByValue: true,
      });
      if (check.result?.value === 10) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const mod = await import('/src/minimapArt/index.ts');
        const {
          MINIMAP_ART_PALETTE, MINIMAP_ART_GEOMETRY, MINIMAP_ART_META, MINIMAP_ATLAS,
          MINIMAP_SPRITE_FRAMES, MINIMAP_SWEEP_ART, MINIMAP_RUNTIME_ICON_SIZES,
          MINIMAP_ART_MASTER, MINIMAP_ART_TEXTURE_SIZE, MINIMAP_ART_TEXTURE_SCALE,
          renderMinimapSpriteCanvas, renderMinimapSweepCanvas, rgbaColor,
        } = mod;
        const { MinimapRadar } = await import('/src/game/minimap.ts');
        const { buildMapByBiome } = await import('/src/maps/index.ts');
        const { resolveBasePlacements, withBaseWalls } = await import('/src/base/index.ts');

        const toDataUrl = (c) => c.toDataURL('image/png');
        const S = MINIMAP_ART_TEXTURE_SIZE;

        /* ── 1. 渲染精灵并做像素自检 ── */
        const sprites = {};
        const images = {};
        const checks = [];
        for (const frame of MINIMAP_SPRITE_FRAMES) {
          const canvas = renderMinimapSpriteCanvas(frame.key, frame.textureSize);
          sprites[frame.key] = toDataUrl(canvas);
          const data = canvas.getContext('2d').getImageData(0, 0, S, S).data;
          images[frame.key] = data;
          const cornerAlpha = [
            data[3],
            data[(S - 1) * 4 + 3],
            data[(S - 1) * S * 4 + 3],
            data[((S - 1) * S + S - 1) * 4 + 3],
          ];
          let minX = S, minY = S, maxX = -1, maxY = -1, opaque = 0;
          for (let y = 0; y < S; y++) {
            for (let x = 0; x < S; x++) {
              const idx = (y * S + x) * 4;
              if (data[idx + 3] > 8) {
                opaque++;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
              }
            }
          }
          checks.push({ key: frame.key, cornerAlpha, bounds: { minX, minY, maxX, maxY }, opaque });
        }

        function diffPixels(a, b) {
          let count = 0;
          for (let i = 0; i < a.length; i += 4) {
            if (
              Math.abs(a[i] - b[i]) > 10 ||
              Math.abs(a[i + 1] - b[i + 1]) > 10 ||
              Math.abs(a[i + 2] - b[i + 2]) > 10 ||
              Math.abs(a[i + 3] - b[i + 3]) > 10
            ) {
              count++;
            }
          }
          return count;
        }

        /* ── 2. 扫描扇面 ── */
        const sweepCanvas = renderMinimapSweepCanvas(MINIMAP_SWEEP_ART.size);
        const sweepData = sweepCanvas.getContext('2d').getImageData(0, 0, MINIMAP_SWEEP_ART.size, MINIMAP_SWEEP_ART.size).data;
        let sweepUpper = 0, sweepLower = 0, sweepOpaque = 0;
        const SS = MINIMAP_SWEEP_ART.size;
        for (let y = 0; y < SS; y++) {
          for (let x = 0; x < SS; x++) {
            const a = sweepData[(y * SS + x) * 4 + 3];
            if (a > 8) {
              sweepOpaque++;
              if (y < SS / 2) sweepUpper++;
              else if (y > SS / 2) sweepLower++;
            }
          }
        }
        const sweepCornerAlpha = [
          sweepData[3],
          sweepData[(SS - 1) * 4 + 3],
          sweepData[(SS - 1) * SS * 4 + 3],
          sweepData[((SS - 1) * SS + SS - 1) * 4 + 3],
        ];
        const sweepCenterAlpha = sweepData[((SS / 2) * SS + SS / 2) * 4 + 3];

        /* ── 3. 图集 3 × 3 ── */
        const atlas = document.createElement('canvas');
        atlas.width = MINIMAP_ATLAS.width;
        atlas.height = MINIMAP_ATLAS.height;
        const actx = atlas.getContext('2d');
        for (const frame of MINIMAP_SPRITE_FRAMES) {
          actx.drawImage(renderMinimapSpriteCanvas(frame.key, frame.textureSize), frame.atlas.x, frame.atlas.y);
        }

        /* ── 4. 真实渲染器雷达模拟（用于展示总图） ── */
        const mockCanvas = document.createElement('canvas');
        const radar = new MinimapRadar(mockCanvas, { maxWidth: 520, maxHeight: 360, iconScale: 1.5 });
        const rawMap = buildMapByBiome('desert');
        const placements = resolveBasePlacements(rawMap);
        const map = withBaseWalls(rawMap, placements);
        const viewW = 42, viewH = 25;
        const camera = {
          x: Math.min(Math.max(placements.player.center.x - viewW * 0.42, 0), Math.max(0, map.width - viewW)),
          y: Math.min(Math.max(placements.player.center.y - viewH * 0.52, 0), Math.max(0, map.height - viewH)),
          width: viewW,
          height: viewH,
        };
        radar.setMap(map);
        radar.setViewport(viewW, viewH);
        const player = placements.player.spawn;
        const enemy = { x: camera.x + viewW * 0.7, y: camera.y + viewH * 0.34, hullAngle: 2.6, alive: true };
        const frame = {
          player: { x: player.x, y: player.y, hullAngle: 0.18, turretAngle: 0.3, alive: true },
          enemy,
          playerBase: { x: placements.player.center.x, y: placements.player.center.y, hpRatio: 0.82, alive: true },
          enemyBase: { x: placements.enemy.center.x, y: placements.enemy.center.y, hpRatio: 1, alive: true },
          camera,
        };
        // 推进扫描直到扫描线刚扫过敌方目标，再走 0.12s 让回波扩散环展开
        const bearing = ((Math.atan2(enemy.y - player.y, enemy.x - player.x) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        let passed = false;
        for (let i = 0; i < 800 && !passed; i++) {
          const before = radar.sweepAngle;
          radar.update(0.02, frame);
          const after = radar.sweepAngle;
          const delta = ((bearing - before) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          const swept = ((after - before) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          if (swept > 0 && delta <= swept) passed = true;
        }
        for (let i = 0; i < 6; i++) radar.update(0.02, frame);

        /* ── 5. 展示总图 minimap-sheet.png ── */
        const sheet = document.createElement('canvas');
        sheet.width = 1600;
        sheet.height = 1040;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        const font = (weight, size, mono) =>
          (mono ? '' : weight + ' ') + size + 'px ' + (mono ? 'Consolas, "Cascadia Code", monospace' : '"Microsoft YaHei", "PingFang SC", sans-serif');
        const accent = MINIMAP_ART_PALETTE;

        // 页眉
        sctx.fillStyle = accent.sweep;
        sctx.fillRect(40, 32, 6, 32);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = font('bold', 26, false);
        sctx.fillText('小地图美术贴图 · TACTICAL RADAR', 60, 57);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = font('', 13.5, false);
        sctx.fillText('母版 128×128 · 烘焙 256×256 @2× RGBA · 图集 768×768（3×3）· 扫描扇面 512×512 · 网格块 128×128 无缝平铺 · 我方 #38BDF8 / 敌方 #FB7185', 60, 84);
        sctx.textAlign = 'right';
        sctx.fillStyle = accent.sweep;
        sctx.font = font('bold', 13.5, true);
        sctx.fillText('MINIMAP ATLAS 768×768 · RGBA', sheet.width - 40, 57);
        sctx.fillStyle = '#64748B';
        sctx.fillText('RUNTIME: src/minimapArt → src/game/minimap.ts', sheet.width - 40, 84);
        sctx.textAlign = 'left';

        function panel(x, y, w, h, title, sub) {
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.roundRect(x, y, w, h, 12);
          sctx.fill();
          sctx.stroke();
          if (title) {
            sctx.fillStyle = '#EDF3FB';
            sctx.font = font('bold', 16, false);
            sctx.fillText(title, x + 16, y + 28);
          }
          if (sub) {
            sctx.fillStyle = '#64748B';
            sctx.font = font('', 11, true);
            sctx.fillText(sub, x + 16, y + 46);
          }
        }

        function drawStage(x, y, w, h) {
          sctx.fillStyle = '#050B15';
          sctx.beginPath();
          sctx.roundRect(x, y, w, h, 8);
          sctx.fill();
          sctx.strokeStyle = 'rgba(56, 189, 248, 0.2)';
          sctx.lineWidth = 1;
          sctx.stroke();
        }

        // 第一排：左 = 真实渲染器雷达模拟；右 = 扫描扇面 / 网格平铺 / 规格
        const row1Y = 112;
        const row1H = 384;
        panel(40, row1Y, 700, row1H, '① 实战雷达模拟', '真实 MinimapRadar 渲染：当前视野 + 世界网格 + 旋转扫描扇面 + 回波扩散环');
        drawStage(56, row1Y + 58, 668, 286);
        const mockW = mockCanvas.width, mockH = mockCanvas.height;
        const fit = Math.min(668 / mockW, 286 / mockH);
        const mw = mockW * fit, mh = mockH * fit;
        sctx.drawImage(mockCanvas, 56 + (668 - mw) / 2, row1Y + 58 + (286 - mh) / 2, mw, mh);
        sctx.fillStyle = '#64748B';
        sctx.font = font('', 11, true);
        sctx.fillText('VIEW ' + viewW + '×' + viewH + ' CELLS · 仅显示视野内目标 · 不绘制炮弹轨迹', 60, row1Y + row1H - 14);

        panel(756, row1Y, 380, row1H, '② 扫描扇面', MINIMAP_SWEEP_ART.file + ' · 512×512 · 有效半径 252 px');
        drawStage(772, row1Y + 58, 348, 246);
        sctx.drawImage(sweepCanvas, 772 + (348 - 228) / 2, row1Y + 58 + (246 - 228) / 2, 228, 228);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = font('', 11.5, false);
        sctx.fillText('余晖张角 ' + MINIMAP_SWEEP_ART.trailSpan + ' rad · ' + MINIMAP_SWEEP_ART.slices + ' 切片 · +X 为扫描线', 772, row1Y + 326);
        sctx.fillStyle = '#64748B';
        sctx.font = font('', 11, true);
        sctx.fillText('+X = BEAM · TRAIL = -0.95..0 RAD', 772, row1Y + 344);

        panel(1152, row1Y, 408, row1H, '③ 网格平铺块', MINIMAP_ART_GEOMETRY.gridTile + '×' + MINIMAP_ART_GEOMETRY.gridTile + ' 无缝平铺 · 烘焙 @2×');
        drawStage(1168, row1Y + 58, 376, 246);
        const gridTile = renderMinimapSpriteCanvas('grid', MINIMAP_ART_GEOMETRY.gridTile);
        const tilePx = 108;
        for (let ty = 0; ty < 2; ty++) {
          for (let tx = 0; tx < 2; tx++) {
            sctx.drawImage(gridTile, 1168 + 376 / 2 - tilePx + tx * tilePx, row1Y + 58 + 246 / 2 - tilePx + ty * tilePx, tilePx, tilePx);
          }
        }
        sctx.fillStyle = '#8EA0BA';
        sctx.font = font('', 11.5, false);
        sctx.fillText('2×2 平铺验证：左 / 上边线 + 交点节点 + 边中点刻度', 1168, row1Y + 326);
        sctx.fillStyle = '#64748B';
        sctx.font = font('', 11, true);
        sctx.fillText('TILE ' + MINIMAP_ART_GEOMETRY.gridTile + ' · LINE ' + MINIMAP_ART_GEOMETRY.gridLineWidth + ' · NODE ' + MINIMAP_ART_GEOMETRY.gridNodeSize, 1168, row1Y + 344);

        // 第二排：9 张精灵
        const row2Y = 514;
        const row2H = 268;
        const gap = 10;
        const cardW = (1600 - 80 - gap * 8) / 9;
        MINIMAP_SPRITE_FRAMES.forEach((frame, i) => {
          const x = 40 + i * (cardW + gap);
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.2;
          sctx.beginPath();
          sctx.roundRect(x, row2Y, cardW, row2H, 10);
          sctx.fill();
          sctx.stroke();

          sctx.fillStyle = accent.sweep;
          sctx.font = font('bold', 10, true);
          sctx.fillText(frame.key.toUpperCase(), x + 10, row2Y + 20);
          sctx.fillStyle = '#EDF3FB';
          sctx.font = font('bold', 12.5, false);
          sctx.fillText(frame.label, x + 10, row2Y + 38);

          drawStage(x + 10, row2Y + 50, cardW - 20, 140);
          const sprite = renderMinimapSpriteCanvas(frame.key, frame.textureSize);
          if (frame.key === 'grid') {
            const t = 62;
            for (let gy = 0; gy < 2; gy++) {
              for (let gx = 0; gx < 2; gx++) {
                sctx.drawImage(gridTile, x + 10 + (cardW - 20) / 2 - t + gx * t, row2Y + 50 + 70 - t + gy * t, t, t);
              }
            }
          } else {
            sctx.drawImage(sprite, x + 10 + (cardW - 20) / 2 - 58, row2Y + 50 + 12, 116, 116);
          }

          sctx.fillStyle = '#8EA0BA';
          sctx.font = font('', 10, true);
          sctx.fillText(frame.file, x + 10, row2Y + 212);
          sctx.fillStyle = '#64748B';
          sctx.fillText('256×256 · ATLAS [' + frame.atlas.col + ',' + frame.atlas.row + ']', x + 10, row2Y + 228);
          sctx.fillText('ANCHOR (' + frame.anchor.x + ',' + frame.anchor.y + ')', x + 10, row2Y + 244);
        });

        // 第三排：调色板 + 规格
        const row3Y = 800;
        const row3H = 196;
        panel(40, row3Y, 900, row3H, '④ 调色板', 'MINIMAP_ART_PALETTE');
        const swatchKeys = [
          'void', 'panel', 'structure', 'seam', 'gridLine', 'gridMajor', 'sweep', 'sweepLight', 'player', 'playerLight',
          'playerDeep', 'enemy', 'enemyLight', 'enemyDeep', 'wallNeutral', 'wallPlayer', 'wallEnemy', 'terrain',
          'river', 'lava', 'hazard', 'aim',
        ];
        swatchKeys.forEach((key, i) => {
          const col = i % 6;
          const row = Math.floor(i / 6);
          const sx = 56 + col * 146;
          const sy = row3Y + 62 + row * 34;
          sctx.fillStyle = accent[key];
          sctx.beginPath();
          sctx.roundRect(sx, sy, 18, 18, 4);
          sctx.fill();
          sctx.strokeStyle = 'rgba(255,255,255,0.18)';
          sctx.lineWidth = 1;
          sctx.stroke();
          sctx.fillStyle = '#8EA0BA';
          sctx.font = font('', 10.5, true);
          sctx.fillText(key, sx + 24, sy + 9);
          sctx.fillStyle = '#64748B';
          sctx.fillText(accent[key], sx + 24, sy + 22);
        });

        panel(960, row3Y, 600, row3H, '⑤ 规格与运行时尺寸', 'MINIMAP_ART_META');
        const specLines = [
          '母版 ' + MINIMAP_ART_MASTER + '×' + MINIMAP_ART_MASTER + ' · 烘焙 ' + S + '×' + S + ' @' + MINIMAP_ART_TEXTURE_SCALE + '× · 图集 ' + MINIMAP_ATLAS.width + '×' + MINIMAP_ATLAS.height + '（' + MINIMAP_ATLAS.cols + '×' + MINIMAP_ATLAS.rows + '）',
          '扫描扇面 ' + MINIMAP_SWEEP_ART.size + '×' + MINIMAP_SWEEP_ART.size + ' · 有效半径 ' + MINIMAP_SWEEP_ART.effectiveRadius + ' px · 余晖 ' + MINIMAP_SWEEP_ART.trailSpan + ' rad',
          '网格块 ' + MINIMAP_ART_GEOMETRY.gridTile + '×' + MINIMAP_ART_GEOMETRY.gridTile + ' 无缝平铺 · 运行时按世界网格步长平铺',
          '运行时图标：我方 ' + MINIMAP_RUNTIME_ICON_SIZES.player + ' px · 敌方 ' + MINIMAP_RUNTIME_ICON_SIZES.enemy + ' px · 基地 ' + MINIMAP_RUNTIME_ICON_SIZES.base + ' px · 准星 ' + MINIMAP_RUNTIME_ICON_SIZES.reticle + ' px',
          '回波扩散环：' + MINIMAP_RUNTIME_ICON_SIZES.pingStartRadius + ' → ' + MINIMAP_RUNTIME_ICON_SIZES.pingEndRadius + ' px · 母版环半径 ' + MINIMAP_ART_GEOMETRY.pingRadius + ' px',
          '烘焙命令：npm run bake:minimap-art → public/assets/minimap/',
        ];
        specLines.forEach((line, i) => {
          sctx.fillStyle = i === specLines.length - 1 ? accent.sweep : '#8EA0BA';
          sctx.font = font('', 11.5, true);
          sctx.fillText(line, 976, row3Y + 74 + i * 20);
        });

        return {
          sprites,
          sweep: toDataUrl(sweepCanvas),
          atlas: toDataUrl(atlas),
          sheet: toDataUrl(sheet),
          checks: {
            sprites: checks,
            sweep: { cornerAlpha: sweepCornerAlpha, centerAlpha: sweepCenterAlpha, opaque: sweepOpaque, upper: sweepUpper, lower: sweepLower },
            diff: {
              playerVsEnemy: diffPixels(images['player'], images['enemy']),
              basePlayerVsBaseEnemy: diffPixels(images['base-player'], images['base-enemy']),
              pingPlayerVsPingEnemy: diffPixels(images['ping-player'], images['ping-enemy']),
            },
          },
          meta: {
            masterSize: MINIMAP_ART_MASTER,
            textureSize: S,
            scale: MINIMAP_ART_TEXTURE_SCALE,
            atlas: MINIMAP_ATLAS,
            sweep: MINIMAP_SWEEP_ART,
            geometry: MINIMAP_ART_GEOMETRY,
            runtimeIconSizes: MINIMAP_RUNTIME_ICON_SIZES,
            palette: MINIMAP_ART_PALETTE,
            artMeta: MINIMAP_ART_META,
          },
          frames: MINIMAP_SPRITE_FRAMES,
          mock: { width: mockCanvas.width, height: mockCanvas.height },
        };
      })()`,
    });

    if (evalResult.exceptionDetails) {
      throw new Error('页面渲染异常: ' + JSON.stringify(evalResult.exceptionDetails));
    }
    const data = evalResult.result.value;

    const savePng = (name, dataUrl) => {
      const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
      const buf = Buffer.from(b64, 'base64');
      fs.writeFileSync(path.join(OUT_DIR, name), buf);
      console.log(`[bake-minimap-art] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const frame of data.frames) {
      savePng(frame.file, data.sprites[frame.key]);
    }
    savePng('minimap-sweep.png', data.sweep);
    savePng('minimap-atlas.png', data.atlas);
    savePng('minimap-sheet.png', data.sheet);

    const atlasJson = {
      meta: {
        image: 'minimap-atlas.png',
        format: 'RGBA',
        size: { w: data.meta.atlas.width, h: data.meta.atlas.height },
        cols: data.meta.atlas.cols,
        rows: data.meta.atlas.rows,
        frameSize: data.meta.atlas.frameSize,
        masterSize: data.meta.masterSize,
        textureSize: data.meta.textureSize,
        scale: data.meta.scale,
        anchor: { x: data.meta.textureSize / 2, y: data.meta.textureSize / 2 },
        anchorMaster: { x: data.meta.masterSize / 2, y: data.meta.masterSize / 2 },
        anchorNote: '车体 / 基地 / 回波环 / 准星锚点居中 (128,128)；frame-corner 与 grid 锚点为左上 (0,0)。',
        sweep: data.meta.sweep,
        grid: {
          file: 'minimap-grid.png',
          tileSize: data.meta.geometry.gridTile,
          textureSize: data.meta.textureSize,
          lineWidth: data.meta.geometry.gridLineWidth,
          nodeSize: data.meta.geometry.gridNodeSize,
          seamless: true,
          note: '左 / 上边线 + 交点节点 + 边中点刻度；运行时按世界网格步长平铺，四边无缝。',
        },
        runtimeIconSizes: data.meta.runtimeIconSizes,
        palette: data.meta.palette,
        usage:
          '运行时由 src/minimapArt 程序化生成同一套贴图（createMinimapArtTextures）供 src/game/minimap.ts 直接 drawImage；public/assets/minimap/ 为烘焙产物（预览 / 美术归档 / 自动化校验）。',
        compose:
          '深海军蓝底 + 雷达风格地形 / 墙体（深缝包边 + 主色 + 亮芯，致命地形斜纹警示）+ 世界对齐网格贴图 + 旋转扫描扇面 + 准星 + 基地 / 敌方 / 我方贴图 + 回波扩散环 + 边框角标；不绘制炮弹轨迹。',
        radarMock: data.mock,
      },
      frames: Object.fromEntries(
        data.frames.map((f) => [
          f.key,
          {
            file: f.file,
            label: f.label,
            note: f.note,
            textureSize: f.textureSize,
            anchor: f.anchor,
            rotation: f.rotation,
            atlasFrame: { x: f.atlas.x, y: f.atlas.y, w: f.atlas.w, h: f.atlas.h },
          },
        ]),
      ),
    };
    fs.writeFileSync(path.join(OUT_DIR, 'minimap-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-minimap-art] minimap-atlas.json');

    let failed = false;
    const S = data.meta.textureSize;
    for (const c of data.checks.sprites) {
      const isCorner = c.key === 'frame-corner';
      const isGrid = c.key === 'grid';
      // 居中精灵要求四角透明；网格块要求左上节点不透明、右下角透明（无缝平铺）；角标允许左上角实心
      const cornersOk = isGrid
        ? c.cornerAlpha[0] > 0 && c.cornerAlpha[3] === 0
        : isCorner
          ? true
          : c.cornerAlpha.every((a) => a === 0);
      const inside = isCorner
        ? c.bounds.minX >= 0 && c.bounds.minY >= 0 && c.bounds.maxX <= S - 5 && c.bounds.maxY <= S - 5
        : isGrid
          ? c.bounds.minX === 0 && c.bounds.minY === 0 && c.bounds.maxX === S - 1 && c.bounds.maxY === S - 1
          : c.bounds.minX >= 4 && c.bounds.minY >= 4 && c.bounds.maxX <= S - 5 && c.bounds.maxY <= S - 5;
      const opaqueOk = c.opaque > (isGrid ? 6000 : isCorner ? 3000 : c.key === 'reticle' ? 2500 : 5000);
      const ok = cornersOk && inside && opaqueOk;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.key}: corners=${cornersOk} insideBounds=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }

    const sw = data.checks.sweep;
    const sweepCornersOk = sw.cornerAlpha.every((a) => a === 0);
    const sweepCenterOk = sw.centerAlpha > 0;
    const sweepAsymOk = sw.upper > sw.lower * 2 && sw.lower >= 0;
    const sweepOpaqueOk = sw.opaque > 18000;
    const sweepOk = sweepCornersOk && sweepCenterOk && sweepAsymOk && sweepOpaqueOk;
    if (!sweepOk) failed = true;
    console.log(
      `[check] sweep: cornersTransparent=${sweepCornersOk} centerVisible=${sweepCenterOk} trailUpperHalf=${sw.upper} lowerHalf=${sw.lower} opaquePx=${sw.opaque} => ${sweepOk ? 'PASS' : 'FAIL'}`,
    );

    const diffChecks = [
      ['playerVsEnemy', 3000],
      ['basePlayerVsBaseEnemy', 1500],
      ['pingPlayerVsPingEnemy', 1000],
    ];
    for (const [key, min] of diffChecks) {
      const value = data.checks.diff[key];
      const ok = value >= min;
      if (!ok) failed = true;
      console.log(`[check] ${key}: diffPx=${value} (min ${min}) => ${ok ? 'PASS' : 'FAIL'}`);
    }

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-minimap-art] 全部导出与自检通过 →', OUT_DIR);
  } finally {
    if (cdp) cdp.close();
    browser.kill('SIGKILL');
    await vite.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // 临时目录延迟清理不影响结果
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
