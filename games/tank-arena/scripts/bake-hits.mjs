/**
 * 坦克受击美术贴图烘焙脚本
 *
 * 用法：npm run bake:hits （或 node scripts/bake-hits.mjs）
 *
 * 产物目录：public/assets/hits/
 * - hit-penetrate.png / hit-deflect.png / hit-wall.png（256×256 RGBA：击穿 / 未击穿跳弹 / 墙体命中爆点）
 * - hit-marker-penetrate.png / hit-marker-deflect.png / hit-marker-kill.png（256×256 RGBA：准星命中标记）
 * - hit-direction.png（256×256 RGBA：受击方向指示，+X 指向攻击来源）
 * - hits-atlas.png（1024×512，4 列 × 2 行图集：3 爆点 + 3 命中标记 + 1 方向指示）
 * - hits-atlas.json（帧矩形、锚点、爆点 / 标记 / 方向模型、受击反馈规则、调色板）
 * - hits-sheet.png（1600×1000 总图：爆点对照 + 反馈组件 + 反馈规则）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'hits');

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
  console.log(`[bake-hits] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hit-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/hit-preview.html` });

    for (let i = 0; i < 100; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `Boolean(window.__hitPreviewReady)`,
        returnByValue: true,
      });
      if (check.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const hit = await import('/src/hitArt/index.ts');
        const chassisTex = await import('/src/chassis/chassisTexture.ts');
        const chassisModel = await import('/src/chassis/chassisModel.ts');
        const {
          HIT_ART_SPRITES, HIT_ART_IMPACTS, HIT_ART_MARKERS, HIT_ART_DIRECTION,
          HIT_ART_PALETTE, HIT_FEEDBACK, HIT_ART_MASTER_SIZE, HIT_ART_ANCHOR,
          HIT_ART_TEXTURE_SIZE, HIT_ART_TEXTURE_SCALE, HIT_ART_SAFE_RADIUS,
          hitImpactLife, hitMarkerLife,
          renderHitSpriteCanvas, paintHitImpact, paintHitMarker, paintHitDirection,
          paintTankHitFlash, paintDamageVignette,
        } = hit;
        const { paintChassis } = chassisTex;
        const { CHASSIS_MODELS } = chassisModel;

        const S = HIT_ART_TEXTURE_SIZE; // 256
        const scale = HIT_ART_TEXTURE_SCALE; // 4
        const toDataUrl = (c) => c.toDataURL('image/png');

        const sprites = {};
        const images = {};
        const checks = [];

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

        // 图集：4 列 × 2 行，按 HIT_ART_SPRITES 顺序排布（第 8 格留空）
        const cols = 4;
        const rows = 2;
        const atlas = document.createElement('canvas');
        atlas.width = S * cols;
        atlas.height = S * rows;
        const actx = atlas.getContext('2d');
        const frames = {};
        const spriteCanvases = {};

        HIT_ART_SPRITES.forEach((spec, i) => {
          const canvas = renderHitSpriteCanvas(spec.key, { pixelSize: S, progress: 0.06 });
          spriteCanvases[spec.key] = canvas;
          sprites[spec.key] = toDataUrl(canvas);
          const data = canvas.getContext('2d').getImageData(0, 0, S, S).data;
          images[spec.key] = data;
          checks.push({ key: spec.key, ...scan(data) });
          const fx = (i % cols) * S;
          const fy = Math.floor(i / cols) * S;
          actx.drawImage(canvas, fx, fy);
          frames[spec.key] = {
            file: spec.file,
            group: spec.group,
            label: spec.label,
            nameEn: spec.nameEn,
            accent: spec.accent,
            frame: { x: fx, y: fy, w: S, h: S },
            anchor: { x: HIT_ART_ANCHOR[0] * scale, y: HIT_ART_ANCHOR[1] * scale },
            anchorNorm: { x: 0.5, y: 0.5 },
            rotated: false,
            trimmed: false,
            note: spec.note,
          };
        });

        const diffs = {
          'penetrate-vs-deflect': diffPixels(images['impact-penetrate'], images['impact-deflect']),
          'penetrate-vs-wall': diffPixels(images['impact-penetrate'], images['impact-wall']),
          'marker-penetrate-vs-deflect': diffPixels(images['marker-penetrate'], images['marker-deflect']),
          'marker-deflect-vs-kill': diffPixels(images['marker-deflect'], images['marker-kill']),
        };

        /* ───────────── 展示总图 hits-sheet.png（1600×1000） ───────────── */
        const sheet = document.createElement('canvas');
        sheet.width = 1600;
        sheet.height = 1000;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        sctx.fillStyle = '#93C5FD';
        sctx.fillRect(36, 30, 6, 30);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 25px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('坦克受击贴图与反馈 · TANK HIT IMPACT & FEEDBACK', 56, 53);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '13px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('正交俯视 · 母版 64×64 · 锚点 (32,32) = 受击点 · 安全半径 30 · 精灵 256×256 @4× RGBA · 击穿暖色 / 未击穿冷色 / 墙体中性灰', 56, 80);
        sctx.textAlign = 'right';
        sctx.fillStyle = '#FDBA74';
        sctx.fillText('HIT ATLAS ' + atlas.width + '×' + atlas.height + ' · RGBA', sheet.width - 36, 53);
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

        function card(x0, y0, w, h, accent) {
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.roundRect(x0, y0, w, h, 12);
          sctx.fill();
          sctx.stroke();
          sctx.fillStyle = accent;
          sctx.beginPath();
          sctx.roundRect(x0, y0, w, 4, [12, 12, 0, 0]);
          sctx.fill();
        }

        function wrapText(text, x, y, maxW, lineH, color, font) {
          sctx.fillStyle = color;
          sctx.font = font;
          let line = '';
          let ly = y;
          for (const ch of text) {
            const test = line + ch;
            if (sctx.measureText(test).width > maxW) {
              sctx.fillText(line, x, ly);
              ly += lineH;
              line = ch;
            } else {
              line = test;
            }
          }
          if (line) sctx.fillText(line, x, ly);
          return ly + lineH;
        }

        // 第一排：3 种受击爆点
        const row1Y = 104;
        const row1H = 336;
        const gap = 16;
        const cardW1 = (1600 - 72 - gap * 2) / 3;
        const impactKinds = ['penetrate', 'deflect', 'wall'];
        impactKinds.forEach((kind, i) => {
          const model = HIT_ART_IMPACTS[kind];
          const x0 = 36 + i * (cardW1 + gap);
          card(x0, row1Y, cardW1, row1H, model.accent);
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 19px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(model.label + ' · ' + model.nameEn, x0 + 18, row1Y + 32);
          const stX = x0 + 16;
          const stY = row1Y + 46;
          const stW = 230;
          drawStageBg(stX, stY, stW, stW, 24);
          sctx.drawImage(spriteCanvases[model.key], stX, stY, stW, stW);
          sctx.fillStyle = '#64748B';
          sctx.font = '10px Consolas, monospace';
          sctx.fillText('ANCHOR (32,32) · SAFE R 30', stX + 8, stY + 16);
          const tx = x0 + 262;
          const lines = [
            '文件  ' + model.file,
            '爆点半径  ' + model.burstRadius + ' 母版 px',
            '爆闪尖角  ' + model.spikeCount + ' 个',
            '破片 / 碎屑  ' + model.shards + ' 块',
            '火花  ' + model.sparks + ' 道',
            '冲击环半径  ' + model.ringRadius + ' 母版 px',
            '识别色  ' + model.accent,
            '存活  ' + hitImpactLife(kind).toFixed(2) + ' s',
          ];
          sctx.font = '12px Consolas, "Microsoft YaHei", monospace';
          lines.forEach((line, li) => {
            sctx.fillStyle = li === 6 ? model.accent : '#A9B8CE';
            sctx.fillText(line, tx, stY + 18 + li * 22);
          });
          wrapText(model.designNote, x0 + 18, row1Y + 296, cardW1 - 36, 18, '#8EA0BA', '12px "Microsoft YaHei", "PingFang SC", sans-serif');
        });

        // 第二排：3 种命中标记 + 受击方向指示
        const row2Y = 458;
        const row2H = 286;
        const comps = [
          ...['penetrate', 'deflect', 'kill'].map((kind) => {
            const m = HIT_ART_MARKERS[kind];
            return { key: m.key, title: m.label, en: m.nameEn, accent: m.color, lines: ['刻线 ' + m.armInner + '–' + m.armOuter + ' · 宽 ' + m.armWidth, '存活 ' + hitMarkerLife(kind).toFixed(2) + ' s', '颜色 ' + m.color], note: m.designNote };
          }),
          {
            key: HIT_ART_DIRECTION.key,
            title: HIT_ART_DIRECTION.label,
            en: HIT_ART_DIRECTION.nameEn,
            accent: HIT_ART_DIRECTION.color,
            lines: ['弧半径 ' + HIT_ART_DIRECTION.radius + ' · 张角 ' + HIT_ART_DIRECTION.spanDeg + '°', '箭头尖端 ' + HIT_ART_DIRECTION.arrowTipRadius + ' · 存活 ' + HIT_FEEDBACK.directionLife.toFixed(2) + ' s', '指向 +X（攻击来源方向）'],
            note: HIT_ART_DIRECTION.note,
          },
        ];
        const cardW2 = (1600 - 72 - gap * 3) / 4;
        comps.forEach((comp, i) => {
          const x0 = 36 + i * (cardW2 + gap);
          card(x0, row2Y, cardW2, row2H, comp.accent);
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 16px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(comp.title, x0 + 16, row2Y + 30);
          sctx.fillStyle = '#64748B';
          sctx.font = '10px Consolas, monospace';
          sctx.fillText(comp.en, x0 + 16, row2Y + 46);
          const stX = x0 + 16;
          const stY = row2Y + 56;
          const stW = 166;
          drawStageBg(stX, stY, stW, stW, 22);
          sctx.drawImage(spriteCanvases[comp.key], stX, stY, stW, stW);
          const tx = x0 + 194;
          sctx.font = '11.5px Consolas, "Microsoft YaHei", monospace';
          comp.lines.forEach((line, li) => {
            sctx.fillStyle = li === 2 ? comp.accent : '#A9B8CE';
            sctx.fillText(line, tx, stY + 18 + li * 22);
          });
          wrapText(comp.note, x0 + 16, stY + stW + 22, cardW2 - 32, 16, '#8EA0BA', '11.5px "Microsoft YaHei", "PingFang SC", sans-serif');
        });

        // 第三排：反馈规则 + 坦克闪白 / 红晕演示
        const row3Y = 762;
        const row3H = 198;
        const lw = 900;
        card(36, row3Y, lw, row3H, '#FB7185');
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 17px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('受击反馈规则 · HIT_FEEDBACK', 56, row3Y + 30);
        const fb = HIT_FEEDBACK;
        const rulePairs = [
          ['击穿爆点', fb.penetrateLife.toFixed(2) + ' s'],
          ['未击穿爆点', fb.deflectLife.toFixed(2) + ' s'],
          ['墙体爆点', fb.wallLife.toFixed(2) + ' s'],
          ['命中标记', fb.markerLife.toFixed(2) + ' s'],
          ['击毁标记', fb.killMarkerLife.toFixed(2) + ' s'],
          ['坦克闪白', fb.tankFlashLife.toFixed(2) + ' s'],
          ['受击方向', fb.directionLife.toFixed(2) + ' s'],
          ['屏幕红晕', fb.vignetteLife.toFixed(2) + ' s'],
          ['震动 · 未击穿', fb.shakeHit.toFixed(1) + ' px'],
          ['震动 · 击穿', fb.shakePenetrate.toFixed(1) + ' px'],
          ['震动 · 殉爆', fb.shakeExplode.toFixed(1) + ' px'],
          ['震动时长', fb.shakeLife.toFixed(2) + ' s'],
          ['方向半径', fb.directionRadiusCells.toFixed(1) + ' 格'],
          ['标记缩放', '×' + fb.markerScale.toFixed(2)],
          ['爆点缩放', '×' + fb.impactScale.toFixed(2) + ' 母版'],
        ];
        sctx.font = '12px Consolas, "Microsoft YaHei", monospace';
        rulePairs.forEach(([k, v], i) => {
          const col = i % 3;
          const row = Math.floor(i / 3);
          const x = 56 + col * 292;
          const y = row3Y + 58 + row * 22;
          sctx.fillStyle = '#7F92AD';
          sctx.fillText(k, x, y);
          sctx.fillStyle = '#DBE6F5';
          sctx.textAlign = 'right';
          sctx.fillText(v, x + 264, y);
          sctx.textAlign = 'left';
        });
        sctx.fillStyle = '#64748B';
        sctx.font = '10.5px Consolas, "Microsoft YaHei", monospace';
        sctx.fillText('GameApp：hitTank / hitWall / hitDetector / hitTurret / hitBase → 受击爆点 + 命中标记 + 坦克闪白 + 方向指示 + 红晕 + 镜头震动', 56, row3Y + row3H - 14);

        // 右侧：坦克受击闪白 + 屏幕红晕演示
        const rx = 952;
        const rw = 612;
        card(rx, row3Y, rw, row3H, '#93C5FD');
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 17px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('坦克受击闪白 · 屏幕受击红晕', rx + 18, row3Y + 30);
        const dW = 128;
        drawStageBg(rx + 18, row3Y + 44, dW, dW, 20);
        {
          const tm = CHASSIS_MODELS['medium-tank'];
          const ts = 1.0;
          const cx = rx + 18 + dW / 2;
          const cy = row3Y + 44 + dW / 2;
          paintChassis(sctx, 'medium-tank', { centerX: cx, centerY: cy, scale: ts, rotation: -0.2 });
          paintTankHitFlash(sctx, { centerX: cx, centerY: cy, radiusPx: tm.size.length * ts * 0.62, side: 'enemy', progress: 0.16 });
        }
        drawStageBg(rx + 196, row3Y + 44, dW, dW, 20);
        sctx.save();
        sctx.beginPath();
        sctx.rect(rx + 196, row3Y + 44, dW, dW);
        sctx.clip();
        sctx.translate(rx + 196, row3Y + 44);
        paintDamageVignette(sctx, { width: dW, height: dW, alpha: 0.95 });
        sctx.restore();
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '11.5px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('坦克闪白：暖白 / 玫红', rx + 18, row3Y + 44 + dW + 18);
        sctx.fillText('屏幕红晕：四边渐入', rx + 196, row3Y + 44 + dW + 18);
        sctx.fillStyle = '#64748B';
        sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
        sctx.fillText('paintTankHitFlash / paintDamageVignette', rx + 376, row3Y + 66);
        sctx.fillText('paintHitImpact / paintHitMarker', rx + 376, row3Y + 90);
        sctx.fillText('paintHitDirection', rx + 376, row3Y + 114);
        sctx.fillText('public/assets/hits/', rx + 376, row3Y + 138);

        sctx.fillStyle = '#475569';
        sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
        sctx.fillText('public/assets/hits/ · hit-penetrate.png · hit-deflect.png · hit-wall.png · hit-marker-penetrate.png · hit-marker-deflect.png · hit-marker-kill.png · hit-direction.png · hits-atlas.png · hits-atlas.json', 36, 984);

        return {
          sprites,
          atlas: toDataUrl(atlas),
          sheet: toDataUrl(sheet),
          frames,
          checks,
          diffs,
          meta: {
            masterSize: HIT_ART_MASTER_SIZE,
            anchor: { x: HIT_ART_ANCHOR[0], y: HIT_ART_ANCHOR[1] },
            frameSize: S,
            scale,
            pixels: S,
            safeRadius: HIT_ART_SAFE_RADIUS,
            spriteCount: HIT_ART_SPRITES.length,
          },
          palette: HIT_ART_PALETTE,
          impacts: HIT_ART_IMPACTS,
          markers: HIT_ART_MARKERS,
          direction: HIT_ART_DIRECTION,
          feedback: HIT_FEEDBACK,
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
      console.log(`[bake-hits] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const spec of [
      { key: 'impact-penetrate', file: 'hit-penetrate.png' },
      { key: 'impact-deflect', file: 'hit-deflect.png' },
      { key: 'impact-wall', file: 'hit-wall.png' },
      { key: 'marker-penetrate', file: 'hit-marker-penetrate.png' },
      { key: 'marker-deflect', file: 'hit-marker-deflect.png' },
      { key: 'marker-kill', file: 'hit-marker-kill.png' },
      { key: 'direction', file: 'hit-direction.png' },
    ]) {
      savePng(spec.file, data.sprites[spec.key]);
    }
    savePng('hits-atlas.png', data.atlas);
    savePng('hits-sheet.png', data.sheet);

    const meta = data.meta;
    const atlasJson = {
      meta: {
        image: 'hits-atlas.png',
        format: 'RGBA',
        size: { w: meta.frameSize * 4, h: meta.frameSize * 2 },
        masterSize: meta.masterSize,
        frameSize: meta.frameSize,
        scale: meta.scale,
        anchor: { x: meta.anchor.x * meta.scale, y: meta.anchor.y * meta.scale },
        anchorMaster: meta.anchor,
        anchorDescription: '受击点（爆点 / 命中标记 / 方向指示的中心）在精灵贴图中的像素位置；母版 64×64 的几何中心',
        safeRadiusMaster: meta.safeRadius,
        safeRadiusPx: meta.safeRadius * meta.scale,
        spriteCount: meta.spriteCount,
        facing: '爆点 / 标记 / 方向指示均以锚点为中心；受击方向指示贴图 +X 为指向攻击来源方向',
        compose:
          '受击爆点以命中点为中心、rotation = 炮弹入射方向（未击穿火花束朝 -X 反向弹开）；命中标记画在玩家准星处；方向指示围绕玩家车体、rotation = 指向攻击来源的角度。',
      },
      palette: data.palette,
      impacts: data.impacts,
      markers: data.markers,
      direction: data.direction,
      feedback: data.feedback,
      frames: data.frames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'hits-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-hits] hits-atlas.json');

    let failed = false;
    for (const c of data.checks) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const inside = c.bounds.minX >= 2 && c.bounds.minY >= 2 && c.bounds.maxX <= meta.frameSize - 3 && c.bounds.maxY <= meta.frameSize - 3;
      const minOpaque = c.key.startsWith('impact-') ? 3000 : c.key === 'direction' ? 2500 : 1500;
      const opaqueOk = c.opaque > minOpaque;
      const ok = cornersOk && inside && opaqueOk;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.key}: cornersTransparent=${cornersOk} insideBounds=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }
    const diffMins = {
      'penetrate-vs-deflect': 2000,
      'penetrate-vs-wall': 1500,
      'marker-penetrate-vs-deflect': 800,
      'marker-deflect-vs-kill': 800,
    };
    for (const [key, min] of Object.entries(diffMins)) {
      const diff = data.diffs[key];
      const ok = diff >= min;
      if (!ok) failed = true;
      console.log(`[check] diff ${key}: ${diff} px (min ${min}) => ${ok ? 'PASS' : 'FAIL'}`);
    }

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-hits] 全部导出与自检通过 →', OUT_DIR);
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
