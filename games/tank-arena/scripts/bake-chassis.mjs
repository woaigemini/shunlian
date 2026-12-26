/**
 * 底盘建模与贴图烘焙脚本
 *
 * 用法：node scripts/bake-chassis.mjs
 *
 * 流程：
 * 1. 在进程内启动 Vite 开发服务器（随机可用端口，结束后自动关闭）
 * 2. 启动无头 Chrome / Edge，通过 CDP 连接页面
 * 3. 调用 src/chassis 的 renderChassisCanvas 渲染：
 *    - 4 张独立 256×256 透明底 PNG（各自动力峰、装甲层 0）
 *    - 512×512 2×2 图集 chassis-atlas.png
 *    - 带标注的展示总图 chassis-sheet.png
 * 4. 生成 chassis-atlas.json（帧矩形、锚点、核心与武器接口坐标等）
 * 5. 在页面内做像素自检（四角透明、核心白点、峰值/谷底光环对比）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'chassis');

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
  console.log(`[bake] Vite dev server: ${baseUrl}`);

  // 2. 启动无头浏览器
  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chassis-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/chassis-preview.html` });

    // 等待预览页卡片渲染完成
    for (let i = 0; i < 100; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `document.querySelectorAll('.chassis-card').length`,
        returnByValue: true,
      });
      if (check.result?.value === 4) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    // 3. 在浏览器中渲染全部产物并做像素自检
    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const mod = await import('/src/chassis/index.ts');
        const { CHASSIS_ORDER, CHASSIS_MODELS, CHASSIS_TEXTURE_META, renderChassisCanvas, renderTurretPlatformCanvas, corePower, coreResonance, localToTexture } = mod;

        const spriteSize = CHASSIS_TEXTURE_META.pixels; // 256
        const ids = [...CHASSIS_ORDER];

        function toDataUrl(canvas) {
          return canvas.toDataURL('image/png');
        }

        // 独立贴图（峰值核心、装甲层 0）
        const sprites = {};
        const checks = [];
        for (const id of ids) {
          const canvas = renderChassisCanvas(id, { pixelSize: spriteSize });
          sprites[id] = toDataUrl(canvas);

          const ctx = canvas.getContext('2d');
          const corners = [
            ctx.getImageData(0, 0, 1, 1).data[3],
            ctx.getImageData(spriteSize - 1, 0, 1, 1).data[3],
            ctx.getImageData(0, spriteSize - 1, 1, 1).data[3],
            ctx.getImageData(spriteSize - 1, spriteSize - 1, 1, 1).data[3],
          ];

          // 非透明像素包围盒
          const img = ctx.getImageData(0, 0, spriteSize, spriteSize).data;
          let minX = spriteSize, minY = spriteSize, maxX = -1, maxY = -1;
          for (let y = 0; y < spriteSize; y++) {
            for (let x = 0; x < spriteSize; x++) {
              if (img[(y * spriteSize + x) * 4 + 3] > 0) {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
              }
            }
          }

          // 核心白热中心亮度（核心中心点必须为纯白高热核心）
          const model = CHASSIS_MODELS[id];
          const cPos = localToTexture([model.core.x, model.core.y], spriteSize);
          const cp = ctx.getImageData(Math.round(cPos.x), Math.round(cPos.y), 1, 1).data;

          checks.push({
            id,
            cornerAlpha: corners,
            bounds: { minX, minY, maxX, maxY },
            corePixel: [cp[0], cp[1], cp[2], cp[3]],
            coreDiameter: model.core.diameter,
            coreDiameterExpected: mod.coreDiameterForSpec(model.peak.x),
            interfaceCount: model.interfaces.length,
            mainDiameter: model.interfaces[0].diameter,
            subDiameter: model.interfaces[1] ? model.interfaces[1].diameter : null,
          });
        }

        // 转动平台独立图层（透明底，与底盘同锚点；可绕平台中心单独旋转）
        const platformSprites = {};
        const platformChecks = [];
        for (const id of ids) {
          const pc = renderTurretPlatformCanvas(id, { pixelSize: spriteSize });
          platformSprites[id] = toDataUrl(pc);
          const pctx = pc.getContext('2d');
          const pCorners = [
            pctx.getImageData(0, 0, 1, 1).data[3],
            pctx.getImageData(spriteSize - 1, 0, 1, 1).data[3],
            pctx.getImageData(0, spriteSize - 1, 1, 1).data[3],
            pctx.getImageData(spriteSize - 1, spriteSize - 1, 1, 1).data[3],
          ];
          const pm = CHASSIS_MODELS[id];
          const pPos = localToTexture([pm.platform.x, pm.platform.y], spriteSize);
          const centerPx = pctx.getImageData(Math.round(pPos.x), Math.round(pPos.y), 1, 1).data;
          const pr = renderTurretPlatformCanvas(id, { pixelSize: spriteSize, platformRotation: 0.8 });
          const d0 = pctx.getImageData(0, 0, spriteSize, spriteSize).data;
          const d1 = pr.getContext('2d').getImageData(0, 0, spriteSize, spriteSize).data;
          let rotDiff = 0;
          for (let k = 0; k < d0.length; k += 4) {
            if (Math.abs(d0[k] - d1[k]) > 18 || Math.abs(d0[k + 1] - d1[k + 1]) > 18 || Math.abs(d0[k + 3] - d1[k + 3]) > 18) rotDiff++;
          }
          platformChecks.push({ id, cornerAlpha: pCorners, centerAlpha: centerPx[3], rotDiffPixels: rotDiff });
        }

        // 峰值 vs 谷底 光环共振对比（检查 halo 环带处的平均亮度）
        const troughCheck = [];
        for (const id of ids) {
          const model = CHASSIS_MODELS[id];
          // 取第 1、2 峰之间谷底（约 0.218）作为弱共振参照
          const troughX = 0.218;
          const peakC = renderChassisCanvas(id, { pixelSize: spriteSize });
          const troughC = renderChassisCanvas(id, { pixelSize: spriteSize, coreSpec: troughX });
          function haloBrightness(canvas, coreLocalX) {
            const ctx = canvas.getContext('2d');
            const cx = 128 + coreLocalX * 2;
            const cy = 128;
            const haloR = (model.core.diameter / 2 + 4.8) * 2;
            let sum = 0, count = 0;
            // 采样光环段中心方向（90°, 180°, 270°；0° 朝向车体中心的转动平台，可能被平台部分覆盖）
            for (const deg of [90, 180, 270]) {
              const a = deg * Math.PI / 180;
              for (let dr = -3; dr <= 3; dr += 0.5) {
                const x = Math.round(cx + (haloR + dr) * Math.cos(a));
                const y = Math.round(cy + (haloR + dr) * Math.sin(a));
                const d = ctx.getImageData(x, y, 1, 1).data;
                // 用与强调色的接近度 / 饱和度衡量光环强度：取 max-min 与亮度之和
                const mx = Math.max(d[0], d[1], d[2]);
                const mn = Math.min(d[0], d[1], d[2]);
                sum += (mx - mn) + mx * 0.25;
                count++;
              }
            }
            return count ? sum / count : 0;
          }
          const pBright = haloBrightness(peakC, model.core.x);
          const tBright = haloBrightness(troughC, model.core.x);
          troughCheck.push({
            id,
            peakResonance: coreResonance(model.peak.x),
            troughResonance: coreResonance(troughX),
            peakHaloScore: Number(pBright.toFixed(2)),
            troughHaloScore: Number(tBright.toFixed(2)),
            powerPeak: Number(corePower(model.peak.x).toFixed(4)),
          });
        }

        // 轮胎/车轮/履带转动像素差检测（改变 wheelRotation 后必须产生明显像素变化）
        const motionChecks = [];
        for (const id of ids) {
          const c0 = renderChassisCanvas(id, { pixelSize: spriteSize, wheelRotation: 0 });
          const c1 = renderChassisCanvas(id, { pixelSize: spriteSize, wheelRotation: 0.95 });
          const d0 = c0.getContext("2d").getImageData(0, 0, spriteSize, spriteSize).data;
          const d1 = c1.getContext("2d").getImageData(0, 0, spriteSize, spriteSize).data;
          let diff = 0;
          for (let k = 0; k < d0.length; k += 4) {
            if (Math.abs(d0[k] - d1[k]) > 18 || Math.abs(d0[k+1] - d1[k+1]) > 18 || Math.abs(d0[k+3] - d1[k+3]) > 18) diff++;
          }
          // 接口法兰中心在转动前后保持不变（证明接口属于底盘而非旋转件）
          const m = CHASSIS_MODELS[id];
          const pos = localToTexture([m.interfaces[0].x, m.interfaces[0].y], spriteSize);
          const px0 = c0.getContext("2d").getImageData(Math.round(pos.x), Math.round(pos.y), 1, 1).data;
          const px1 = c1.getContext("2d").getImageData(Math.round(pos.x), Math.round(pos.y), 1, 1).data;
          const centerSame = px0[0] === px1[0] && px0[1] === px1[1] && px0[2] === px1[2];
          motionChecks.push({ id, diffPixels: diff, mountCenterStable: centerSame });
        }

        // 2×2 图集（512×512，顺序：左上装甲车、右上轻坦、左下中坦、右下重坦）
        const atlas = document.createElement('canvas');
        atlas.width = spriteSize * 2;
        atlas.height = spriteSize * 2;
        const actx = atlas.getContext('2d');
        const frames = {};
        ids.forEach((id, i) => {
          const col = i % 2;
          const row = Math.floor(i / 2);
          const fx = col * spriteSize;
          const fy = row * spriteSize;
          const sprite = renderChassisCanvas(id, { pixelSize: spriteSize });
          actx.drawImage(sprite, fx, fy);
          const m = CHASSIS_MODELS[id];
          const corePx = localToTexture([m.core.x, m.core.y], spriteSize);
          const mountPx = localToTexture([m.mount.x, m.mount.y], spriteSize);
          frames[id] = {
            file: id + '.png',
            name: m.name,
            nameEn: m.nameEn,
            accent: m.accent,
            size: { length: m.size.length, width: m.size.width },
            coreSpec: m.peak.x,
            armorLevel: 0,
            peak: { peakIndex: m.peak.peakIndex, power: m.peak.power },
            frame: { x: fx, y: fy, w: spriteSize, h: spriteSize },
            anchor: { x: spriteSize / 2, y: spriteSize / 2 },
            anchorNorm: { x: 0.5, y: 0.5 },
            rotated: false,
            trimmed: false,
            core: {
              x: corePx.x,
              y: corePx.y,
              localX: m.core.x,
              localY: m.core.y,
              offsetX: m.core.x * CHASSIS_TEXTURE_META.scale,
              offsetY: m.core.y * CHASSIS_TEXTURE_META.scale,
              diameter: m.core.diameter,
              diameterPx: m.core.diameter * CHASSIS_TEXTURE_META.scale,
            },
            mount: {
              x: mountPx.x,
              y: mountPx.y,
              localX: m.mount.x,
              localY: m.mount.y,
              offsetX: m.mount.x * CHASSIS_TEXTURE_META.scale,
              offsetY: m.mount.y * CHASSIS_TEXTURE_META.scale,
              diameter: m.mount.diameter,
              diameterPx: m.mount.diameter * CHASSIS_TEXTURE_META.scale,
              bolts: m.interfaces[0].bolts,
            },
            interfaces: m.interfaces.map((itf) => {
              const p = localToTexture([itf.x, itf.y], spriteSize);
              return {
                slotIndex: itf.slotIndex,
                label: itf.label,
                interfaceSize: itf.interfaceSize,
                sizeScale: itf.sizeScale,
                x: p.x,
                y: p.y,
                localX: itf.x,
                localY: itf.y,
                offsetX: itf.x * CHASSIS_TEXTURE_META.scale,
                offsetY: itf.y * CHASSIS_TEXTURE_META.scale,
                diameter: itf.diameter,
                diameterPx: itf.diameter * CHASSIS_TEXTURE_META.scale,
                bolts: itf.bolts,
                armoredCollar: itf.armoredCollar,
              };
            }),
            platform: {
              layerSprite: id + '-platform.png',
              x: localToTexture([m.platform.x, m.platform.y], spriteSize).x,
              y: localToTexture([m.platform.x, m.platform.y], spriteSize).y,
              localX: m.platform.x,
              localY: m.platform.y,
              offsetX: m.platform.x * CHASSIS_TEXTURE_META.scale,
              offsetY: m.platform.y * CHASSIS_TEXTURE_META.scale,
              radius: m.platform.radius,
              radiusPx: m.platform.radius * CHASSIS_TEXTURE_META.scale,
              armoredRim: m.platform.armoredRim,
            },
          };
        });

        // 带标注的展示总图 chassis-sheet.png
        const sheet = document.createElement('canvas');
        sheet.width = 1720;
        sheet.height = 890;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        // 顶部标题栏
        sctx.fillStyle = '#38BDF8';
        sctx.fillRect(40, 36, 6, 28);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 24px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('四底盘建模与贴图 · PRECISION SANDBOX', 60, 58);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '14px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('正交俯视 · 母版 128×128 · 精灵 256×256 @2× RGBA · 锚点 (128,128) · 车头 +X · 武器与底盘分离', 60, 86);
        sctx.textAlign = 'right';
        sctx.fillStyle = '#60A5FA';
        sctx.fillText('CHASSIS ATLAS 512×512 · ARMOR LV.0 · PEAK CORE', sheet.width - 40, 58);
        sctx.textAlign = 'left';

        const cardW = 400;
        const cardH = 500;
        const gap = 16;
        const startX = 40;
        const startY = 112;

        ids.forEach((id, i) => {
          const m = CHASSIS_MODELS[id];
          const x0 = startX + i * (cardW + gap);
          const y0 = startY;

          // 卡片底
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW, cardH, 12);
          sctx.fill();
          sctx.stroke();

          // 顶部色条与标题
          sctx.fillStyle = m.accent;
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW, 4, [12, 12, 0, 0]);
          sctx.fill();

          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(m.name, x0 + 22, y0 + 40);
          sctx.fillStyle = m.accent;
          sctx.font = 'bold 12px sans-serif';
          sctx.textAlign = 'right';
          sctx.fillText('PEAK 0' + m.peak.peakIndex, x0 + cardW - 22, y0 + 38);
          sctx.textAlign = 'left';
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '13px sans-serif';
          sctx.fillText(m.nameEn.toUpperCase() + ' · ' + m.accent, x0 + 22, y0 + 62);

          // 舞台
          const stageX = x0 + 20;
          const stageY = y0 + 80;
          const stageW = cardW - 40;
          const stageH = 290;
          sctx.fillStyle = '#0E1A2E';
          sctx.beginPath();
          sctx.roundRect(stageX, stageY, stageW, stageH, 8);
          sctx.fill();

          sctx.save();
          sctx.beginPath();
          sctx.roundRect(stageX, stageY, stageW, stageH, 8);
          sctx.clip();

          // 网格
          sctx.strokeStyle = 'rgba(96, 165, 250, 0.08)';
          sctx.lineWidth = 1;
          for (let gx = stageX; gx <= stageX + stageW; gx += 20) {
            sctx.beginPath(); sctx.moveTo(gx, stageY); sctx.lineTo(gx, stageY + stageH); sctx.stroke();
          }
          for (let gy = stageY; gy <= stageY + stageH; gy += 20) {
            sctx.beginPath(); sctx.moveTo(stageX, gy); sctx.lineTo(stageX + stageW, gy); sctx.stroke();
          }

          // 中心参考环
          const ccx = stageX + stageW / 2;
          const ccy = stageY + stageH / 2;
          sctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
          for (const r of [64, 128]) {
            sctx.beginPath(); sctx.arc(ccx, ccy, r, 0, Math.PI * 2); sctx.stroke();
          }
          // 十字线
          sctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
          sctx.beginPath();
          sctx.moveTo(ccx - stageW / 2, ccy); sctx.lineTo(ccx + stageW / 2, ccy);
          sctx.moveTo(ccx, ccy - stageH / 2); sctx.lineTo(ccx, ccy + stageH / 2);
          sctx.stroke();

          const sprite = renderChassisCanvas(id, { pixelSize: spriteSize });
          sctx.drawImage(sprite, ccx - 128, ccy - 128, 256, 256);

          // 核心与接口位置标记（虚线细环）
          sctx.setLineDash([3, 3]);
          sctx.strokeStyle = 'rgba(255,255,255,0.5)';
          sctx.lineWidth = 1;
          sctx.beginPath();
          sctx.arc(ccx + m.core.x * 2, ccy + m.core.y * 2, m.core.diameter, 0, Math.PI * 2);
          sctx.stroke();
          for (const itf of m.interfaces) {
            sctx.strokeStyle = itf.slotIndex === 0 ? m.accent : '#CBD5E1';
            sctx.beginPath();
            sctx.arc(ccx + itf.x * 2, ccy + itf.y * 2, itf.diameter, 0, Math.PI * 2);
            sctx.stroke();
          }
          sctx.setLineDash([]);

          sctx.restore();

          // 舞台标注
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '11px monospace';
          sctx.fillText('+X →', stageX + 10, stageY + 18);
          sctx.textAlign = 'right';
          sctx.fillText('CORE / TURRET INTERFACE', stageX + stageW - 10, stageY + 18);
          sctx.textAlign = 'left';

          // 参数区
          const rows = [
            ['甲板尺寸', m.size.length + ' × ' + m.size.width + '（修长车体）'],
            ['核心直径', 'Ø ' + m.core.diameter.toFixed(1) + ' px (D = 13+15x)'],
            ['炮台接口', m.interfaces.length === 1 ? '1× 主大接口 Ø' + m.interfaces[0].diameter.toFixed(1) + '（' + m.interfaces[0].bolts + ' 螺栓）' : '2× 主Ø' + m.interfaces[0].diameter + ' / 副Ø' + m.interfaces[1].diameter.toFixed(1) + '（0.72×）'],
            ['转动平台', 'Ø ' + (m.platform.radius * 2).toFixed(1) + ' · 中心(' + m.platform.x.toFixed(1) + ', ' + m.platform.y.toFixed(1) + ')' + (m.platform.armoredRim ? ' · 叠甲护环' : '')],
          ];
          rows.forEach(([k, v], idx) => {
            const ry = stageY + stageH + 30 + idx * 28;
            sctx.fillStyle = '#64748B';
            sctx.font = '13px "Microsoft YaHei", sans-serif';
            sctx.fillText(k, x0 + 22, ry);
            sctx.fillStyle = '#E2E8F0';
            sctx.font = '13px Consolas, monospace';
            sctx.fillText(v, x0 + 102, ry);
          });
        });

        // 底部：轮胎 / 主动轮转动相位放大条（精确裁剪车轮或履带端部主动轮区域）
        sctx.fillStyle = '#0B1424';
        sctx.strokeStyle = '#1B2940';
        sctx.beginPath(); sctx.roundRect(40, 644, 1640, 224, 12); sctx.fill(); sctx.stroke();
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 17px "Microsoft YaHei", sans-serif';
        sctx.fillText('轮胎与主动轮转动相位对照 · 仅改变 wheelRotation，车体与炮台座圈保持不动（局部放大特写）', 62, 676);
        const phases = [0, 0.55, 1.1, 1.65];
        const colX = [62, 468, 874, 1280];
        const crops = {
          'armored-car': [128, 58, 62, 54],
          'light-tank': [20, 52, 60, 52],
          'medium-tank': [4, 34, 62, 54],
          'heavy-tank': [2, 26, 62, 54],
        };
        ids.forEach((id, ci) => {
          const m = CHASSIS_MODELS[id];
          const xBase = colX[ci];
          sctx.fillStyle = m.accent;
          sctx.font = 'bold 13px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.name + (id === 'armored-car' ? '（前轮特写）' : '（尾部主动轮+履带特写）'), xBase, 702);
          const [sx, sy, sw, sh] = crops[id];
          phases.forEach((ph, pi) => {
            const sp = renderChassisCanvas(id, { pixelSize: 256, wheelRotation: ph });
            const bx = xBase + pi * 100;
            const by = 712;
            sctx.fillStyle = '#0E1A2E';
            sctx.strokeStyle = '#1B2940';
            sctx.lineWidth = 1;
            sctx.fillRect(bx, by, 94, 102);
            sctx.strokeRect(bx, by, 94, 102);
            const drawW = 90;
            const drawH = 90 * (sh / sw);
            sctx.drawImage(sp, sx, sy, sw, sh, bx + 2, by + 5 + (78 - drawH) / 2, drawW, drawH);
            sctx.fillStyle = '#94A3B8';
            sctx.font = '10px Consolas, monospace';
            sctx.fillText('θ=' + ph.toFixed(2), bx + 5, by + 96);
          });
        });

        return {
          sprites,
          platformSprites,
          atlas: toDataUrl(atlas),
          sheet: toDataUrl(sheet),
          frames,
          checks,
          platformChecks,
          troughCheck,
          motionChecks,
          meta: CHASSIS_TEXTURE_META,
        };
      })()`,
    });

    if (evalResult.exceptionDetails) {
      throw new Error('页面渲染异常: ' + JSON.stringify(evalResult.exceptionDetails));
    }
    const data = evalResult.result.value;

    // 4. 写盘
    const savePng = (name, dataUrl) => {
      const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
      const buf = Buffer.from(b64, 'base64');
      fs.writeFileSync(path.join(OUT_DIR, name), buf);
      console.log(`[bake] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
      return buf.length;
    };

    for (const id of Object.keys(data.sprites)) {
      savePng(`${id}.png`, data.sprites[id]);
    }
    for (const id of Object.keys(data.platformSprites)) {
      savePng(`${id}-platform.png`, data.platformSprites[id]);
    }
    savePng('chassis-atlas.png', data.atlas);
    savePng('chassis-sheet.png', data.sheet);

    const atlasJson = {
      meta: {
        image: 'chassis-atlas.png',
        format: 'RGBA',
        size: { w: data.meta.pixels * 2, h: data.meta.pixels * 2 },
        scale: data.meta.scale,
        masterSize: data.meta.masterSize,
        frameSize: data.meta.pixels,
        anchor: { x: data.meta.pixels / 2, y: data.meta.pixels / 2 },
        anchorMaster: data.meta.anchor,
        facing: '+X (right, rotation = 0)',
        bakedCoreSpec: 'each chassis peak x',
        bakedArmorLevel: 0,
        bakedMountType: 'universal',
        turretInterfaceRule: '装甲车/轻坦 1 主大接口；中坦/重坦 主大接口(sizeScale=1, 左-Y) + 副小接口(sizeScale=0.72, 右+Y) 紧凑共用同一块转动平台',
        platformLayerRule: '转动平台为独立图层：<id>-platform.png 与底盘同锚点，可绕 platform 中心单独旋转；车体层用 paintChassis(includePlatform:false)',
      },
      frames: data.frames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'chassis-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake] chassis-atlas.json');

    // 5. 像素自检报告
    let failed = false;
    for (const c of data.checks) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const coreWhite = c.corePixel[0] > 245 && c.corePixel[1] > 245 && c.corePixel[2] > 245 && c.corePixel[3] === 255;
      const diameterOk = Math.abs(c.coreDiameter - c.coreDiameterExpected) < 1e-9;
      const ok = cornersOk && coreWhite && diameterOk;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.id}: cornersTransparent=${cornersOk} coreWhite=${coreWhite} coreD=${c.coreDiameter.toFixed(2)} bounds=[${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }
    for (const t of data.troughCheck) {
      const ok = t.peakResonance > t.troughResonance && t.peakHaloScore > t.troughHaloScore;
      if (!ok) failed = true;
      console.log(
        `[check] halo ${t.id}: peak(res=${t.peakResonance.toFixed(3)}, score=${t.peakHaloScore}) vs trough(res=${t.troughResonance.toFixed(3)}, score=${t.troughHaloScore}) => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }

    for (const mc of data.motionChecks) {
      const c = data.checks.find((x) => x.id === mc.id);
      const countOk = c.interfaceCount === (mc.id === "medium-tank" || mc.id === "heavy-tank" ? 2 : 1);
      const ratioOk = c.subDiameter === null || Math.abs(c.subDiameter / c.mainDiameter - 0.72) < 1e-9;
      const motionOk = mc.diffPixels > 120 && mc.mountCenterStable;
      if (!countOk || !ratioOk || !motionOk) failed = true;
      console.log(
        `[check] mech ${mc.id}: slotCount=${c.interfaceCount} ratioOk=${ratioOk} motionDiffPx=${mc.diffPixels} mountCenterStable=${mc.mountCenterStable} => ${countOk && ratioOk && motionOk ? "PASS" : "FAIL"}`,
      );
    }
    for (const pc of data.platformChecks) {
      const cornersOk = pc.cornerAlpha.every((a) => a === 0);
      const centerOk = pc.centerAlpha > 200;
      const rotOk = pc.rotDiffPixels > 400;
      if (!cornersOk || !centerOk || !rotOk) failed = true;
      console.log(
        `[check] platform ${pc.id}: cornersTransparent=${cornersOk} centerOpaque=${centerOk} rotDiffPx=${pc.rotDiffPixels} => ${cornersOk && centerOk && rotOk ? 'PASS' : 'FAIL'}`,
      );
    }

    if (failed) {
      process.exitCode = 1;
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake] 全部导出与自检通过 →', OUT_DIR);
  } finally {
    if (cdp) cdp.close();
    browser.kill('SIGKILL');
    await vite.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // Windows 下浏览器进程退出可能稍有延迟，临时目录可留待系统清理
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
