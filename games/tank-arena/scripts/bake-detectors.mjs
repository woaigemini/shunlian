/**
 * 炮台转盘探测器美术贴图烘焙脚本
 *
 * 用法：npm run bake:detectors （或 node scripts/bake-detectors.mjs）
 *
 * 产物目录：public/assets/detectors/
 * - detector-infrared.png（256×256 RGBA：红外探测器精灵，锚点 (128,128) = 安装中心）
 * - detector-radar.png（256×256 RGBA：雷达探测器精灵，锚点 (128,128) = 安装中心）
 * - detectors-atlas.png（512×256，2 列 × 1 行图集）
 * - detectors-atlas.json（帧矩形、锚点、器件外接 / 回转半径、四类底盘转盘安装位置与探测器规格）
 * - detectors-sheet.png（1600×1000 总图：双器件对照 + 四类底盘转盘安装展示）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'detectors');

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
  console.log(`[bake-detectors] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'detector-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/detector-preview.html` });

    for (let i = 0; i < 100; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `Boolean(window.__detectorPreviewReady)`,
        returnByValue: true,
      });
      if (check.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const art = await import('/src/detectorArt/index.ts');
        const chassisTex = await import('/src/chassis/chassisTexture.ts');
        const chassisModel = await import('/src/chassis/chassisModel.ts');
        const detectorMod = await import('/src/turret/detector.ts');
        const {
          DETECTOR_ART_MASTER_SIZE, DETECTOR_ART_ANCHOR, DETECTOR_ART_TEXTURE_SIZE, DETECTOR_ART_TEXTURE_SCALE,
          DETECTOR_ART_PALETTE, DETECTOR_ART_MODELS, DETECTOR_ART_ORDER, detectorPlatformMount,
          paintDetector, paintDetectorOnPlatform, renderDetectorCanvas, localToDetectorTexture,
        } = art;
        const { paintChassis, paintTurretPlatform } = chassisTex;
        const { CHASSIS_MODELS, CHASSIS_ORDER } = chassisModel;
        const { INFRARED_DETECTOR_SPEC, RADAR_DETECTOR_SPEC } = detectorMod;

        const S = DETECTOR_ART_TEXTURE_SIZE; // 256
        const scale = DETECTOR_ART_TEXTURE_SCALE; // 4
        const toDataUrl = (c) => c.toDataURL('image/png');

        const sprites = {};
        const checks = [];
        const images = {};
        for (const kind of DETECTOR_ART_ORDER) {
          const canvas = renderDetectorCanvas(kind, { pixelSize: S });
          sprites[kind] = toDataUrl(canvas);
          const data = canvas.getContext('2d').getImageData(0, 0, S, S).data;
          images[kind] = data;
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
          checks.push({ key: kind, cornerAlpha, bounds: { minX, minY, maxX, maxY }, opaque });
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

        // 2 列 × 1 行图集
        const cols = 2;
        const atlas = document.createElement('canvas');
        atlas.width = S * cols;
        atlas.height = S;
        const actx = atlas.getContext('2d');
        const anchorPx = localToDetectorTexture([0, 0], S);
        const frames = {};
        DETECTOR_ART_ORDER.forEach((kind, i) => {
          const fx = i * S;
          const fy = 0;
          actx.drawImage(renderDetectorCanvas(kind, { pixelSize: S }), fx, fy);
          const model = DETECTOR_ART_MODELS[kind];
          frames[kind] = {
            file: 'detector-' + kind + '.png',
            kind,
            frame: { x: fx, y: fy, w: S, h: S },
            anchor: { x: anchorPx.x, y: anchorPx.y },
            anchorNorm: { x: anchorPx.x / S, y: anchorPx.y / S },
            rotated: false,
            trimmed: false,
            facing: '+X (right, rotation = 0)',
            shadowIncluded: true,
            accent: model.accent,
            footprint: model.footprint,
            footprintPx: {
              minX: localToDetectorTexture([model.footprint.minX, model.footprint.minY], S).x,
              minY: localToDetectorTexture([model.footprint.minX, model.footprint.minY], S).y,
              maxX: localToDetectorTexture([model.footprint.maxX, model.footprint.maxY], S).x,
              maxY: localToDetectorTexture([model.footprint.maxX, model.footprint.maxY], S).y,
            },
            sweptRadius: model.sweptRadius,
            sweptRadiusPx: model.sweptRadius * scale,
            platformMounts: Object.fromEntries(
              CHASSIS_ORDER.map((id) => {
                const m = detectorPlatformMount(id);
                return [
                  id,
                  {
                    platformCenter: { x: m.platformCenter[0], y: m.platformCenter[1] },
                    platformRadius: m.platformRadius,
                    rimExtra: m.rimExtra,
                    offset: { x: m.offset[0], y: m.offset[1] },
                    radiusFromPlatformCenter: m.radiusFromPlatformCenter,
                    innerEdgeRadius: m.innerEdgeRadius,
                    innerClearance: m.innerClearance,
                    offsetAtScale: { x: m.offset[0] * scale, y: m.offset[1] * scale },
                  },
                ];
              }),
            ),
          };
        });

        /* ───────────── 展示总图 detectors-sheet.png ───────────── */
        const sheet = document.createElement('canvas');
        sheet.width = 1600;
        sheet.height = 1000;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        sctx.fillStyle = '#FDBA74';
        sctx.fillRect(36, 30, 6, 30);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 25px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('炮台转盘探测器 · DETECTOR ARRAY', 56, 53);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '13px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('正交俯视 · 母版 64×64 · 锚点 (32,32) = 安装中心 · 与底盘母版 1:1 同尺度 · 精灵 256×256 @4× RGBA · 固定在炮台转盘正前方盘缘随转盘回转', 56, 80);
        sctx.textAlign = 'right';
        sctx.fillStyle = '#FDBA74';
        sctx.fillText('DETECTOR ATLAS 512×256 · RGBA', sheet.width - 36, 53);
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

        // 第一排：双器件对照
        const cardW = 752;
        const cardH = 430;
        const row1Y = 104;
        const irLines = [
          '质量 0.08 t · I_fac 1.00 · 功耗 0.010 PU · 接触记忆 0.5 s',
          '±' + INFRARED_DETECTOR_SPEC.halfAngleDeg + '° 扇区 · ' + INFRARED_DETECTOR_SPEC.range + ' 格 · 光速往复扫掠（跑来回）',
          '精确位置 + 目标朝向 / 方位角 · 不区分敌我（iff = unknown）',
        ];
        const radarLines = [
          '质量 0.20 t · I_fac 1.05 · 功耗 0.025 PU · 接触记忆 2.0 s',
          '360° 圆波 · ' + RADAR_DETECTOR_SPEC.range + ' 格 · ' + RADAR_DETECTOR_SPEC.pulseInterval.toFixed(1) + ' s 脉冲 · 光速膨胀',
          '极坐标量化圆点（' + RADAR_DETECTOR_SPEC.rangeStep + ' 格 / ' + RADAR_DETECTOR_SPEC.azimuthStepDeg + '°）· 带 IFF 敌我识别',
        ];
        [
          { kind: 'infrared', title: '红外探测器 · INFRARED SCANNER', lines: irLines, accent: DETECTOR_ART_PALETTE.irLens },
          { kind: 'radar', title: '雷达探测器 · RADAR ARRAY', lines: radarLines, accent: DETECTOR_ART_PALETTE.radarDish },
        ].forEach((item, i) => {
          const x0 = 36 + i * (cardW + 24);
          const y0 = row1Y;
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW, cardH, 12);
          sctx.fill();
          sctx.stroke();
          sctx.fillStyle = item.accent;
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW, 4, [12, 12, 0, 0]);
          sctx.fill();
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 21px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(item.title, x0 + 22, y0 + 38);

          const stX = x0 + 20;
          const stY = y0 + 54;
          const stW = cardW - 40;
          const stH = 276;
          drawStageBg(stX, stY, stW, stH, 26);
          const model = DETECTOR_ART_MODELS[item.kind];
          const cx = stX + stW * 0.5;
          const cy = stY + stH * 0.52;
          const sc = 6.0;
          // 辅助线
          sctx.save();
          sctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
          sctx.setLineDash([4, 4]);
          sctx.lineWidth = 1;
          sctx.strokeRect(cx + model.footprint.minX * sc, cy + model.footprint.minY * sc, (model.footprint.maxX - model.footprint.minX) * sc, (model.footprint.maxY - model.footprint.minY) * sc);
          sctx.setLineDash([]);
          sctx.strokeStyle = 'rgba(237, 243, 251, 0.55)';
          sctx.beginPath();
          sctx.moveTo(cx - 14, cy);
          sctx.lineTo(cx + 14, cy);
          sctx.moveTo(cx, cy - 14);
          sctx.lineTo(cx, cy + 14);
          sctx.stroke();
          if (item.kind === 'infrared') {
            const half = (INFRARED_DETECTOR_SPEC.halfAngleDeg * Math.PI) / 180;
            const len = 150;
            sctx.strokeStyle = 'rgba(255, 122, 47, 0.62)';
            sctx.lineWidth = 1.3;
            for (const s of [-1, 1]) {
              sctx.beginPath();
              sctx.moveTo(cx, cy);
              sctx.lineTo(cx + Math.cos(s * half) * len, cy + Math.sin(s * half) * len);
              sctx.stroke();
            }
            sctx.beginPath();
            sctx.arc(cx, cy, 134, -half, half);
            sctx.strokeStyle = 'rgba(255, 122, 47, 0.26)';
            sctx.stroke();
          } else {
            sctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
            sctx.lineWidth = 1.3;
            sctx.setLineDash([6, 5]);
            sctx.beginPath();
            sctx.arc(cx, cy, 150, 0, Math.PI * 2);
            sctx.stroke();
            sctx.setLineDash([]);
            for (const k of [0.55, 0.8]) {
              sctx.beginPath();
              sctx.arc(cx, cy, 150 * k, 0, Math.PI * 2);
              sctx.strokeStyle = 'rgba(34, 211, 238, 0.18)';
              sctx.stroke();
            }
          }
          sctx.restore();
          paintDetector(sctx, item.kind, { centerX: cx, centerY: cy, scale: sc, rotation: 0, glow: 0.95, shadow: true });
          sctx.fillStyle = '#64748B';
          sctx.font = '11px Consolas, monospace';
          sctx.fillText('ANCHOR (32,32) · FOOTPRINT ' + (model.footprint.maxX - model.footprint.minX).toFixed(1) + '×' + (model.footprint.maxY - model.footprint.minY).toFixed(1) + ' · SWEPT R ' + model.sweptRadius.toFixed(1), stX + 12, stY + 18);
          sctx.textAlign = 'right';
          sctx.fillStyle = item.accent;
          sctx.fillText(item.accent, stX + stW - 12, stY + 18);
          sctx.textAlign = 'left';

          sctx.font = '12.5px "Microsoft YaHei", "PingFang SC", sans-serif';
          item.lines.forEach((line, li) => {
            sctx.fillStyle = li === 2 ? item.accent : '#A9B8CE';
            sctx.fillText(line, x0 + 22, y0 + 358 + li * 21);
          });
        });

        // 第二排：四类底盘转盘安装
        const comps = [
          { chassis: 'armored-car', kind: 'infrared', angleDeg: 0 },
          { chassis: 'light-tank', kind: 'infrared', angleDeg: 35 },
          { chassis: 'medium-tank', kind: 'radar', angleDeg: 0 },
          { chassis: 'heavy-tank', kind: 'radar', angleDeg: 35 },
        ];
        const row2Y = 556;
        const compW = 370;
        const compH = 408;
        comps.forEach((comp, i) => {
          const x0 = 36 + i * (compW + 14);
          const y0 = row2Y;
          const cm = CHASSIS_MODELS[comp.chassis];
          const dm = DETECTOR_ART_MODELS[comp.kind];
          const accent = comp.kind === 'infrared' ? DETECTOR_ART_PALETTE.irLens : DETECTOR_ART_PALETTE.radarDish;
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.roundRect(x0, y0, compW, compH, 12);
          sctx.fill();
          sctx.stroke();
          sctx.fillStyle = accent;
          sctx.beginPath();
          sctx.roundRect(x0, y0, compW, 4, [12, 12, 0, 0]);
          sctx.fill();
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 17px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(cm.name + ' + ' + dm.name, x0 + 16, y0 + 34);
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '11.5px Consolas, "Microsoft YaHei", monospace';
          sctx.fillText('转盘朝向 ' + comp.angleDeg + '° · 探测器随转盘一起回转', x0 + 16, y0 + 53);

          const stX = x0 + 12;
          const stY = y0 + 64;
          const stW = compW - 24;
          const stH = 304;
          drawStageBg(stX, stY, stW, stH, 24);
          const cx = stX + stW / 2;
          const cy = stY + stH / 2;
          const sc = 1.95;
          const pr = (comp.angleDeg * Math.PI) / 180;
          paintChassis(sctx, comp.chassis, { centerX: cx, centerY: cy, scale: sc, rotation: 0, includePlatform: false });
          paintTurretPlatform(sctx, comp.chassis, { centerX: cx, centerY: cy, scale: sc, rotation: 0, platformRotation: pr });
          paintDetectorOnPlatform(sctx, comp.chassis, comp.kind, { centerX: cx, centerY: cy, scale: sc, rotation: 0, platformRotation: pr, glow: 0.95 });

          const mount = detectorPlatformMount(comp.chassis);
          sctx.fillStyle = '#64748B';
          sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
          sctx.fillText('平台 R=' + mount.platformRadius.toFixed(1) + ' · 锚点距中心 ' + mount.radiusFromPlatformCenter.toFixed(1) + ' · 接口净空 ' + mount.innerClearance.toFixed(2), x0 + 16, y0 + compH - 18);
        });

        return {
          sprites,
          atlas: toDataUrl(atlas),
          sheet: toDataUrl(sheet),
          frames,
          checks,
          diff: { infraredVsRadar: diffPixels(images.infrared, images.radar) },
          meta: {
            masterSize: DETECTOR_ART_MASTER_SIZE,
            anchor: { x: DETECTOR_ART_ANCHOR[0], y: DETECTOR_ART_ANCHOR[1] },
            frameSize: S,
            scale,
            pixels: S,
          },
          models: DETECTOR_ART_MODELS,
          specs: { infrared: INFRARED_DETECTOR_SPEC, radar: RADAR_DETECTOR_SPEC },
          mounts: Object.fromEntries(CHASSIS_ORDER.map((id) => [id, detectorPlatformMount(id)])),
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
      console.log(`[bake-detectors] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    savePng('detector-infrared.png', data.sprites.infrared);
    savePng('detector-radar.png', data.sprites.radar);
    savePng('detectors-atlas.png', data.atlas);
    savePng('detectors-sheet.png', data.sheet);

    const meta = data.meta;
    const atlasJson = {
      meta: {
        image: 'detectors-atlas.png',
        format: 'RGBA',
        size: { w: meta.frameSize * 2, h: meta.frameSize },
        masterSize: meta.masterSize,
        frameSize: meta.frameSize,
        scale: meta.scale,
        anchor: { x: meta.anchor.x * meta.scale, y: meta.anchor.y * meta.scale },
        anchorMaster: meta.anchor,
        anchorDescription: '探测器安装中心（回转枢轴）在精灵贴图中的像素位置；母版 64×64 的几何中心',
        facing: '+X (right, rotation = 0)',
        compose:
          '探测器固定在坦克共用炮台转盘正前方盘缘（转盘局部 +X 方向），随转盘一起回转；绘制时以锚点对齐「转盘中心 + 旋转(platformRotation)·mountOffset」，与底盘母版 1:1 同尺度（1 母版 px = 1 底盘母版 px）。',
        deviceSize: 'infrared 15.2×15.0 母版 px（0.08t）/ radar 17.6×18.2 母版 px（0.20t）',
      },
      devices: {
        infrared: {
          id: data.specs.infrared.id,
          name: data.specs.infrared.name,
          kind: 'infrared',
          accent: data.models.infrared.accent,
          nameEn: data.models.infrared.nameEn,
          mass: data.specs.infrared.mass,
          inertiaFactor: data.specs.infrared.inertiaFactor,
          powerDraw: data.specs.infrared.powerDraw,
          mountType: data.specs.infrared.mountType,
          range: data.specs.infrared.range,
          halfAngleDeg: data.specs.infrared.halfAngleDeg,
          sweepSpeed: data.specs.infrared.sweepSpeed,
          contactHold: data.specs.infrared.contactHold,
          hasIff: data.specs.infrared.hasIff,
          footprint: data.models.infrared.footprint,
          sweptRadius: data.models.infrared.sweptRadius,
          designNote: data.models.infrared.designNote,
        },
        radar: {
          id: data.specs.radar.id,
          name: data.specs.radar.name,
          kind: 'radar',
          accent: data.models.radar.accent,
          nameEn: data.models.radar.nameEn,
          mass: data.specs.radar.mass,
          inertiaFactor: data.specs.radar.inertiaFactor,
          powerDraw: data.specs.radar.powerDraw,
          mountType: data.specs.radar.mountType,
          range: data.specs.radar.range,
          pulseInterval: data.specs.radar.pulseInterval,
          waveSpeed: data.specs.radar.waveSpeed,
          rangeStep: data.specs.radar.rangeStep,
          azimuthStepDeg: data.specs.radar.azimuthStepDeg,
          contactHold: data.specs.radar.contactHold,
          hasIff: data.specs.radar.hasIff,
          footprint: data.models.radar.footprint,
          sweptRadius: data.models.radar.sweptRadius,
          designNote: data.models.radar.designNote,
        },
      },
      mounts: data.mounts,
      frames: data.frames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'detectors-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-detectors] detectors-atlas.json');

    let failed = false;
    const anchorPx = meta.anchor.x * meta.scale;
    for (const c of data.checks) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const inside = c.bounds.minX >= 8 && c.bounds.minY >= 8 && c.bounds.maxX <= meta.frameSize - 9 && c.bounds.maxY <= meta.frameSize - 9;
      const opaqueOk = c.opaque > 3000;
      const centered = Math.abs((c.bounds.minX + c.bounds.maxX) / 2 - anchorPx) <= 12 && Math.abs((c.bounds.minY + c.bounds.maxY) / 2 - anchorPx) <= 12;
      const ok = cornersOk && inside && opaqueOk && centered;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.key}: cornersTransparent=${cornersOk} insideBounds=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} centered=${centered} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }
    const diffOk = data.diff.infraredVsRadar >= 2500;
    if (!diffOk) failed = true;
    console.log(`[check] infraredVsRadar: diffPx=${data.diff.infraredVsRadar} (min 2500) => ${diffOk ? 'PASS' : 'FAIL'}`);

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-detectors] 全部导出与自检通过 →', OUT_DIR);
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
