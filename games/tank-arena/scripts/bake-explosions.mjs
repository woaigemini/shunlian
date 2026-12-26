/**
 * 坦克核心殉爆美术贴图烘焙脚本
 *
 * 用法：npm run bake:explosions （或 node scripts/bake-explosions.mjs）
 *
 * 产物目录：public/assets/explosions/
 * - explosion-player-f0.png … explosion-player-f7.png（256×256 RGBA：我方殉爆 8 帧序列）
 * - explosion-enemy-f0.png … explosion-enemy-f7.png（256×256 RGBA：敌方殉爆 8 帧序列）
 * - explosion-scorch.png（256×256 RGBA：地面焦痕贴花）
 * - explosions-atlas.png（1024×1280，4 列 × 5 行图集：行 0–1 我方 / 行 2–3 敌方 / 行 4 焦痕）
 * - explosions-atlas.json（帧矩形、锚点、时间轴、阵营识别色、最大半径与缩放口径、公式参数）
 * - explosions-sheet.png（1600×1000 总图：我方 / 敌方 8 帧序列 + 焦痕贴花 + 尺寸标定）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'explosions');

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
  console.log(`[bake-explosions] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'explosion-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/explosion-preview.html` });

    for (let i = 0; i < 100; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `Boolean(window.__explosionPreviewReady)`,
        returnByValue: true,
      });
      if (check.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const art = await import('/src/explosionArt/index.ts');
        const core = await import('/src/chassis/coreExplosion.ts');
        const chassisTex = await import('/src/chassis/chassisTexture.ts');
        const chassisModel = await import('/src/chassis/chassisModel.ts');
        const weaponTex = await import('/src/weapons/weaponTexture.ts');
        const {
          EXPLOSION_ART_FRAMES, EXPLOSION_ART_FACTIONS, EXPLOSION_ART_SCORCH,
          EXPLOSION_ART_MASTER_SIZE, EXPLOSION_ART_ANCHOR, EXPLOSION_ART_TEXTURE_SIZE,
          EXPLOSION_ART_TEXTURE_SCALE, EXPLOSION_ART_MAX_RADIUS, EXPLOSION_ART_PX_PER_CELL,
          EXPLOSION_ART_REFERENCE_RADIUS_CELLS, EXPLOSION_ART_DURATION, EXPLOSION_ART_FRAME_COUNT,
          explosionFrameTimeRange, explosionArtScaleForRadius, renderExplosionCanvas,
          paintExplosion, paintExplosionScorch, paintExplosionFrame,
        } = art;
        const { coreEnergy, coreBlastRadius, CORE_BLAST_PARAMS } = core;
        const { paintChassis } = chassisTex;
        const { CHASSIS_MODELS } = chassisModel;
        const { paintWeapon } = weaponTex;

        const S = EXPLOSION_ART_TEXTURE_SIZE; // 256
        const scale = EXPLOSION_ART_TEXTURE_SCALE; // 2
        const sides = ['player', 'enemy'];
        const toDataUrl = (c) => c.toDataURL('image/png');

        const sprites = {};
        const images = {};
        const checks = [];
        const frames = {};

        function scan(data) {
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
          return { cornerAlpha, bounds: { minX, minY, maxX, maxY }, opaque };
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

        // 4 列 × 5 行图集：行 0–1 我方 8 帧 / 行 2–3 敌方 8 帧 / 行 4 第 1 格焦痕
        const cols = 4;
        const rows = 5;
        const atlas = document.createElement('canvas');
        atlas.width = S * cols;
        atlas.height = S * rows;
        const actx = atlas.getContext('2d');

        let slot = 0;
        for (const side of sides) {
          for (let i = 0; i < EXPLOSION_ART_FRAME_COUNT; i += 1) {
            const frame = EXPLOSION_ART_FRAMES[i];
            const canvas = renderExplosionCanvas({ frame: i, side, pixelSize: S });
            const key = side + '-f' + i;
            sprites[key] = toDataUrl(canvas);
            const data = canvas.getContext('2d').getImageData(0, 0, S, S).data;
            images[key] = data;
            const stat = scan(data);
            checks.push({ key, ...stat });

            const fx = (slot % cols) * S;
            const fy = Math.floor(slot / cols) * S;
            actx.drawImage(canvas, fx, fy);
            const range = explosionFrameTimeRange(frame);
            frames[key] = {
              file: 'explosion-' + key + '.png',
              side,
              index: i,
              key: frame.key,
              label: frame.label,
              nameEn: frame.nameEn,
              start: frame.start,
              end: frame.end,
              timeStart: range.start,
              timeEnd: range.end,
              frame: { x: fx, y: fy, w: S, h: S },
              anchor: { x: EXPLOSION_ART_ANCHOR[0] * scale, y: EXPLOSION_ART_ANCHOR[1] * scale },
              anchorNorm: { x: 0.5, y: 0.5 },
              rotated: false,
              trimmed: false,
              facing: 'radial (orthogonal top-down; rotation = 0)',
              shockRadiusPct: frame.shockRadius,
              fireballRadiusPct: frame.fireballRadius,
              shockRadiusPx: frame.shockRadius * EXPLOSION_ART_MAX_RADIUS * scale,
              fireballRadiusPx: frame.fireballRadius * EXPLOSION_ART_MAX_RADIUS * scale,
            };
            slot += 1;
          }
        }

        // 焦痕贴花（图集第 5 行第 1 格）
        const scorchCanvas = renderExplosionCanvas({ layer: 'scorch', pixelSize: S });
        sprites.scorch = toDataUrl(scorchCanvas);
        const scorchData = scorchCanvas.getContext('2d').getImageData(0, 0, S, S).data;
        images.scorch = scorchData;
        const scorchStat = scan(scorchData);
        checks.push({ key: 'scorch', ...scorchStat });
        const scorchFx = 0;
        const scorchFy = 4 * S;
        actx.drawImage(scorchCanvas, scorchFx, scorchFy);
        frames.scorch = {
          file: EXPLOSION_ART_SCORCH.file,
          layer: 'scorch',
          label: EXPLOSION_ART_SCORCH.label,
          nameEn: EXPLOSION_ART_SCORCH.nameEn,
          frame: { x: scorchFx, y: scorchFy, w: S, h: S },
          anchor: { x: EXPLOSION_ART_ANCHOR[0] * scale, y: EXPLOSION_ART_ANCHOR[1] * scale },
          anchorNorm: { x: 0.5, y: 0.5 },
          rotated: false,
          trimmed: false,
          radiusMaster: EXPLOSION_ART_SCORCH.radius,
          radiusPx: EXPLOSION_ART_SCORCH.radius * scale,
        };

        // 帧间差异 / 阵营差异统计
        const frameDiffs = {};
        for (let i = 0; i < EXPLOSION_ART_FRAME_COUNT - 1; i += 1) {
          frameDiffs['f' + i + '-f' + (i + 1)] = diffPixels(images['player-f' + i], images['player-f' + (i + 1)]);
        }
        const factionDiffs = {};
        for (let i = 0; i < EXPLOSION_ART_FRAME_COUNT; i += 1) {
          factionDiffs['f' + i] = diffPixels(images['player-f' + i], images['enemy-f' + i]);
        }

        /* ───────────── 展示总图 explosions-sheet.png（1600×1000） ───────────── */
        const sheet = document.createElement('canvas');
        sheet.width = 1600;
        sheet.height = 1000;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        sctx.fillStyle = '#FB923C';
        sctx.fillRect(36, 30, 6, 30);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 25px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('坦克核心殉爆 · TANK CORE EXPLOSION', 56, 53);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '13px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText(
          '正交俯视 · 母版 128×128 · 锚点 (64,64) = 爆心 · 最大半径 60 母版 px = 3 格参考 · 精灵 256×256 @2× RGBA · 8 帧 / ' + EXPLOSION_ART_DURATION.toFixed(2) + ' s',
          56,
          80,
        );
        sctx.textAlign = 'right';
        sctx.fillStyle = '#FDBA74';
        sctx.fillText('EXPLOSION ATLAS ' + atlas.width + '×' + atlas.height + ' · RGBA', sheet.width - 36, 53);
        sctx.textAlign = 'left';

        function drawStageBg(x, y, w, h, step) {
          sctx.fillStyle = '#0B1628';
          sctx.beginPath();
          sctx.roundRect(x, y, w, h, 8);
          sctx.fill();
          sctx.save();
          sctx.beginPath();
          sctx.roundRect(x, y, w, h, 8);
          sctx.clip();
          sctx.strokeStyle = 'rgba(96, 165, 250, 0.08)';
          sctx.lineWidth = 1;
          for (let gx = x; gx <= x + w; gx += step) {
            sctx.beginPath();
            sctx.moveTo(gx, y);
            sctx.lineTo(gx, y + h);
            sctx.stroke();
          }
          for (let gy = y; gy <= y + h; gy += step) {
            sctx.beginPath();
            sctx.moveTo(x, gy);
            sctx.lineTo(x + w, gy);
            sctx.stroke();
          }
          sctx.restore();
        }

        // 两行 8 帧序列：我方 / 敌方
        const cellW = 184;
        const gap = 8;
        const stripX = 36;
        const stripRows = [
          { side: 'player', y: 112, accent: EXPLOSION_ART_FACTIONS.player.accent, title: '我方殉爆 · ALLIED DETONATION · #38BDF8' },
          { side: 'enemy', y: 356, accent: EXPLOSION_ART_FACTIONS.enemy.accent, title: '敌方殉爆 · HOSTILE DETONATION · #FB7185' },
        ];
        for (const row of stripRows) {
          sctx.fillStyle = row.accent;
          sctx.fillRect(36, row.y, 5, 18);
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 15px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(row.title, 50, row.y + 14);
          sctx.fillStyle = '#64748B';
          sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
          sctx.textAlign = 'right';
          sctx.fillText('F0 起爆闪光 → F7 焦痕余温 · 四段式阵营色冲击波环 + 十字刻度 · 火球 / 残片 / 余烬 / 烟尘', sheet.width - 36, row.y + 14);
          sctx.textAlign = 'left';

          const frameY = row.y + 26;
          EXPLOSION_ART_FRAMES.forEach((frame, i) => {
            const x0 = stripX + i * (cellW + gap);
            const canvas = renderExplosionCanvas({ frame: i, side: row.side, pixelSize: S });
            drawStageBg(x0, frameY, cellW, cellW, 23);
            sctx.drawImage(canvas, x0, frameY, cellW, cellW);
            sctx.fillStyle = row.accent;
            sctx.font = 'bold 12px "Microsoft YaHei", "PingFang SC", sans-serif';
            sctx.fillText('F' + i + ' ' + frame.label, x0 + 2, frameY + cellW + 16);
            sctx.fillStyle = '#64748B';
            sctx.font = '10px Consolas, monospace';
            const range = explosionFrameTimeRange(frame);
            sctx.fillText(range.start.toFixed(2) + '–' + range.end.toFixed(2) + ' s · 环 ' + Math.round(frame.shockRadius * 100) + '%', x0 + 2, frameY + cellW + 30);
          });
        }

        // 第三排：焦痕贴花 + 尺寸标定
        const row3Y = 602;
        const cardH = 360;
        // 左卡：焦痕贴花
        const lx = 36;
        const lw = 640;
        sctx.fillStyle = '#0B1424';
        sctx.strokeStyle = '#1B2940';
        sctx.lineWidth = 1.5;
        sctx.beginPath();
        sctx.roundRect(lx, row3Y, lw, cardH, 12);
        sctx.fill();
        sctx.stroke();
        sctx.fillStyle = '#FB923C';
        sctx.beginPath();
        sctx.roundRect(lx, row3Y, lw, 4, [12, 12, 0, 0]);
        sctx.fill();
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 18px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('地面焦痕贴花 · SCORCH DECAL', lx + 20, row3Y + 32);
        drawStageBg(lx + 20, row3Y + 48, 290, 290, 24);
        sctx.drawImage(scorchCanvas, lx + 20, row3Y + 48, 290, 290);
        const scorchLines = [
          '文件：explosion-scorch.png · 256×256 @2×',
          '主斑半径：' + EXPLOSION_ART_SCORCH.radius + ' 母版 px（' + EXPLOSION_ART_SCORCH.radius * scale + ' px @2×）',
          '构成：中心焦坑 + ' + EXPLOSION_ART_SCORCH.sootRays + ' 条烟熏条纹',
          '　　　+ ' + EXPLOSION_ART_SCORCH.cracks + ' 条分叉裂纹 + ' + EXPLOSION_ART_SCORCH.debrisBits + ' 块残片 + ' + EXPLOSION_ART_SCORCH.embers + ' 点余烬',
          '用法：爆炸熄灭后残留地面，',
          '　　　按爆炸半径等比缩放并淡出',
        ];
        sctx.font = '11.5px "Microsoft YaHei", "PingFang SC", sans-serif';
        scorchLines.forEach((line, i) => {
          sctx.fillStyle = i === 0 ? '#FDBA74' : '#A9B8CE';
          sctx.fillText(line, lx + 326, row3Y + 84 + i * 26);
        });
        sctx.fillStyle = '#64748B';
        sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
        sctx.fillText('LAYER scorch · anchor (128,128) · frame @ (0,1024)', lx + 326, row3Y + cardH - 20);

        // 右卡：尺寸与缩放标定
        const rx = 696;
        const rw = 868;
        sctx.fillStyle = '#0B1424';
        sctx.strokeStyle = '#1B2940';
        sctx.lineWidth = 1.5;
        sctx.beginPath();
        sctx.roundRect(rx, row3Y, rw, cardH, 12);
        sctx.fill();
        sctx.stroke();
        sctx.fillStyle = '#38BDF8';
        sctx.beginPath();
        sctx.roundRect(rx, row3Y, rw, 4, [12, 12, 0, 0]);
        sctx.fill();
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 18px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('尺寸与缩放标定 · SCALE SPEC', rx + 20, row3Y + 32);
        drawStageBg(rx + 20, row3Y + 48, 290, 290, 24);
        {
          const cx = rx + 20 + 145;
          const cy = row3Y + 48 + 145;
          const s = 1; // 画布内 1 母版 px = 1 px 级别展示（60 px 半径）
          sctx.save();
          sctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
          sctx.setLineDash([5, 5]);
          sctx.lineWidth = 1.1;
          sctx.strokeRect(cx - 64, cy - 64, 128, 128);
          sctx.setLineDash([]);
          sctx.strokeStyle = 'rgba(251, 146, 60, 0.8)';
          sctx.lineWidth = 1.4;
          sctx.beginPath();
          sctx.arc(cx, cy, 60, 0, Math.PI * 2);
          sctx.stroke();
          sctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
          sctx.beginPath();
          sctx.arc(cx, cy, 20, 0, Math.PI * 2);
          sctx.stroke();
          sctx.restore();
          // 中型坦克对照（2.85 格 = 57 母版 px）
          const tm = CHASSIS_MODELS['medium-tank'];
          const tScale = 20 * (2.85 / tm.size.length);
          paintChassis(sctx, 'medium-tank', { centerX: cx, centerY: cy, scale: tScale, rotation: 0 });
          sctx.fillStyle = '#64748B';
          sctx.font = '10px Consolas, monospace';
          sctx.fillText('MASTER 128×128 · R=60 (3 CELLS)', rx + 28, row3Y + 66);
        }
        const specLines = [
          '母版 128×128 · 锚点 (64, 64) = 爆心 · 最大爆炸半径 60 母版 px',
          '贴图 256×256 @2× · 环满半径 120 px · 1 格 = 20 母版 px',
          '参考爆炸半径 3 格（' + EXPLOSION_ART_REFERENCE_RADIUS_CELLS + ' 格）· 序列 ' + EXPLOSION_ART_FRAME_COUNT + ' 帧 / ' + EXPLOSION_ART_DURATION.toFixed(2) + ' s',
          '运行时 scale = 爆炸半径(格) × 每格像素 ÷ 60',
          '核心殉爆公式：R = ' + CORE_BLAST_PARAMS.radiusBase + ' + ' + CORE_BLAST_PARAMS.radiusPerEnergy + '·E + ' + CORE_BLAST_PARAMS.radiusPerTurretDamage + '·炮伤',
          '样例：x=0.5 → ' + coreEnergy(0.5).toFixed(0) + ' EU → R ' + coreBlastRadius(0.5, 0).toFixed(2) + ' 格（' + (coreBlastRadius(0.5, 0) * 32).toFixed(0) + ' px @32px/格）',
          '样例：x=1.0 → ' + coreEnergy(1).toFixed(0) + ' EU → R ' + coreBlastRadius(1, 0).toFixed(2) + ' 格（' + (coreBlastRadius(1, 0) * 32).toFixed(0) + ' px @32px/格）',
          '阵营识别：我方 ' + EXPLOSION_ART_FACTIONS.player.accent + ' · 敌方 ' + EXPLOSION_ART_FACTIONS.enemy.accent + '（仅落在冲击波环与刻度）',
        ];
        sctx.font = '12.5px "Microsoft YaHei", "PingFang SC", sans-serif';
        specLines.forEach((line, i) => {
          sctx.fillStyle = i === 7 ? '#FDBA74' : '#A9B8CE';
          sctx.fillText(line, rx + 326, row3Y + 82 + i * 27);
        });
        sctx.fillStyle = '#64748B';
        sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
        sctx.fillText('explosionArtScaleForRadius(3, 32) = ' + explosionArtScaleForRadius(3, 32).toFixed(3) + ' · explosionArtScaleForRadius(4, 32) = ' + explosionArtScaleForRadius(4, 32).toFixed(3), rx + 326, row3Y + cardH - 20);

        sctx.fillStyle = '#475569';
        sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
        sctx.fillText('public/assets/explosions/ · explosion-player-f0..f7.png · explosion-enemy-f0..f7.png · explosion-scorch.png · explosions-atlas.png · explosions-atlas.json', 36, 984);

        const samples = [0.25, 0.5, 0.75, 1].map((x) => ({
          coreSpec: x,
          coreEnergy: coreEnergy(x),
          coreOnlyRadius: coreBlastRadius(x, 0),
        }));

        return {
          sprites,
          atlas: toDataUrl(atlas),
          sheet: toDataUrl(sheet),
          frames,
          checks,
          frameDiffs,
          factionDiffs,
          meta: {
            masterSize: EXPLOSION_ART_MASTER_SIZE,
            anchor: { x: EXPLOSION_ART_ANCHOR[0], y: EXPLOSION_ART_ANCHOR[1] },
            frameSize: S,
            scale,
            pixels: S,
            maxRadiusMaster: EXPLOSION_ART_MAX_RADIUS,
            maxRadiusPx: EXPLOSION_ART_MAX_RADIUS * scale,
            pxPerCell: EXPLOSION_ART_PX_PER_CELL,
            pxPerCellAtScale: EXPLOSION_ART_PX_PER_CELL * scale,
            referenceRadiusCells: EXPLOSION_ART_REFERENCE_RADIUS_CELLS,
            duration: EXPLOSION_ART_DURATION,
            frameCount: EXPLOSION_ART_FRAME_COUNT,
          },
          factions: EXPLOSION_ART_FACTIONS,
          frameModels: EXPLOSION_ART_FRAMES,
          scorch: EXPLOSION_ART_SCORCH,
          blast: {
            energyBase: CORE_BLAST_PARAMS.energyBase,
            energyGain: CORE_BLAST_PARAMS.energyGain,
            radiusBase: CORE_BLAST_PARAMS.radiusBase,
            radiusPerEnergy: CORE_BLAST_PARAMS.radiusPerEnergy,
            radiusPerTurretDamage: CORE_BLAST_PARAMS.radiusPerTurretDamage,
            samples,
          },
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
      console.log(`[bake-explosions] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const side of ['player', 'enemy']) {
      for (let i = 0; i < data.meta.frameCount; i += 1) {
        savePng(`explosion-${side}-f${i}.png`, data.sprites[`${side}-f${i}`]);
      }
    }
    savePng('explosion-scorch.png', data.sprites.scorch);
    savePng('explosions-atlas.png', data.atlas);
    savePng('explosions-sheet.png', data.sheet);

    const meta = data.meta;
    const atlasJson = {
      meta: {
        image: 'explosions-atlas.png',
        format: 'RGBA',
        size: { w: meta.frameSize * 4, h: meta.frameSize * 5 },
        masterSize: meta.masterSize,
        frameSize: meta.frameSize,
        scale: meta.scale,
        anchor: { x: meta.anchor.x * meta.scale, y: meta.anchor.y * meta.scale },
        anchorMaster: meta.anchor,
        anchorDescription: '爆心（冲击波环 / 火球 / 焦痕同心）在精灵贴图中的像素位置；母版 128×128 的几何中心',
        maxRadiusMaster: meta.maxRadiusMaster,
        maxRadiusPx: meta.maxRadiusPx,
        pxPerCell: meta.pxPerCell,
        pxPerCellAtScale: meta.pxPerCellAtScale,
        referenceRadiusCells: meta.referenceRadiusCells,
        duration: meta.duration,
        frameCount: meta.frameCount,
        facing: '正交俯视 · 放射对称（rotation = 0 时 0° 十字刻度朝 +X）',
        compose:
          '以锚点对齐爆心；scale = 爆炸半径(格) × 每格像素 ÷ 60（explosionArtScaleForRadius）；progress = age / 0.95 经 explosionFrameAt 选帧；爆炸结束后由焦痕贴花接管。',
      },
      factions: {
        player: {
          name: data.factions.player.name,
          nameEn: data.factions.player.nameEn,
          accent: data.factions.player.accent,
          accentLight: data.factions.player.accentLight,
          accentDeep: data.factions.player.accentDeep,
          designNote: data.factions.player.designNote,
        },
        enemy: {
          name: data.factions.enemy.name,
          nameEn: data.factions.enemy.nameEn,
          accent: data.factions.enemy.accent,
          accentLight: data.factions.enemy.accentLight,
          accentDeep: data.factions.enemy.accentDeep,
          designNote: data.factions.enemy.designNote,
        },
      },
      timeline: {
        duration: meta.duration,
        frameCount: meta.frameCount,
        frames: data.frameModels.map((f) => ({
          index: f.index,
          key: f.key,
          label: f.label,
          nameEn: f.nameEn,
          start: f.start,
          end: f.end,
          shockRadius: f.shockRadius,
          shockAlpha: f.shockAlpha,
          fireballRadius: f.fireballRadius,
          fireballHeat: f.fireballHeat,
          smoke: f.smoke,
          smokeAlpha: f.smokeAlpha,
          embers: f.embers,
          debris: f.debris,
        })),
      },
      scorch: {
        file: data.scorch.file,
        label: data.scorch.label,
        nameEn: data.scorch.nameEn,
        radiusMaster: data.scorch.radius,
        radiusPx: data.scorch.radius * meta.scale,
        sootRays: data.scorch.sootRays,
        cracks: data.scorch.cracks,
        debrisBits: data.scorch.debrisBits,
        embers: data.scorch.embers,
        note: data.scorch.note,
      },
      blast: data.blast,
      frames: data.frames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'explosions-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-explosions] explosions-atlas.json');

    // 像素自检
    let failed = false;
    const anchorPx = meta.anchor.x * meta.scale;
    for (const c of data.checks) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const inside = c.bounds.minX >= 2 && c.bounds.minY >= 2 && c.bounds.maxX <= meta.frameSize - 3 && c.bounds.maxY <= meta.frameSize - 3;
      const minOpaque = c.key === 'scorch' ? 2500 : 500;
      const opaqueOk = c.opaque > minOpaque;
      const ok = cornersOk && inside && opaqueOk;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.key}: cornersTransparent=${cornersOk} insideBounds=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }
    for (const [pair, diff] of Object.entries(data.frameDiffs)) {
      const ok = diff >= 900;
      if (!ok) failed = true;
      console.log(`[check] frameDiff ${pair}: ${diff} px (min 900) => ${ok ? 'PASS' : 'FAIL'}`);
    }
    for (const [key, diff] of Object.entries(data.factionDiffs)) {
      const idx = Number(key.slice(1));
      if (data.frameModels[idx].shockAlpha <= 0.01) continue;
      const ok = diff >= 150;
      if (!ok) failed = true;
      console.log(`[check] factionDiff ${key}: ${diff} px (min 150) => ${ok ? 'PASS' : 'FAIL'}`);
    }

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-explosions] 全部导出与自检通过 →', OUT_DIR);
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
