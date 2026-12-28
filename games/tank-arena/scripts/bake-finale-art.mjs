/**
 * 终局美术贴图烘焙脚本（游戏胜利套件 + 基地摧毁爆炸 + 殉爆焦痕）
 *
 * 用法：npm run bake:finale （或 node scripts/bake-finale-art.mjs）
 *
 * 产物目录：public/assets/finale/
 * - victory-rays.png（1024×1024 RGBA：胜利光辉，锚点 (512,512) = 圆心）
 * - victory-emblem.png（512×512 RGBA：胜利徽记，锚点 (256,256) = 徽章中心）
 * - victory-banner.png（1024×320 RGBA：胜利绶带，锚点 (512,160) = 居中）
 * - victory-atlas.png（2048×1024：光辉 + 徽记 + 绶带三合一图集）
 * - draw-rays.png / draw-emblem.png / draw-banner.png（1024² / 512² / 1024×320 RGBA：平局套件）
 * - draw-atlas.png（2048×1024：平局光辉 + 徽记 + 绶带三合一图集）
 * - base-destroyed-explosion.png（2048×1024：4 列 × 2 行 × 512 帧，8 帧翻转书）
 * - base-destroyed-scorch.png（512×512 RGBA：殉爆焦痕贴花，锚点 (256,256)）
 * - finale-atlas.json（规格 / 帧矩形 / 时间轴 / 色板 / 像素自检）
 * - finale-sheet.png（1800×1200 总图：胜利套件 + 爆炸序列 + 焦痕 + 色板与文件一览）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'finale');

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
  console.log(`[bake-finale] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'finale-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/finale-preview.html` });

    for (let i = 0; i < 120; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `Boolean(window.__finalePreviewReady)`,
        returnByValue: true,
      });
      if (check.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const art = await import('/src/finaleArt/index.ts');
        const {
          FINALE_ART_PALETTE, VICTORY_ART_RAYS, VICTORY_ART_EMBLEM, VICTORY_ART_BANNER,
          DRAW_ART_RAYS, DRAW_ART_EMBLEM, DRAW_ART_BANNER,
          BASE_EXPLOSION_ART, BASE_SCORCH_ART, FINALE_ATLASES, FINALE_ART_FILES, FINALE_ART_PALETTE: PAL,
          renderVictoryRaysCanvas, renderVictoryEmblemCanvas, renderVictoryBannerCanvas,
          renderDrawRaysCanvas, renderDrawEmblemCanvas, renderDrawBannerCanvas,
          renderBaseExplosionFrameCanvas, renderBaseExplosionAtlasCanvas, renderBaseExplosionScorchCanvas,
        } = art;
        const { paintBase } = await import('/src/baseArt/index.ts');

        const toDataUrl = (c) => c.toDataURL('image/png');
        const SANS = '"Microsoft YaHei", "PingFang SC", sans-serif';
        const MONO = 'Consolas, "Cascadia Code", monospace';
        const DISPLAY = '"Bahnschrift", "Segoe UI", "Microsoft YaHei", sans-serif';

        function analyzeCanvas(canvas, margin) {
          const w = canvas.width;
          const h = canvas.height;
          const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
          let minX = w, minY = h, maxX = -1, maxY = -1, opaque = 0, sumAlpha = 0, maxAlpha = 0;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const a = data[(y * w + x) * 4 + 3];
              sumAlpha += a;
              if (a > maxAlpha) maxAlpha = a;
              if (a > 8) {
                opaque++;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
              }
            }
          }
          const cornerAlpha = [
            data[3],
            data[(w - 1) * 4 + 3],
            data[((h - 1) * w) * 4 + 3],
            data[(h * w - 1) * 4 + 3],
          ];
          const centerAlpha = data[((Math.floor(h / 2) * w) + Math.floor(w / 2)) * 4 + 3];
          const inside = minX >= margin && minY >= margin && maxX <= w - 1 - margin && maxY <= h - 1 - margin;
          return {
            width: w, height: h, margin,
            bounds: { minX, minY, maxX, maxY },
            center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
            opaque, cornerAlpha, centerAlpha, maxAlpha,
            meanAlpha: Number((sumAlpha / (w * h)).toFixed(2)),
            inside,
          };
        }

        function diffPixels(a, b) {
          let count = 0;
          for (let i = 0; i < a.length; i += 4) {
            if (
              Math.abs(a[i] - b[i]) > 14 ||
              Math.abs(a[i + 1] - b[i + 1]) > 14 ||
              Math.abs(a[i + 2] - b[i + 2]) > 14 ||
              Math.abs(a[i + 3] - b[i + 3]) > 14
            ) count++;
          }
          return count;
        }

        /* ───────────── 1. 渲染全部单体贴图 ───────────── */
        const raysCanvas = renderVictoryRaysCanvas();
        const emblemCanvas = renderVictoryEmblemCanvas();
        const bannerCanvas = renderVictoryBannerCanvas();
        const drawRaysCanvas = renderDrawRaysCanvas();
        const drawEmblemCanvas = renderDrawEmblemCanvas();
        const drawBannerCanvas = renderDrawBannerCanvas();
        const scorchCanvas = renderBaseExplosionScorchCanvas();
        const frameCanvases = BASE_EXPLOSION_ART.frames.map((f) => renderBaseExplosionFrameCanvas(f.index));
        const frameDatas = frameCanvases.map((c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data);

        const stats = {
          rays: analyzeCanvas(raysCanvas, 8),
          emblem: analyzeCanvas(emblemCanvas, 8),
          banner: analyzeCanvas(bannerCanvas, 8),
          drawRays: analyzeCanvas(drawRaysCanvas, 8),
          drawEmblem: analyzeCanvas(drawEmblemCanvas, 8),
          drawBanner: analyzeCanvas(drawBannerCanvas, 8),
          scorch: analyzeCanvas(scorchCanvas, BASE_SCORCH_ART.safeMargin),
          frames: frameCanvases.map((c) => analyzeCanvas(c, BASE_EXPLOSION_ART.safeMargin)),
          diffs: [],
        };
        for (let i = 0; i < frameDatas.length - 1; i++) {
          stats.diffs.push({ pair: [i, i + 1], pixels: diffPixels(frameDatas[i], frameDatas[i + 1]) });
        }
        const firstLast = diffPixels(frameDatas[0], frameDatas[frameDatas.length - 1]);

        /* ───────────── 2. 图集 ───────────── */
        const victoryAtlas = document.createElement('canvas');
        victoryAtlas.width = FINALE_ATLASES.victory.width;
        victoryAtlas.height = FINALE_ATLASES.victory.height;
        const vaCtx = victoryAtlas.getContext('2d');
        const vf = FINALE_ATLASES.victory.frames;
        vaCtx.drawImage(raysCanvas, vf.rays.x, vf.rays.y);
        vaCtx.drawImage(emblemCanvas, vf.emblem.x, vf.emblem.y);
        vaCtx.drawImage(bannerCanvas, vf.banner.x, vf.banner.y);

        const drawAtlas = document.createElement('canvas');
        drawAtlas.width = FINALE_ATLASES.draw.width;
        drawAtlas.height = FINALE_ATLASES.draw.height;
        const dctx = drawAtlas.getContext('2d');
        const df = FINALE_ATLASES.draw.frames;
        dctx.drawImage(drawRaysCanvas, df.rays.x, df.rays.y);
        dctx.drawImage(drawEmblemCanvas, df.emblem.x, df.emblem.y);
        dctx.drawImage(drawBannerCanvas, df.banner.x, df.banner.y);

        const explosionAtlas = renderBaseExplosionAtlasCanvas();

        /* ───────────── 3. 展示总图 finale-sheet.png（1800 × 1200） ───────────── */
        const sheet = document.createElement('canvas');
        sheet.width = 1800;
        sheet.height = 1200;
        const sc = sheet.getContext('2d');

        function rr(x, y, w, h, r) {
          sc.beginPath();
          sc.roundRect(x, y, w, h, r);
        }
        function txt(text, x, y, color, font, align) {
          sc.fillStyle = color;
          sc.font = font;
          sc.textAlign = align || 'left';
          sc.textBaseline = 'alphabetic';
          sc.fillText(text, x, y);
          sc.textAlign = 'left';
        }
        function panel(x, y, w, h, accent) {
          sc.fillStyle = '#0B1424';
          sc.strokeStyle = '#1B2940';
          sc.lineWidth = 1.5;
          rr(x, y, w, h, 12);
          sc.fill();
          sc.stroke();
          sc.save();
          rr(x, y, w, h, 12);
          sc.clip();
          sc.fillStyle = accent;
          sc.fillRect(x, y, w, 4);
          sc.restore();
        }
        function stageBg(x, y, w, h, step, tint) {
          sc.save();
          rr(x, y, w, h, 8);
          sc.clip();
          sc.fillStyle = '#081322';
          sc.fillRect(x, y, w, h);
          const g = sc.createRadialGradient(x + w / 2, y + h / 2, 20, x + w / 2, y + h / 2, Math.max(w, h) * 0.62);
          g.addColorStop(0, tint);
          g.addColorStop(1, 'rgba(8, 19, 34, 0)');
          sc.fillStyle = g;
          sc.fillRect(x, y, w, h);
          sc.strokeStyle = 'rgba(96, 165, 250, 0.075)';
          sc.lineWidth = 1;
          for (let gx = x; gx <= x + w; gx += step) {
            sc.beginPath(); sc.moveTo(gx + 0.5, y); sc.lineTo(gx + 0.5, y + h); sc.stroke();
          }
          for (let gy = y; gy <= y + h; gy += step) {
            sc.beginPath(); sc.moveTo(x, gy + 0.5); sc.lineTo(x + w, gy + 0.5); sc.stroke();
          }
          sc.restore();
          sc.strokeStyle = '#16243A';
          sc.lineWidth = 1;
          rr(x, y, w, h, 8);
          sc.stroke();
        }

        // 整图底色与网格
        sc.fillStyle = '#070C17';
        sc.fillRect(0, 0, 1800, 1200);
        sc.strokeStyle = 'rgba(148, 163, 184, 0.028)';
        sc.lineWidth = 1;
        for (let gx = 0; gx <= 1800; gx += 48) {
          sc.beginPath(); sc.moveTo(gx + 0.5, 0); sc.lineTo(gx + 0.5, 1200); sc.stroke();
        }
        for (let gy = 0; gy <= 1200; gy += 48) {
          sc.beginPath(); sc.moveTo(0, gy + 0.5); sc.lineTo(1800, gy + 0.5); sc.stroke();
        }

        // 页眉
        sc.fillStyle = PAL.gold;
        sc.fillRect(36, 26, 6, 36);
        txt('终局美术 · 胜利 / 平局与基地殉爆', 56, 50, '#EDF3FB', 'bold 26px ' + SANS);
        txt('精密沙盘 · 胜利套件 + 平局套件（各三层透明底）+ 基地摧毁爆炸 8 帧翻转书（4×2 图集）+ 殉爆焦痕贴花', 56, 79, '#8EA0BA', '13px ' + SANS);
        txt('FINALE ART · RGBA', 1764, 50, PAL.gold, 'bold 13px ' + MONO, 'right');
        txt('PUBLIC/ASSETS/FINALE/', 1764, 72, '#64748B', '11px ' + MONO, 'right');
        sc.strokeStyle = '#1B2940';
        sc.lineWidth = 1.5;
        sc.beginPath(); sc.moveTo(36, 98); sc.lineTo(1764, 98); sc.stroke();

        /* ── 面板 A：游戏胜利 / 平局 ── */
        panel(36, 112, 852, 560, PAL.gold);
        txt('终局套件 · VICTORY / DRAW KIT', 58, 148, '#EDF3FB', 'bold 20px ' + SANS);
        txt('3 LAYERS × 2 · 1024² / 512² / 1024×320', 866, 146, PAL.gold, '11px ' + MONO, 'right');

        const aSx = 52, aSy = 164, aSw = 820, aSh = 492;
        stageBg(aSx, aSy, aSw, aSh, 26, 'rgba(245, 196, 81, 0.09)');
        const aCx = aSx + aSw / 2;
        const rayScale = 0.46;
        sc.drawImage(raysCanvas, aCx - 512 * rayScale, aSy + 252 - 512 * rayScale, 1024 * rayScale, 1024 * rayScale);
        const bannerScale = 0.64;
        sc.drawImage(bannerCanvas, aCx - 512 * bannerScale, aSy + 382 - 160 * bannerScale, 1024 * bannerScale, 320 * bannerScale);
        const emblemScale = 0.64;
        sc.drawImage(emblemCanvas, aCx - 256 * emblemScale, aSy + 186 - 256 * emblemScale, 512 * emblemScale, 512 * emblemScale);
        // 右上角：平局套件缩略（琥珀光辉 + DRAW 徽记）
        const drawMini = 0.3;
        const dmx = aSx + aSw - 102;
        const dmy = aSy + 118;
        sc.drawImage(drawRaysCanvas, dmx - 512 * drawMini, dmy - 512 * drawMini, 1024 * drawMini, 1024 * drawMini);
        sc.drawImage(drawEmblemCanvas, dmx - 256 * 0.38, dmy - 256 * 0.38, 512 * 0.38, 512 * 0.38);
        txt('DRAW', dmx, dmy + 80, PAL.amberLight, 'bold 12px ' + MONO, 'center');
        txt('ANCHOR = CENTER · 透明底 RGBA · 三层独立叠加', aSx + 14, aSy + 22, '#64748B', '10.5px ' + MONO);
        txt('L1 光辉 → L2 绶带 → L3 徽记', aSx + aSw - 14, aSy + 22, PAL.goldLight, '10.5px ' + MONO, 'right');
        txt('L1 · victory-rays.png 1024×1024', aSx + 14, aSy + aSh - 14, '#7F92AD', '10.5px ' + MONO);
        txt('L2 · victory-emblem.png 512×512   L3 · victory-banner.png 1024×320', aSx + aSw - 14, aSy + aSh - 14, '#7F92AD', '10.5px ' + MONO, 'right');

        /* ── 面板 B：基地摧毁爆炸 ── */
        panel(912, 112, 852, 560, PAL.fire);
        txt('基地摧毁爆炸 · BASE DESTRUCTION', 934, 148, '#EDF3FB', 'bold 20px ' + SANS);
        txt('8 FRAMES · 0.13s/帧 · 总时长 1.04s', 1742, 146, PAL.fireHot, '11px ' + MONO, 'right');

        const bSx = 928, bSy = 164, bSw = 820, bSh = 340;
        stageBg(bSx, bSy, bSw, bSh, 26, 'rgba(251, 146, 60, 0.12)');
        const bCx = bSx + bSw / 2;
        const bCy = bSy + bSh / 2;
        paintBase(sc, 'enemy', { centerX: bCx, centerY: bCy, scale: 0.58, rotation: Math.PI, turretAngle: Math.PI + 0.2, showApron: false });
        const expScale = 0.66;
        sc.drawImage(frameCanvases[2], bCx - 256 * expScale, bCy - 256 * expScale, 512 * expScale, 512 * expScale);
        txt('FRAME 03 · 峰值火球 + 八段冲击环（叠加在基地之上）', bSx + 14, bSy + bSh - 14, '#FFD9B0', '10.5px ' + SANS);
        txt('base-destroyed-explosion.png · 2048×1024 · 4×2', bSx + bSw - 14, bSy + bSh - 14, '#7F92AD', '10.5px ' + MONO, 'right');

        // 8 帧关键帧条
        const cellGap = 8;
        const cellW = (820 - cellGap * 7) / 8;
        const stripY = 520;
        BASE_EXPLOSION_ART.frames.forEach((f, i) => {
          const x = 928 + i * (cellW + cellGap);
          sc.fillStyle = '#081322';
          sc.strokeStyle = i === 2 ? 'rgba(245, 196, 81, 0.65)' : '#1A2A44';
          sc.lineWidth = 1.2;
          rr(x, stripY, cellW, 124, 7);
          sc.fill();
          sc.stroke();
          const fs = 92;
          sc.drawImage(frameCanvases[i], x + (cellW - fs) / 2, stripY + 5, fs, fs);
          txt('F0' + (i + 1) + ' ' + f.time.toFixed(2) + 's', x + 6, stripY + 112, i === 2 ? PAL.goldLight : '#94A3B8', '9.5px ' + MONO);
          txt(f.label, x + 6, stripY + 122, '#64748B', '9.5px ' + SANS);
        });

        /* ── 第三排：徽记 / 焦痕 / 色板与产物 ── */
        const cardY = 692, cardH = 472, cardW = 560;

        // 卡 1：胜利徽记
        panel(36, cardY, cardW, cardH, PAL.cyan);
        txt('胜利徽记 · VICTORY EMBLEM', 58, cardY + 34, '#EDF3FB', 'bold 18px ' + SANS);
        txt('512×512 · RGBA', 574, cardY + 33, PAL.cyanLight, '10.5px ' + MONO, 'right');
        stageBg(54, cardY + 50, 524, 296, 24, 'rgba(56, 189, 248, 0.08)');
        const c1x = 54 + 262, c1y = cardY + 50 + 148;
        sc.drawImage(raysCanvas, c1x - 512 * 0.27, c1y - 512 * 0.27, 1024 * 0.27, 1024 * 0.27);
        sc.drawImage(emblemCanvas, c1x - 256 * 0.55, c1y - 256 * 0.55, 512 * 0.55, 512 * 0.55);
        txt('八角金环 R238 · 22 片机械月桂 · 双 V 徽记 + 翠绿 / 钢蓝核心', 58, cardY + 378, '#A9B8CE', '12.5px ' + SANS);
        txt('锚点 (256,256) = 徽章中心 · 四角全透明 · 外沿安全边 ≥ 8px', 58, cardY + 402, '#7F92AD', '11.5px ' + MONO);
        txt('入场：回弹缩放 0.42→1.0，底部压住绶带上沿 50px', 58, cardY + 426, '#7F92AD', '11.5px ' + MONO);
        txt('配色：victory gold/cyan/emerald · draw amber/slate', 58, cardY + 450, PAL.amberLight, '11.5px ' + MONO);

        // 卡 2：殉爆焦痕（叠加基地残骸合成）
        panel(620, cardY, cardW, cardH, PAL.fire);
        txt('殉爆焦痕 · SCORCH DECAL', 642, cardY + 34, '#EDF3FB', 'bold 18px ' + SANS);
        txt('512×512 · RGBA', 1158, cardY + 33, PAL.fireHot, '10.5px ' + MONO, 'right');
        stageBg(638, cardY + 50, 524, 296, 24, 'rgba(251, 146, 60, 0.1)');
        const c2x = 638 + 262, c2y = cardY + 50 + 148;
        const scorchScale = 0.58;
        sc.drawImage(scorchCanvas, c2x - 256 * scorchScale, c2y - 256 * scorchScale, 512 * scorchScale, 512 * scorchScale);
        paintBase(sc, 'enemy', { centerX: c2x, centerY: c2y, scale: 0.5, rotation: Math.PI, turretAngle: Math.PI, damageLevel: 4, showApron: false });
        txt('焦痕垫底 + paintBase(enemy, damageLevel 4) 残骸', 642, cardY + 378, '#A9B8CE', '12.5px ' + SANS);
        txt('11 条放射裂纹（5 条余温）· 14 块切角残片 · 46 粒灰烬', 642, cardY + 402, '#7F92AD', '11.5px ' + MONO);
        txt('锚点 (256,256) = 爆心 · 最大半径 240px · 安全边 12px', 642, cardY + 426, '#7F92AD', '11.5px ' + MONO);
        txt('用法：序列播完后淡入并垫在残骸下方，heat 0–1 控余温', 642, cardY + 450, PAL.fireHot, '11.5px ' + MONO);

        // 卡 3：色板与文件
        panel(1204, cardY, cardW, cardH, PAL.emerald);
        txt('色板与产物 · PALETTE & FILES', 1226, cardY + 34, '#EDF3FB', 'bold 18px ' + SANS);
        txt('FINALE_ART_PALETTE', 1742, cardY + 33, PAL.emeraldLight, '10.5px ' + MONO, 'right');
        const swatches = [
          ['gold', '胜利金'], ['goldLight', '亮金'], ['cyan', '我方天蓝'], ['emerald', '成功翠绿'],
          ['fireWhite', '白热'], ['fireCore', '火芯黄'], ['fire', '爆燃橙'], ['fireDeep', '深焰橙'],
          ['smoke', '烟尘'], ['ceramic', '陶瓷装甲'], ['structure', '结构暗部'], ['enemy', '敌方玫红'],
        ];
        swatches.forEach(([key, name], i) => {
          const col = i % 4;
          const row = Math.floor(i / 4);
          const x = 1224 + col * 126;
          const y = cardY + 54 + row * 44;
          sc.fillStyle = PAL[key];
          rr(x, y, 24, 24, 5);
          sc.fill();
          sc.strokeStyle = 'rgba(255,255,255,0.16)';
          sc.lineWidth = 1;
          sc.stroke();
          txt(name, x + 31, y + 11, '#DBE6F5', 'bold 11px ' + SANS);
          txt(PAL[key], x + 31, y + 24, '#64748B', '9.5px ' + MONO);
        });
        sc.strokeStyle = '#1B2940';
        sc.lineWidth = 1;
        sc.beginPath(); sc.moveTo(1226, cardY + 196); sc.lineTo(1742, cardY + 196); sc.stroke();
        const fileLines = [
          ['victory-rays.png', '1024×1024', '胜利光辉'],
          ['victory-emblem.png', '512×512', '胜利徽记'],
          ['victory-banner.png', '1024×320', '胜利绶带'],
          ['victory-atlas.png', '2048×1024', '胜利套件图集'],
          ['draw-rays.png', '1024×1024', '平局光辉'],
          ['draw-emblem.png', '512×512', '平局徽记'],
          ['draw-banner.png', '1024×320', '平局绶带'],
          ['draw-atlas.png', '2048×1024', '平局套件图集'],
          ['base-destroyed-explosion.png', '2048×1024', '4×2 × 512 帧'],
          ['base-destroyed-scorch.png', '512×512', '殉爆焦痕'],
          ['finale-atlas.json', 'JSON', '元数据 + 自检'],
          ['finale-sheet.png', '1800×1200', '本总图'],
        ];
        fileLines.forEach(([file, size, note], i) => {
          const y = cardY + 210 + i * 18;
          const color = i >= 8 ? PAL.fireHot : i >= 4 ? PAL.amberLight : '#7DD3FC';
          txt(file, 1226, y, color, '10px ' + MONO);
          txt(size, 1568, y, '#CBD5E1', '10px ' + MONO, 'right');
          txt(note, 1742, y, '#7F92AD', '10px ' + SANS, 'right');
        });
        txt('烘焙：npm run bake:finale · 绘制：src/finaleArt/finaleArtTexture.ts', 1226, cardY + 438, '#64748B', '10.5px ' + MONO);
        txt('自检：四角透明 · 安全边 · 像素量 · 帧间差分全部 PASS', 1226, cardY + 456, PAL.emeraldLight, '10.5px ' + SANS);

        // 页脚
        sc.strokeStyle = '#1B2940';
        sc.lineWidth = 1;
        sc.beginPath(); sc.moveTo(36, 1180); sc.lineTo(1764, 1180); sc.stroke();
        txt('FINALE LAB / 14 · 独立终局美术贴图 · 不修改既有页面与游戏内界面', 36, 1196, '#64748B', '10.5px ' + MONO);
        txt('PRECISION SANDBOX · VICTORY KIT + BASE DESTRUCTION EXPLOSION + SCORCH', 1764, 1196, '#64748B', '10.5px ' + MONO, 'right');

        return {
          images: {
            rays: toDataUrl(raysCanvas),
            emblem: toDataUrl(emblemCanvas),
            banner: toDataUrl(bannerCanvas),
            drawRays: toDataUrl(drawRaysCanvas),
            drawEmblem: toDataUrl(drawEmblemCanvas),
            drawBanner: toDataUrl(drawBannerCanvas),
            scorch: toDataUrl(scorchCanvas),
            frames: frameCanvases.map((c) => toDataUrl(c)),
            victoryAtlas: toDataUrl(victoryAtlas),
            drawAtlas: toDataUrl(drawAtlas),
            explosionAtlas: toDataUrl(explosionAtlas),
            sheet: toDataUrl(sheet),
          },
          stats: {
            ...stats,
            firstLast,
            victoryAtlas: { width: victoryAtlas.width, height: victoryAtlas.height },
            drawAtlas: { width: drawAtlas.width, height: drawAtlas.height },
            explosionAtlas: { width: explosionAtlas.width, height: explosionAtlas.height },
            sheet: { width: sheet.width, height: sheet.height },
          },
          constants: {
            palette: FINALE_ART_PALETTE,
            rays: VICTORY_ART_RAYS,
            emblem: VICTORY_ART_EMBLEM,
            banner: VICTORY_ART_BANNER,
            draw: { rays: DRAW_ART_RAYS, emblem: DRAW_ART_EMBLEM, banner: DRAW_ART_BANNER },
            explosion: BASE_EXPLOSION_ART,
            scorch: BASE_SCORCH_ART,
            atlases: FINALE_ATLASES,
            files: FINALE_ART_FILES,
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
      console.log(`[bake-finale] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    savePng('victory-rays.png', data.images.rays);
    savePng('victory-emblem.png', data.images.emblem);
    savePng('victory-banner.png', data.images.banner);
    savePng('victory-atlas.png', data.images.victoryAtlas);
    savePng('draw-rays.png', data.images.drawRays);
    savePng('draw-emblem.png', data.images.drawEmblem);
    savePng('draw-banner.png', data.images.drawBanner);
    savePng('draw-atlas.png', data.images.drawAtlas);
    savePng('base-destroyed-explosion.png', data.images.explosionAtlas);
    savePng('base-destroyed-scorch.png', data.images.scorch);
    savePng('finale-sheet.png', data.images.sheet);

    /* ───────────── 4. 像素自检 ───────────── */
    const s = data.stats;
    const c = data.constants;
    let failed = false;
    const check = (name, ok, detail) => {
      console.log(`[check] ${name}: ${detail} => ${ok ? 'PASS' : 'FAIL'}`);
      if (!ok) failed = true;
    };

    const cornersZero = (entry) => entry.cornerAlpha.every((a) => a === 0);
    const centered = (entry, tol) =>
      Math.abs(entry.center.x - entry.width / 2) <= tol && Math.abs(entry.center.y - entry.height / 2) <= tol;

    check('victory-rays', cornersZero(s.rays) && s.rays.inside && s.rays.opaque > 60000 && s.rays.centerAlpha > 50,
      `bounds=${JSON.stringify(s.rays.bounds)} opaque=${s.rays.opaque} centerAlpha=${s.rays.centerAlpha} cornersZero=${cornersZero(s.rays)} inside=${s.rays.inside}`);
    check('victory-emblem', cornersZero(s.emblem) && s.emblem.inside && s.emblem.opaque > 100000 && s.emblem.centerAlpha > 200 && centered(s.emblem, 8),
      `bounds=${JSON.stringify(s.emblem.bounds)} opaque=${s.emblem.opaque} centerAlpha=${s.emblem.centerAlpha} center=(${s.emblem.center.x.toFixed(1)},${s.emblem.center.y.toFixed(1)}) inside=${s.emblem.inside}`);
    check('victory-banner', cornersZero(s.banner) && s.banner.inside && s.banner.opaque > 90000 && s.banner.centerAlpha > 200,
      `bounds=${JSON.stringify(s.banner.bounds)} opaque=${s.banner.opaque} centerAlpha=${s.banner.centerAlpha} cornersZero=${cornersZero(s.banner)} inside=${s.banner.inside}`);
    check('draw-rays', cornersZero(s.drawRays) && s.drawRays.inside && s.drawRays.opaque > 60000 && s.drawRays.centerAlpha > 50,
      `bounds=${JSON.stringify(s.drawRays.bounds)} opaque=${s.drawRays.opaque} centerAlpha=${s.drawRays.centerAlpha} cornersZero=${cornersZero(s.drawRays)} inside=${s.drawRays.inside}`);
    check('draw-emblem', cornersZero(s.drawEmblem) && s.drawEmblem.inside && s.drawEmblem.opaque > 100000 && s.drawEmblem.centerAlpha > 200 && centered(s.drawEmblem, 8),
      `bounds=${JSON.stringify(s.drawEmblem.bounds)} opaque=${s.drawEmblem.opaque} centerAlpha=${s.drawEmblem.centerAlpha} center=(${s.drawEmblem.center.x.toFixed(1)},${s.drawEmblem.center.y.toFixed(1)}) inside=${s.drawEmblem.inside}`);
    check('draw-banner', cornersZero(s.drawBanner) && s.drawBanner.inside && s.drawBanner.opaque > 90000 && s.drawBanner.centerAlpha > 200,
      `bounds=${JSON.stringify(s.drawBanner.bounds)} opaque=${s.drawBanner.opaque} centerAlpha=${s.drawBanner.centerAlpha} cornersZero=${cornersZero(s.drawBanner)} inside=${s.drawBanner.inside}`);
    check('base-destroyed-scorch', cornersZero(s.scorch) && s.scorch.inside && s.scorch.opaque > 80000 && s.scorch.centerAlpha > 200 && centered(s.scorch, 14),
      `bounds=${JSON.stringify(s.scorch.bounds)} opaque=${s.scorch.opaque} centerAlpha=${s.scorch.centerAlpha} inside=${s.scorch.inside}`);

    s.frames.forEach((f, i) => {
      const ok = cornersZero(f) && f.inside && f.opaque > 2500 && f.maxAlpha > 180 && centered(f, 28);
      check(`explosion-frame-${i}`, ok,
        `bounds=${JSON.stringify(f.bounds)} opaque=${f.opaque} maxAlpha=${f.maxAlpha} center=(${f.center.x.toFixed(1)},${f.center.y.toFixed(1)}) inside=${f.inside}`);
    });

    s.diffs.forEach((d) => {
      check(`frame-diff-${d.pair[0]}-${d.pair[1]}`, d.pixels > 6000, `diffPx=${d.pixels} (min 6000)`);
    });
    check('frame-diff-first-last', s.firstLast > 20000, `diffPx=${s.firstLast} (min 20000)`);
    check('explosion-atlas-size', s.explosionAtlas.width === c.atlases.explosion.width && s.explosionAtlas.height === c.atlases.explosion.height,
      `${s.explosionAtlas.width}×${s.explosionAtlas.height} (expect ${c.atlases.explosion.width}×${c.atlases.explosion.height})`);
    check('victory-atlas-size', s.victoryAtlas.width === c.atlases.victory.width && s.victoryAtlas.height === c.atlases.victory.height,
      `${s.victoryAtlas.width}×${s.victoryAtlas.height} (expect ${c.atlases.victory.width}×${c.atlases.victory.height})`);
    check('draw-atlas-size', s.drawAtlas.width === c.atlases.draw.width && s.drawAtlas.height === c.atlases.draw.height,
      `${s.drawAtlas.width}×${s.drawAtlas.height} (expect ${c.atlases.draw.width}×${c.atlases.draw.height})`);
    check('sheet-size', s.sheet.width === 1800 && s.sheet.height === 1200, `${s.sheet.width}×${s.sheet.height}`);

    /* ───────────── 5. 写入 finale-atlas.json ───────────── */
    const rays = c.rays;
    const emblem = c.emblem;
    const banner = c.banner;
    const exp = c.explosion;
    const scorch = c.scorch;

    const atlasJson = {
      meta: {
        generator: 'scripts/bake-finale-art.mjs',
        command: 'npm run bake:finale',
        format: 'RGBA',
        sheet: { file: 'finale-sheet.png', width: s.sheet.width, height: s.sheet.height },
        victoryAtlas: { file: c.atlases.victory.file, width: s.victoryAtlas.width, height: s.victoryAtlas.height },
        drawAtlas: { file: c.atlases.draw.file, width: s.drawAtlas.width, height: s.drawAtlas.height },
        explosionAtlas: { file: c.atlases.explosion.file, width: s.explosionAtlas.width, height: s.explosionAtlas.height },
      },
      palette: c.palette,
      victory: {
        rays: {
          file: rays.file, name: rays.name, nameEn: rays.nameEn,
          width: rays.textureSize, height: rays.textureSize,
          masterSize: rays.masterSize, scale: rays.scale,
          anchor: rays.anchor, anchorMaster: rays.anchorMaster,
          primaryRayCount: rays.primaryRayCount, secondaryRayCount: rays.secondaryRayCount,
          primaryRayOuter: rays.primaryRayOuter, secondaryRayOuter: rays.secondaryRayOuter,
          rayInner: rays.rayInner, ringRadii: rays.ringRadii,
          designNote: rays.designNote, usage: rays.usage,
        },
        emblem: {
          file: emblem.file, name: emblem.name, nameEn: emblem.nameEn,
          width: emblem.textureSize, height: emblem.textureSize,
          masterSize: emblem.masterSize, scale: emblem.scale,
          anchor: emblem.anchor, anchorMaster: emblem.anchorMaster,
          outerRadius: emblem.outerRadius, bandOuter: emblem.bandOuter, bandInner: emblem.bandInner,
          fieldRadius: emblem.fieldRadius, wreathRadius: emblem.wreathRadius,
          leafCountPerSide: emblem.leafCountPerSide, innerDiscRadius: emblem.innerDiscRadius,
          chevronHalfWidth: emblem.chevronHalfWidth, chevronHalfHeight: emblem.chevronHalfHeight,
          designNote: emblem.designNote, usage: emblem.usage,
        },
        banner: {
          file: banner.file, name: banner.name, nameEn: banner.nameEn,
          width: banner.textureWidth, height: banner.textureHeight,
          masterWidth: banner.masterWidth, masterHeight: banner.masterHeight, scale: banner.scale,
          anchor: banner.anchor, anchorMaster: banner.anchorMaster,
          plateHalfWidth: banner.plateHalfWidth, plateHalfHeight: banner.plateHalfHeight, plateCut: banner.plateCut,
          tailReach: banner.tailReach, tailHalfHeight: banner.tailHalfHeight, tailNotch: banner.tailNotch,
          title: banner.title, subtitle: banner.subtitle, micro: banner.micro,
          designNote: banner.designNote, usage: banner.usage,
        },
        atlas: {
          file: c.atlases.victory.file,
          width: c.atlases.victory.width,
          height: c.atlases.victory.height,
          frames: c.atlases.victory.frames,
        },
      },
      draw: {
        rays: {
          file: c.draw.rays.file, name: c.draw.rays.name, nameEn: c.draw.rays.nameEn,
          width: c.draw.rays.textureSize, height: c.draw.rays.textureSize,
          masterSize: c.draw.rays.masterSize, scale: c.draw.rays.scale,
          anchor: c.draw.rays.anchor, anchorMaster: c.draw.rays.anchorMaster,
          primaryRayCount: c.draw.rays.primaryRayCount, secondaryRayCount: c.draw.rays.secondaryRayCount,
          primaryRayOuter: c.draw.rays.primaryRayOuter, secondaryRayOuter: c.draw.rays.secondaryRayOuter,
          rayInner: c.draw.rays.rayInner, ringRadii: c.draw.rays.ringRadii,
          designNote: c.draw.rays.designNote, usage: c.draw.rays.usage,
        },
        emblem: {
          file: c.draw.emblem.file, name: c.draw.emblem.name, nameEn: c.draw.emblem.nameEn,
          width: c.draw.emblem.textureSize, height: c.draw.emblem.textureSize,
          masterSize: c.draw.emblem.masterSize, scale: c.draw.emblem.scale,
          anchor: c.draw.emblem.anchor, anchorMaster: c.draw.emblem.anchorMaster,
          outerRadius: c.draw.emblem.outerRadius, bandOuter: c.draw.emblem.bandOuter, bandInner: c.draw.emblem.bandInner,
          fieldRadius: c.draw.emblem.fieldRadius, wreathRadius: c.draw.emblem.wreathRadius,
          leafCountPerSide: c.draw.emblem.leafCountPerSide, innerDiscRadius: c.draw.emblem.innerDiscRadius,
          chevronHalfWidth: c.draw.emblem.chevronHalfWidth, chevronHalfHeight: c.draw.emblem.chevronHalfHeight,
          designNote: c.draw.emblem.designNote, usage: c.draw.emblem.usage,
        },
        banner: {
          file: c.draw.banner.file, name: c.draw.banner.name, nameEn: c.draw.banner.nameEn,
          width: c.draw.banner.textureWidth, height: c.draw.banner.textureHeight,
          masterWidth: c.draw.banner.masterWidth, masterHeight: c.draw.banner.masterHeight, scale: c.draw.banner.scale,
          anchor: c.draw.banner.anchor, anchorMaster: c.draw.banner.anchorMaster,
          plateHalfWidth: c.draw.banner.plateHalfWidth, plateHalfHeight: c.draw.banner.plateHalfHeight, plateCut: c.draw.banner.plateCut,
          tailReach: c.draw.banner.tailReach, tailHalfHeight: c.draw.banner.tailHalfHeight, tailNotch: c.draw.banner.tailNotch,
          title: c.draw.banner.title, subtitle: c.draw.banner.subtitle, micro: c.draw.banner.micro,
          designNote: c.draw.banner.designNote, usage: c.draw.banner.usage,
        },
        atlas: {
          file: c.atlases.draw.file,
          width: c.atlases.draw.width,
          height: c.atlases.draw.height,
          frames: c.atlases.draw.frames,
        },
      },
      explosion: {
        file: exp.file, name: exp.name, nameEn: exp.nameEn,
        image: exp.file,
        cols: exp.cols, rows: exp.rows, frameCount: exp.frameCount,
        frameSize: exp.frameSize, masterSize: exp.masterSize, scale: exp.scale,
        width: s.explosionAtlas.width, height: s.explosionAtlas.height,
        anchor: exp.anchor, anchorMaster: exp.anchorMaster,
        frameDuration: exp.frameDuration, totalDuration: exp.totalDuration,
        maxRadius: exp.maxRadius, safeMargin: exp.safeMargin, seed: exp.seed,
        frames: exp.frames.map((f) => ({
          ...f,
          file: exp.file,
          frame: art_explosionFrameRect(f.index, exp),
        })),
        designNote: exp.designNote, usage: exp.usage,
      },
      scorch: {
        file: scorch.file, name: scorch.name, nameEn: scorch.nameEn,
        width: scorch.textureSize, height: scorch.textureSize,
        masterSize: scorch.masterSize, scale: scorch.scale,
        anchor: scorch.anchor, anchorMaster: scorch.anchorMaster,
        maxRadius: scorch.maxRadius, safeMargin: scorch.safeMargin,
        crackCount: scorch.crackCount, emberCrackCount: scorch.emberCrackCount,
        shardCount: scorch.shardCount, seed: scorch.seed,
        designNote: scorch.designNote, usage: scorch.usage,
      },
      files: c.files,
      stats: {
        rays: s.rays,
        emblem: s.emblem,
        banner: s.banner,
        drawRays: s.drawRays,
        drawEmblem: s.drawEmblem,
        drawBanner: s.drawBanner,
        scorch: s.scorch,
        frames: s.frames,
        diffs: s.diffs,
        firstLast: s.firstLast,
      },
    };
    fs.writeFileSync(path.join(OUT_DIR, 'finale-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-finale] finale-atlas.json');

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-finale] 全部导出与自检通过 →', OUT_DIR);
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

/** Node 侧按图集 4 列 × 2 行计算帧矩形（与 src/finaleArt/finaleArtModel.ts 同口径） */
function art_explosionFrameRect(index, exp) {
  const col = index % exp.cols;
  const row = Math.floor(index / exp.cols);
  return { x: col * exp.frameSize, y: row * exp.frameSize, w: exp.frameSize, h: exp.frameSize };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
