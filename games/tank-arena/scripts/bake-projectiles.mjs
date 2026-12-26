/**
 * 炮弹建模与贴图烘焙脚本
 *
 * 用法：npm run bake:projectiles
 *
 * 产物目录：public/assets/projectiles/
 * - 静态弹药侧视图（256×256 RGBA）：round-machine-gun / round-light-cannon / round-standard-cannon / round-heavy-cannon .png
 * - 静态弹药图集：round-atlas.png（512×512）+ round-atlas.json
 * - 飞行弹丸俯视图（256×128 RGBA）：flight-*.png
 * - 飞行弹丸图集：flight-atlas.png（512×256）+ flight-atlas.json
 * - 展示总图：projectile-sheet.png
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'projectiles');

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
  console.log(`[bake-projectiles] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'projectile-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/projectiles-preview.html` });

    for (let i = 0; i < 100; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `document.querySelectorAll('.projectile-card').length`,
        returnByValue: true,
      });
      if (check.result?.value === 4) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const mod = await import('/src/weapons/index.ts');
        const {
          WEAPON_ORDER, WEAPON_CATALOG, ROUND_MODELS, FLIGHT_MODELS, PROJECTILE_TRACER_COLORS,
          ROUND_MASTER_ORIGIN, ROUND_TEXTURE_SIZE, FLIGHT_MASTER_ANCHOR,
          FLIGHT_TEXTURE_WIDTH, FLIGHT_TEXTURE_HEIGHT, recommendedFlightScale,
          renderProjectileRoundCanvas, renderProjectileFlightCanvas, paintProjectileFlight,
        } = mod;

        const ids = [...WEAPON_ORDER];
        const toDataUrl = (c) => c.toDataURL('image/png');

        function inspect(canvas, minAlpha) {
          const w = canvas.width, h = canvas.height;
          const ctx = canvas.getContext('2d');
          const corners = [
            ctx.getImageData(0, 0, 1, 1).data[3],
            ctx.getImageData(w - 1, 0, 1, 1).data[3],
            ctx.getImageData(0, h - 1, 1, 1).data[3],
            ctx.getImageData(w - 1, h - 1, 1, 1).data[3],
          ];
          const d = ctx.getImageData(0, 0, w, h).data;
          let minX = w, minY = h, maxX = -1, maxY = -1, opaqueCount = 0;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const a = d[(y * w + x) * 4 + 3];
              if (a > minAlpha) {
                opaqueCount++;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
              }
            }
          }
          return { cornerAlpha: corners, bounds: { minX, minY, maxX, maxY }, opaqueCount };
        }

        // 1. 静态弹药精灵 + 图集
        const RS = ROUND_TEXTURE_SIZE; // 256
        const roundSprites = {};
        const roundFrames = {};
        const roundChecks = [];
        const roundAtlas = document.createElement('canvas');
        roundAtlas.width = RS * 2;
        roundAtlas.height = RS * 2;
        const ractx = roundAtlas.getContext('2d');

        ids.forEach((id, i) => {
          const c = renderProjectileRoundCanvas(id, { pixelSize: RS });
          roundSprites[id] = toDataUrl(c);
          const st = inspect(c, 8);
          roundChecks.push({ kind: 'round', id, ...st });
          const fx = (i % 2) * RS, fy = Math.floor(i / 2) * RS;
          ractx.drawImage(c, fx, fy);
          const m = ROUND_MODELS[id];
          const spec = WEAPON_CATALOG[id];
          roundFrames[id] = {
            file: 'round-' + id + '.png',
            name: m.name,
            ammoName: m.ammoName,
            caliberMm: m.caliberMm,
            accentColor: PROJECTILE_TRACER_COLORS[id],
            frame: { x: fx, y: fy, w: RS, h: RS },
            origin: { x: ROUND_MASTER_ORIGIN[0] * 2, y: ROUND_MASTER_ORIGIN[1] * 2 },
            center: { x: (ROUND_MASTER_ORIGIN[0] + m.totalLength / 2) * 2, y: ROUND_MASTER_ORIGIN[1] * 2 },
            totalLengthPx: m.totalLength * 2,
            maxDiameterPx: m.maxRadius * 4,
            damage: spec.damage,
            penetration: spec.penetration,
          };
        });

        // 2. 飞行弹丸精灵 + 图集
        const FW = FLIGHT_TEXTURE_WIDTH, FH = FLIGHT_TEXTURE_HEIGHT;
        const flightSprites = {};
        const flightFrames = {};
        const flightChecks = [];
        const flightAtlas = document.createElement('canvas');
        flightAtlas.width = FW * 2;
        flightAtlas.height = FH * 2;
        const factx = flightAtlas.getContext('2d');

        ids.forEach((id, i) => {
          const c = renderProjectileFlightCanvas(id, {});
          flightSprites[id] = toDataUrl(c);
          const st = inspect(c, 4);
          flightChecks.push({ kind: 'flight', id, ...st });
          const fx = (i % 2) * FW, fy = Math.floor(i / 2) * FH;
          factx.drawImage(c, fx, fy);
          const fm = FLIGHT_MODELS[id];
          flightFrames[id] = {
            file: 'flight-' + id + '.png',
            name: fm.name,
            tracerColor: fm.tracerColor,
            frame: { x: fx, y: fy, w: FW, h: FH },
            anchor: { x: FLIGHT_MASTER_ANCHOR[0] * 2, y: FLIGHT_MASTER_ANCHOR[1] * 2 },
            anchorNorm: { x: FLIGHT_MASTER_ANCHOR[0] / 128, y: FLIGHT_MASTER_ANCHOR[1] / 64 },
            noseOffsetPx: fm.noseLocalX * 2,
            bodyLengthPx: (fm.noseLocalX - fm.tailLocalX) * 2,
            collisionRadiusPx: fm.collisionRadius * 2,
            recommendedScaleAt40PxCell: recommendedFlightScale(40),
          };
        });

        // 3. 展示总图 projectile-sheet.png
        const sheet = document.createElement('canvas');
        sheet.width = 1880;
        sheet.height = 1320;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        sctx.fillStyle = '#38BDF8';
        sctx.fillRect(40, 34, 6, 30);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 25px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('四武器配套炮弹建模与贴图 · AMMUNITION & TRACERS', 60, 57);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '14px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('上排：静态弹药侧视图（256×256 @2× RGBA） · 下排：游戏内飞行弹丸俯视图（256×128 @2× RGBA，含曳光尾迹/尾焰）', 60, 86);
        sctx.textAlign = 'right';
        sctx.fillStyle = '#38BDF8';
        sctx.fillText('PRECISION SANDBOX · STRAIGHT-LINE BALLISTICS', sheet.width - 40, 57);
        sctx.textAlign = 'left';

        const cardW = 440, gap = 20, startX = 40;

        // 上排卡片：静态弹药
        ids.forEach((id, i) => {
          const m = ROUND_MODELS[id];
          const spec = WEAPON_CATALOG[id];
          const col = PROJECTILE_TRACER_COLORS[id];
          const x0 = startX + i * (cardW + gap), y0 = 112, cardH = 600;

          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath(); sctx.roundRect(x0, y0, cardW, cardH, 12); sctx.fill(); sctx.stroke();

          sctx.fillStyle = col;
          sctx.beginPath(); sctx.roundRect(x0, y0, cardW, 4, [12, 12, 0, 0]); sctx.fill();

          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 21px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.name + ' · ' + m.caliberMm + 'mm', x0 + 20, y0 + 36);
          sctx.fillStyle = col;
          sctx.font = '12px Consolas, sans-serif';
          sctx.fillText('0' + (i + 1) + '  SIDE VIEW', x0 + 20, y0 + 58);

          // 舞台
          const stX = x0 + 18, stY = y0 + 72, stW = cardW - 36, stH = 310;
          sctx.fillStyle = '#0E1A2E';
          sctx.beginPath(); sctx.roundRect(stX, stY, stW, stH, 8); sctx.fill();
          sctx.save();
          sctx.beginPath(); sctx.roundRect(stX, stY, stW, stH, 8); sctx.clip();
          sctx.strokeStyle = 'rgba(96,165,250,0.08)';
          for (let gx = stX; gx < stX + stW; gx += 20) { sctx.beginPath(); sctx.moveTo(gx, stY); sctx.lineTo(gx, stY + stH); sctx.stroke(); }
          for (let gy = stY; gy < stY + stH; gy += 20) { sctx.beginPath(); sctx.moveTo(stX, gy); sctx.lineTo(stX + stW, gy); sctx.stroke(); }

          // 弹底对齐标尺：所有弹壳底缘画在同一条竖直虚线上，直观对比长度！
          const baseLineX = stX + 44;
          const axisY = stY + stH * 0.45;
          sctx.save();
          sctx.setLineDash([4, 5]);
          sctx.strokeStyle = 'rgba(125,211,252,0.35)';
          sctx.beginPath(); sctx.moveTo(baseLineX, stY + 12); sctx.lineTo(baseLineX, stY + stH - 24); sctx.stroke();
          sctx.restore();

          const scale = 3.2; // 母版单位 → 舞台像素
          const roundSprite = renderProjectileRoundCanvas(id, { pixelSize: 512, shadow: true });
          // 母版 128×128，弹底在母版 (22, 64)：dw = 128*scale，左上角对齐弹底与轴线
          const dw = 128 * scale;
          sctx.drawImage(roundSprite, baseLineX - 22 * scale, axisY - 64 * scale, dw, dw);

          // 底部标尺线
          const tipX = baseLineX + m.totalLength * scale;
          const ry = stY + stH - 22;
          sctx.strokeStyle = col;
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.moveTo(baseLineX, ry - 5); sctx.lineTo(baseLineX, ry + 5);
          sctx.moveTo(baseLineX, ry); sctx.lineTo(tipX, ry);
          sctx.moveTo(tipX, ry - 5); sctx.lineTo(tipX, ry + 5);
          sctx.stroke();
          sctx.fillStyle = col;
          sctx.font = '11px Consolas, monospace';
          sctx.textAlign = 'center';
          sctx.fillText(m.totalLength + 'u', (baseLineX + tipX) / 2, ry - 8);
          sctx.textAlign = 'left';
          sctx.restore();

          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.ammoName, x0 + 20, stY + stH + 32);

          sctx.fillStyle = '#8EA0BA';
          sctx.font = '12px "Microsoft YaHei", sans-serif';
          // 简单折行绘制说明
          const note = m.designNote;
          const mid = Math.ceil(note.length / 2);
          sctx.fillText(note.slice(0, note.length > 26 ? note.indexOf('＋', Math.max(4, mid - 8)) + 1 || mid : note.length), x0 + 20, stY + stH + 58);
          if (note.length > 26) {
            const cut = note.indexOf('＋', Math.max(4, mid - 8)) + 1 || mid;
            sctx.fillText(note.slice(cut), x0 + 20, stY + stH + 80);
          }

          const rows = [
            ['伤害 / 穿深', spec.damage + ' / ' + spec.penetration],
            ['弹速 / 极限射程', spec.muzzleVelocity + ' 格/s · ' + (spec.muzzleVelocity * spec.maxFlightTime).toFixed(0) + ' 格'],
            ['最大外径', 'Ø ' + (m.maxRadius * 2).toFixed(1) + ' 母版单位'],
          ];
          rows.forEach(([k, v], idx) => {
            const ry2 = stY + stH + 114 + idx * 26;
            sctx.fillStyle = '#64748B';
            sctx.font = '13px "Microsoft YaHei", sans-serif';
            sctx.fillText(k, x0 + 20, ry2);
            sctx.fillStyle = '#E2E8F0';
            sctx.font = '13px Consolas, "Microsoft YaHei", monospace';
            sctx.fillText(v, x0 + 128, ry2);
          });
        });

        // 下排标题
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
        sctx.fillText('飞行弹丸与曳光尾迹（左：放大鉴赏 · 右：40px/格 实机比例示意）', 40, 762);

        ids.forEach((id, i) => {
          const fm = FLIGHT_MODELS[id];
          const spec = WEAPON_CATALOG[id];
          const col = PROJECTILE_TRACER_COLORS[id];
          const x0 = startX + i * (cardW + gap), y0 = 786, cardH = 486;

          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath(); sctx.roundRect(x0, y0, cardW, cardH, 12); sctx.fill(); sctx.stroke();
          sctx.fillStyle = col;
          sctx.beginPath(); sctx.roundRect(x0, y0, cardW, 4, [12, 12, 0, 0]); sctx.fill();

          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 19px "Microsoft YaHei", sans-serif';
          sctx.fillText(fm.name, x0 + 20, y0 + 36);
          sctx.fillStyle = col;
          sctx.font = '11px Consolas, monospace';
          sctx.fillText('TRACER ' + fm.tracerColor.toUpperCase(), x0 + 20, y0 + 57);

          // 放大舞台
          const stX = x0 + 18, stY = y0 + 72, stW = cardW - 36, stH = 175;
          sctx.fillStyle = '#0E1A2E';
          sctx.beginPath(); sctx.roundRect(stX, stY, stW, stH, 8); sctx.fill();
          sctx.save();
          sctx.beginPath(); sctx.roundRect(stX, stY, stW, stH, 8); sctx.clip();
          paintProjectileFlight(sctx, id, { centerX: stX + stW * 0.78, centerY: stY + stH / 2, scale: 2.0, rotation: 0 });
          sctx.restore();

          // 实机比例舞台（1 格 = 40px 用 22px 屏幕像素等比缩小展示或原尺寸小框）
          const gY = stY + stH + 18;
          sctx.fillStyle = '#0E1A2E';
          sctx.beginPath(); sctx.roundRect(stX, gY, stW, 130, 8); sctx.fill();
          sctx.save();
          sctx.beginPath(); sctx.roundRect(stX, gY, stW, 130, 8); sctx.clip();
          // 画真实比例弹道格线（40px 一格缩到 0.62 倍显示为“等效 40px/格”示意）——直接按原 40px/格 绘制一小块 8 格宽区域
          const realScale = recommendedFlightScale(40) * (1 / 0.62);
          sctx.strokeStyle = 'rgba(96,165,250,0.1)';
          for (let gx = stX; gx < stX + stW; gx += 40 * 0.62) { sctx.beginPath(); sctx.moveTo(gx, gY); sctx.lineTo(gx, gY + 130); sctx.stroke(); }
          // 靶墙示意
          sctx.fillStyle = '#16243B';
          sctx.fillRect(stX + stW - 48, gY + 10, 28, 110);
          sctx.strokeStyle = 'rgba(56,189,248,0.4)';
          sctx.strokeRect(stX + stW - 48, gY + 10, 28, 110);
          paintProjectileFlight(sctx, id, {
            centerX: stX + stW * 0.48,
            centerY: gY + 65,
            scale: realScale,
            rotation: 0,
          });
          sctx.fillStyle = '#64748B';
          sctx.font = '11px "Microsoft YaHei", sans-serif';
          sctx.fillText('实机等比（初速 ' + spec.muzzleVelocity + ' 格/s · 最小格距 40px/格 折算）', stX + 10, gY + 120);
          sctx.restore();

          const infoY = gY + 160;
          const rows = [
            ['碰撞参考半径', fm.collisionRadius + ' 母版单位'],
            ['弹体长度', (fm.noseLocalX - fm.tailLocalX) + ' 母版单位'],
            ['推荐游戏缩放', recommendedFlightScale(40).toFixed(2) + ' px/u (@40px/格)'],
            ['直线极限距离', (spec.muzzleVelocity * spec.maxFlightTime).toFixed(0) + ' 格（撞墙即销毁）'],
          ];
          rows.forEach(([k, v], idx) => {
            const ry2 = infoY + idx * 28;
            sctx.fillStyle = '#64748B';
            sctx.font = '13px "Microsoft YaHei", sans-serif';
            sctx.fillText(k, x0 + 20, ry2);
            sctx.fillStyle = '#E2E8F0';
            sctx.font = '13px Consolas, "Microsoft YaHei", monospace';
            sctx.fillText(v, x0 + 132, ry2);
          });
        });

        return {
          roundSprites,
          flightSprites,
          roundAtlas: toDataUrl(roundAtlas),
          flightAtlas: toDataUrl(flightAtlas),
          sheet: toDataUrl(sheet),
          roundFrames,
          flightFrames,
          roundChecks,
          flightChecks,
          meta: {
            roundOriginPx: { x: ROUND_MASTER_ORIGIN[0] * 2, y: ROUND_MASTER_ORIGIN[1] * 2 },
            flightAnchorPx: { x: FLIGHT_MASTER_ANCHOR[0] * 2, y: FLIGHT_MASTER_ANCHOR[1] * 2 },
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
      console.log(`[bake-projectiles] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const id of Object.keys(data.roundSprites)) savePng(`round-${id}.png`, data.roundSprites[id]);
    for (const id of Object.keys(data.flightSprites)) savePng(`flight-${id}.png`, data.flightSprites[id]);
    savePng('round-atlas.png', data.roundAtlas);
    savePng('flight-atlas.png', data.flightAtlas);
    savePng('projectile-sheet.png', data.sheet);

    const roundJson = {
      meta: {
        image: 'round-atlas.png',
        format: 'RGBA',
        size: { w: 512, h: 512 },
        frameSize: 256,
        scale: 2,
        masterSize: 128,
        origin: data.meta.roundOriginPx,
        originDescription: '弹底端面中心在精灵中的像素位置；弹体水平轴线 y = 128',
        facing: '+X (right, rotation = 0)',
        view: 'side-profile (side view for ammo UI)',
      },
      frames: data.roundFrames,
    };
    const flightJson = {
      meta: {
        image: 'flight-atlas.png',
        format: 'RGBA',
        size: { w: 512, h: 256 },
        frameWidth: 256,
        frameHeight: 128,
        scale: 2,
        masterSize: { w: 128, h: 64 },
        anchor: data.meta.flightAnchorPx,
        anchorDescription: '弹体质心/碰撞中心在精灵中的像素位置（旋转与绘制对齐用此锚点，不是画布几何中心）',
        facing: '+X (direction of flight, rotation = atan2(vy, vx))',
        straightLineOnly: true,
      },
      frames: data.flightFrames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'round-atlas.json'), JSON.stringify(roundJson, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(OUT_DIR, 'flight-atlas.json'), JSON.stringify(flightJson, null, 2) + '\n', 'utf8');
    console.log('[bake-projectiles] round-atlas.json & flight-atlas.json');

    let failed = false;
    for (const c of [...data.roundChecks, ...data.flightChecks]) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const limitX = c.kind === 'flight' ? 250 : 250;
      const limitY = c.kind === 'flight' ? 122 : 250;
      const inside = c.bounds.minX >= 4 && c.bounds.minY >= 4 && c.bounds.maxX <= limitX && c.bounds.maxY <= limitY;
      const nonEmpty = c.opaqueCount > 300;
      const ok = cornersOk && inside && nonEmpty;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.kind} ${c.id}: corners=${cornersOk} inside=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] px=${c.opaqueCount} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }

    if (failed) throw new Error('部分炮弹像素自检未通过');
    console.log('[bake-projectiles] 全部导出与自检通过 →', OUT_DIR);
  } finally {
    if (cdp) cdp.close();
    browser.kill('SIGKILL');
    await vite.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // 忽略临时目录清理延迟
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
