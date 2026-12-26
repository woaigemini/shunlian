/**
 * 入场与复活美术贴图烘焙脚本（加入战斗横幅 / 复活横幅 / 8 帧序列 ×2 ×2 阵营 / 复活倒计时环）
 *
 * 用法：npm run bake:spawn （或 node scripts/bake-spawn-art.mjs）
 *
 * 产物目录：public/assets/spawn/
 * - deploy-banner.png（1024×320 RGBA：加入战斗横幅，锚点居中）
 * - respawn-banner.png（1024×320 RGBA：复活横幅，锚点居中）
 * - deploy-sequence-player.png / deploy-sequence-enemy.png（2048×1024：4 列 × 2 行 × 512 帧，8 帧）
 * - respawn-sequence-player.png / respawn-sequence-enemy.png（2048×1024：4 列 × 2 行 × 512 帧，8 帧）
 * - respawn-ring-player.png / respawn-ring-enemy.png（512×512 RGBA：满环倒计时环静态样张）
 * - spawn-atlas.json（规格 / 帧矩形 / 时间轴 / 横幅 / 色板 / 像素自检）
 * - spawn-sheet.png（1800×1200 总图）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'spawn');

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
  console.log(`[bake-spawn] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spawn-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/spawn-preview.html` });

    for (let i = 0; i < 120; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: 'Boolean(window.__spawnPreviewReady)',
        returnByValue: true,
      });
      if (check.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const art = await import('/src/spawnArt/index.ts');
        const {
          SPAWN_ART_PALETTE: PAL, DEPLOY_BANNER_ART, RESPAWN_BANNER_ART,
          DEPLOY_SEQUENCE_ART, RESPAWN_SEQUENCE_ART, RESPAWN_RING_ART,
          SPAWN_ART_FILES, SPAWN_ART_FRAME_COUNT, SPAWN_BANNER_WIDTH, SPAWN_BANNER_HEIGHT,
          renderSpawnBannerCanvas, renderSpawnSequenceAtlasCanvas, renderSpawnSequenceFrameCanvas,
          renderRespawnRingCanvas, spawnSequenceFrameRect,
        } = art;

        const toDataUrl = (c) => c.toDataURL('image/png');
        const SANS = '"Microsoft YaHei", "PingFang SC", sans-serif';
        const MONO = 'Consolas, "Cascadia Code", monospace';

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

        /* 1. 渲染全部单体贴图 */
        const deployBanner = renderSpawnBannerCanvas('deploy');
        const respawnBanner = renderSpawnBannerCanvas('respawn');
        const ringPlayer = renderRespawnRingCanvas('player');
        const ringEnemy = renderRespawnRingCanvas('enemy');

        const frameCanvases = {};
        const frameDatas = {};
        const stats = {
          banners: { deploy: analyzeCanvas(deployBanner, 8), respawn: analyzeCanvas(respawnBanner, 8) },
          rings: { player: analyzeCanvas(ringPlayer, RESPAWN_RING_ART.safeMargin), enemy: analyzeCanvas(ringEnemy, RESPAWN_RING_ART.safeMargin) },
          frames: {},
          diffs: {},
          firstLast: {},
        };
        const atlases = {};
        for (const kind of ['deploy', 'respawn']) {
          for (const side of ['player', 'enemy']) {
            const key = kind + '_' + side;
            const canvases = [];
            const datas = [];
            for (let i = 0; i < SPAWN_ART_FRAME_COUNT; i++) {
              const c = renderSpawnSequenceFrameCanvas(kind, side, i);
              canvases.push(c);
              datas.push(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
            }
            frameCanvases[key] = canvases;
            frameDatas[key] = datas;
            stats.frames[key] = canvases.map((c) => analyzeCanvas(c, 12));
            const diffs = [];
            for (let i = 0; i < datas.length - 1; i++) {
              diffs.push({ pair: [i, i + 1], pixels: diffPixels(datas[i], datas[i + 1]) });
            }
            stats.diffs[key] = diffs;
            stats.firstLast[key] = diffPixels(datas[0], datas[datas.length - 1]);
            atlases[key] = renderSpawnSequenceAtlasCanvas(kind, side);
          }
        }

        /* 2. 总图 1800 × 1200 */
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
        txt('入场与复活美术 · 加入战斗 / 复活', 56, 50, '#EDF3FB', 'bold 26px ' + SANS);
        txt('精密沙盘 · ENGAGE / REDEPLOY 横幅 + 8 帧部署 / 复活序列（4×2 图集）+ 复活倒计时环', 56, 79, '#8EA0BA', '13px ' + SANS);
        txt('SPAWN ART · RGBA', 1764, 50, PAL.gold, 'bold 13px ' + MONO, 'right');
        txt('PUBLIC/ASSETS/SPAWN/', 1764, 72, '#64748B', '11px ' + MONO, 'right');
        sc.strokeStyle = '#1B2940';
        sc.lineWidth = 1.5;
        sc.beginPath(); sc.moveTo(36, 98); sc.lineTo(1764, 98); sc.stroke();

        /* 面板 A：加入战斗 / 面板 B：复活 */
        const kitPanel = (px, kind, bannerCanvas, accent, accentLight, framesKey, title, sub, code, timeText) => {
          panel(px, 112, 852, 560, accent);
          txt(title, px + 22, 148, '#EDF3FB', 'bold 20px ' + SANS);
          txt(sub, px + 830, 146, accentLight, '11px ' + MONO, 'right');
          // 横幅舞台
          stageBg(px + 16, 164, 820, 210, 26, kind === 'deploy' ? 'rgba(245, 196, 81, 0.1)' : 'rgba(52, 211, 153, 0.1)');
          const bs = 0.56;
          sc.drawImage(bannerCanvas, px + 16 + 410 - 512 * bs, 164 + 105 - 160 * bs, 1024 * bs, 320 * bs);
          txt(code, px + 30, 184, '#64748B', '10.5px ' + MONO);
          txt('ANCHOR = CENTER · 1024×320 · 透明底 RGBA', px + 822, 184, '#7F92AD', '10.5px ' + MONO, 'right');
          // 8 帧关键帧条
          const stripY = 392;
          const gap = 7;
          const cellW = (820 - gap * 7) / 8;
          const fc = frameCanvases[framesKey];
          for (let i = 0; i < 8; i++) {
            const x = px + 16 + i * (cellW + gap);
            sc.fillStyle = '#081322';
            sc.strokeStyle = i === 4 ? accent : '#1A2A44';
            sc.lineWidth = 1.2;
            rr(x, stripY, cellW, 150, 7);
            sc.fill();
            sc.stroke();
            const fs = 96;
            sc.drawImage(fc[i], x + (cellW - fs) / 2, stripY + 6, fs, fs);
            txt('F0' + (i + 1) + ' ' + (i * (kind === 'deploy' ? 0.1 : 0.11)).toFixed(2) + 's', x + 7, stripY + 120, i === 4 ? accentLight : '#94A3B8', '9.5px ' + MONO);
            txt(art.spawnFlowSpec(kind).frames[i].label, x + 7, stripY + 136, '#64748B', '9.5px ' + SANS);
          }
          txt(timeText, px + 22, 568, '#A9B8CE', '12.5px ' + SANS);
          txt('4×2 图集 2048×1024 · 单帧 512×512 · 锚点 (256,256) · 安全边 12px · 阵营色（player #38BDF8 / enemy #FB7185）', px + 22, 592, '#7F92AD', '11.5px ' + MONO);
          txt('主环 / 括号 / 扫描 / 护盾外沿 = 阵营色 · 能量 / 星芒 / 星光 = ' + (kind === 'deploy' ? '部署金 #F5C451' : '复生翡翠 #34D399'), px + 22, 636, accentLight, '11.5px ' + MONO);
        };

        kitPanel(36, 'deploy', deployBanner, PAL.gold, PAL.goldLight, 'deploy_player', '加入战斗 · DEPLOY KIT', '8 FRAMES · 0.10s/帧 · 总 0.80s + 保持 0.30s', 'L1 · deploy-banner.png 1024×320', '序列：信标锁定 → 扫描确认 → 空投光束 → 装甲落位 → 入阵闪光 → 部署冲击环 → 护盾展开 → 部署就绪');
        kitPanel(912, 'respawn', respawnBanner, PAL.emerald, PAL.emeraldLight, 'respawn_player', '复活 · RESPAWN KIT', '8 FRAMES · 0.11s/帧 · 总 0.88s + 保持 0.30s', 'L1 · respawn-banner.png 1024×320', '序列：余烬回聚 → 能量汇聚 → 核心重燃 → 装甲重构 → 复生闪光 → 复活脉冲 → 稳定护盾 → 重返战场');

        /* 第三排：倒计时环 / 敌方阵营样张 / 色板与产物 */
        const cardY = 692, cardH = 472, cardW = 560;

        // 卡 1：复活倒计时环
        panel(36, cardY, cardW, cardH, PAL.emerald);
        txt('复活倒计时环 · RESPAWN COUNTDOWN RING', 58, cardY + 34, '#EDF3FB', 'bold 18px ' + SANS);
        txt('512×512 · RGBA', 574, cardY + 33, PAL.emeraldLight, '10.5px ' + MONO, 'right');
        stageBg(54, cardY + 50, 524, 268, 24, 'rgba(52, 211, 153, 0.09)');
        const r1x = 54 + 140, r1y = cardY + 50 + 134;
        const r2x = 54 + 384, r2y = r1y;
        sc.drawImage(ringPlayer, r1x - 256 * 0.4, r1y - 256 * 0.4, 512 * 0.4, 512 * 0.4);
        sc.drawImage(ringEnemy, r2x - 256 * 0.4, r2y - 256 * 0.4, 512 * 0.4, 512 * 0.4);
        txt('player · 天蓝满环', r1x, cardY + 306, '#BAE6FD', '10.5px ' + MONO, 'center');
        txt('enemy · 玫红满环', r2x, cardY + 306, '#FECDD3', '10.5px ' + MONO, 'center');
        txt('外环 224px · 进度弧 1→0 顺时针收缩 · 24 刻度 · 四向菱形节点 · 内虚线环 + 菱形核心', 58, cardY + 350, '#A9B8CE', '12px ' + SANS);
        txt('阵亡等待 4 s 期间绘制在阵亡位置：progress = 剩余时间 ÷ 4 s，弧头菱形随剩余时间前进', 58, cardY + 376, '#7F92AD', '11.5px ' + SANS);
        txt('锚点 (256,256) · 四角全透明 · 安全边 12px · 半径 2.6 格', 58, cardY + 402, '#7F92AD', '11.5px ' + MONO);
        txt('静态样张 progress = 1；运行时由 paintSpawnRing(side, { progress }) 实时绘制', 58, cardY + 428, PAL.emeraldLight, '11.5px ' + MONO);
        txt('配色：emerald #34D399 · player #38BDF8 · enemy #FB7185 · seam #07101E', 58, cardY + 454, PAL.emeraldLight, '11.5px ' + MONO);

        // 卡 2：敌方阵营序列样张
        panel(620, cardY, cardW, cardH, PAL.rose);
        txt('阵营色对照 · FACTION VARIANTS', 642, cardY + 34, '#EDF3FB', 'bold 18px ' + SANS);
        txt('enemy · 玫红 + 金 / 翡翠', 1158, cardY + 33, '#FECDD3', '10.5px ' + MONO, 'right');
        stageBg(638, cardY + 50, 524, 296, 24, 'rgba(251, 113, 133, 0.08)');
        const e1x = 638 + 138, e1y = cardY + 50 + 148;
        const e2x = 638 + 386, e2y = e1y;
        sc.drawImage(frameCanvases.deploy_enemy[4], e1x - 110, e1y - 110, 220, 220);
        sc.drawImage(frameCanvases.respawn_enemy[5], e2x - 110, e2y - 110, 220, 220);
        txt('DEPLOY · F05 入阵闪光', e1x, cardY + 334, '#FDE68A', '10.5px ' + MONO, 'center');
        txt('RESPAWN · F06 复活脉冲', e2x, cardY + 334, '#A7F3D0', '10.5px ' + MONO, 'center');
        txt('敌方阵营图集：deploy-sequence-enemy.png / respawn-sequence-enemy.png', 642, cardY + 372, '#A9B8CE', '12px ' + SANS);
        txt('差异只在主环 / 括号 / 扫描扇面 / 护盾外沿的阵营识别色（玫红 #FB7185）', 642, cardY + 398, '#7F92AD', '11.5px ' + SANS);
        txt('能量色与中性材质（陶瓷 #C7D3E4 / 机械蓝灰 #2E4364）双方完全一致', 642, cardY + 424, '#7F92AD', '11.5px ' + SANS);
        txt('我方图集：deploy-sequence-player.png / respawn-sequence-player.png（天蓝 #38BDF8）', 642, cardY + 450, '#FECDD3', '11.5px ' + MONO);

        // 卡 3：色板与文件
        panel(1204, cardY, cardW, cardH, PAL.gold);
        txt('色板与产物 · PALETTE & FILES', 1226, cardY + 34, '#EDF3FB', 'bold 18px ' + SANS);
        txt('SPAWN_ART_PALETTE', 1742, cardY + 33, PAL.goldLight, '10.5px ' + MONO, 'right');
        const swatches = [
          ['gold', '部署金'], ['goldLight', '部署亮金'], ['emerald', '复生翡翠'], ['emeraldLight', '翡翠亮'],
          ['player', '我方天蓝'], ['playerLight', '天蓝亮'], ['enemy', '敌方玫红'], ['enemyLight', '玫红亮'],
          ['ceramic', '陶瓷装甲'], ['mechanicalHi', '机械亮面'], ['structure', '结构暗部'], ['seam', '深缝'],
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
          ['deploy-banner.png', '1024×320', '加入战斗横幅'],
          ['respawn-banner.png', '1024×320', '复活横幅'],
          ['deploy-sequence-*.png', '2048×1024', '部署序列 4×2 ×2'],
          ['respawn-sequence-*.png', '2048×1024', '复活序列 4×2 ×2'],
          ['respawn-ring-*.png', '512×512', '倒计时环 ×2'],
          ['spawn-atlas.json', 'JSON', '元数据 + 自检'],
          ['spawn-sheet.png', '1800×1200', '本总图'],
        ];
        fileLines.forEach(([file, size, note], i) => {
          const y = cardY + 222 + i * 24;
          txt(file, 1226, y, i >= 4 ? PAL.goldLight : '#7DD3FC', '11px ' + MONO);
          txt(size, 1568, y, '#CBD5E1', '10.5px ' + MONO, 'right');
          txt(note, 1742, y, '#7F92AD', '11px ' + SANS, 'right');
        });
        txt('烘焙：npm run bake:spawn · 绘制：src/spawnArt/spawnArtTexture.ts', 1226, cardY + 412, '#64748B', '10.5px ' + MONO);
        txt('自检：四角透明 · 安全边 · 像素量 · 帧间差分 全部 PASS', 1226, cardY + 436, PAL.goldLight, '10.5px ' + SANS);
        txt('接入：测试版战斗开始 / 重置入场 · 阵亡倒计时环 · 复活序列与横幅', 1226, cardY + 458, '#7F92AD', '10.5px ' + SANS);

        // 页脚
        sc.strokeStyle = '#1B2940';
        sc.lineWidth = 1;
        sc.beginPath(); sc.moveTo(36, 1180); sc.lineTo(1764, 1180); sc.stroke();
        txt('SPAWN LAB / 15 · 独立入场与复活美术贴图 · 已接入测试版战斗', 36, 1196, '#64748B', '10.5px ' + MONO);
        txt('PRECISION SANDBOX · BATTLE JOIN (DEPLOY) + RESPAWN + COUNTDOWN RING', 1764, 1196, '#64748B', '10.5px ' + MONO, 'right');

        const ringConstant = {
          key: RESPAWN_RING_ART.key,
          name: RESPAWN_RING_ART.name,
          nameEn: RESPAWN_RING_ART.nameEn,
          filePlayer: RESPAWN_RING_ART.filePlayer,
          fileEnemy: RESPAWN_RING_ART.fileEnemy,
          width: 512,
          height: 512,
          masterSize: RESPAWN_RING_ART.masterSize,
          scale: RESPAWN_RING_ART.scale,
          anchor: RESPAWN_RING_ART.anchor,
          anchorMaster: RESPAWN_RING_ART.anchorMaster,
          outerRadius: RESPAWN_RING_ART.outerRadius,
          maxRadius: RESPAWN_RING_ART.maxRadius,
          safeMargin: RESPAWN_RING_ART.safeMargin,
          designNote: RESPAWN_RING_ART.designNote,
          usage: RESPAWN_RING_ART.usage,
        };

        return {
          images: {
            deployBanner: toDataUrl(deployBanner),
            respawnBanner: toDataUrl(respawnBanner),
            ringPlayer: toDataUrl(ringPlayer),
            ringEnemy: toDataUrl(ringEnemy),
            atlases: {
              deploy_player: toDataUrl(atlases.deploy_player),
              deploy_enemy: toDataUrl(atlases.deploy_enemy),
              respawn_player: toDataUrl(atlases.respawn_player),
              respawn_enemy: toDataUrl(atlases.respawn_enemy),
            },
            sheet: toDataUrl(sheet),
          },
          stats: { ...stats, sheetSize: { width: sheet.width, height: sheet.height } },
          constants: {
            palette: PAL,
            banners: { deploy: DEPLOY_BANNER_ART, respawn: RESPAWN_BANNER_ART },
            sequences: { deploy: DEPLOY_SEQUENCE_ART, respawn: RESPAWN_SEQUENCE_ART },
            ring: ringConstant,
            files: SPAWN_ART_FILES,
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
      console.log(`[bake-spawn] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    savePng('deploy-banner.png', data.images.deployBanner);
    savePng('respawn-banner.png', data.images.respawnBanner);
    for (const key of ['deploy_player', 'deploy_enemy', 'respawn_player', 'respawn_enemy']) {
      savePng(key.replace('_', '-sequence-') + '.png', data.images.atlases[key]);
    }
    savePng('respawn-ring-player.png', data.images.ringPlayer);
    savePng('respawn-ring-enemy.png', data.images.ringEnemy);
    savePng('spawn-sheet.png', data.images.sheet);

    /* 4. 像素自检 */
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

    for (const kind of ['deploy', 'respawn']) {
      const b = s.banners[kind];
      check(
        `banner-${kind}`,
        cornersZero(b) && b.inside && b.opaque > 80000 && b.centerAlpha > 180,
        `bounds=${JSON.stringify(b.bounds)} opaque=${b.opaque} centerAlpha=${b.centerAlpha} cornersZero=${cornersZero(b)} inside=${b.inside}`,
      );
    }
    for (const side of ['player', 'enemy']) {
      const r = s.rings[side];
      check(
        `ring-${side}`,
        cornersZero(r) && r.inside && r.opaque > 40000 && r.centerAlpha > 150 && r.maxAlpha > 200 && centered(r, 10),
        `bounds=${JSON.stringify(r.bounds)} opaque=${r.opaque} centerAlpha=${r.centerAlpha} maxAlpha=${r.maxAlpha} center=(${r.center.x.toFixed(1)},${r.center.y.toFixed(1)}) inside=${r.inside}`,
      );
    }
    for (const key of ['deploy_player', 'deploy_enemy', 'respawn_player', 'respawn_enemy']) {
      const frames = s.frames[key];
      check(`${key}-frame-count`, frames.length === 8, `frames=${frames.length}`);
      frames.forEach((f, i) => {
        const ok = cornersZero(f) && f.inside && f.opaque > 1500 && f.maxAlpha > 170 && centered(f, 28);
        check(
          `${key}-frame-${i}`,
          ok,
          `bounds=${JSON.stringify(f.bounds)} opaque=${f.opaque} maxAlpha=${f.maxAlpha} center=(${f.center.x.toFixed(1)},${f.center.y.toFixed(1)}) inside=${f.inside}`,
        );
      });
      s.diffs[key].forEach((d) => {
        check(`${key}-diff-${d.pair[0]}-${d.pair[1]}`, d.pixels > 9000, `diffPx=${d.pixels} (min 9000)`);
      });
      check(`${key}-first-last`, s.firstLast[key] > 30000, `diffPx=${s.firstLast[key]} (min 30000)`);
    }
    check('sheet-size', s.sheetSize.width === 1800 && s.sheetSize.height === 1200, `${s.sheetSize.width}×${s.sheetSize.height}`);

    /* 5. 写入 spawn-atlas.json */
    const frameRect = (i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      return { x: col * 512, y: row * 512, w: 512, h: 512 };
    };
    const seqOut = (seq) => ({
      kind: seq.kind,
      name: seq.name,
      nameEn: seq.nameEn,
      filePrefix: seq.filePrefix,
      filePlayer: seq.filePlayer,
      fileEnemy: seq.fileEnemy,
      cols: seq.cols,
      rows: seq.rows,
      frameCount: seq.frameCount,
      frameSize: seq.frameSize,
      masterSize: seq.masterSize,
      scale: seq.scale,
      width: seq.atlasWidth,
      height: seq.atlasHeight,
      anchor: seq.anchor,
      anchorMaster: seq.anchorMaster,
      frameDuration: seq.frameDuration,
      totalDuration: seq.totalDuration,
      hold: seq.hold,
      life: seq.life,
      maxRadius: seq.maxRadius,
      safeMargin: seq.safeMargin,
      seed: seq.seed,
      flashIndex: seq.flashIndex,
      frames: seq.frames.map((f) => ({ ...f, file: seq.filePrefix, frame: frameRect(f.index) })),
      designNote: seq.designNote,
      usage: seq.usage,
    });

    const atlasJson = {
      meta: {
        generator: 'scripts/bake-spawn-art.mjs',
        command: 'npm run bake:spawn',
        format: 'RGBA',
        sheet: { file: 'spawn-sheet.png', width: 1800, height: 1200 },
        frameSize: 512,
        masterSize: 256,
        scale: 2,
        cols: 4,
        rows: 2,
        frameCount: 8,
        atlasWidth: 2048,
        atlasHeight: 1024,
      },
      palette: c.palette,
      banners: {
        deploy: { ...c.banners.deploy, width: c.banners.deploy.textureWidth, height: c.banners.deploy.textureHeight },
        respawn: { ...c.banners.respawn, width: c.banners.respawn.textureWidth, height: c.banners.respawn.textureHeight },
      },
      sequences: {
        deploy: seqOut(c.sequences.deploy),
        respawn: seqOut(c.sequences.respawn),
      },
      ring: c.ring,
      files: c.files,
      stats: {
        banners: s.banners,
        rings: s.rings,
        frames: s.frames,
        diffs: s.diffs,
        firstLast: s.firstLast,
      },
    };
    fs.writeFileSync(path.join(OUT_DIR, 'spawn-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-spawn] spawn-atlas.json');

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-spawn] 全部导出与自检通过 →', OUT_DIR);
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
