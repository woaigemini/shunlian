/**
 * 武器建模与贴图烘焙脚本
 *
 * 用法：npm run bake:weapons （或 node scripts/bake-weapons.mjs）
 *
 * 产物目录：public/assets/weapons/
 * - machine-gun.png / light-cannon.png / standard-cannon.png / heavy-cannon.png（256×256 RGBA）
 * - weapon-atlas.png（512×512，2×2 图集）
 * - weapon-atlas.json（帧矩形、枢轴锚点、炮口出膛点偏移、后坐行程等）
 * - weapon-sheet.png（常态 + 满后坐 两排对照总览图）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'weapons');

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
  console.log(`[bake-weapons] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'weapon-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/weapons-preview.html` });

    for (let i = 0; i < 100; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `document.querySelectorAll('.weapon-card').length`,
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
          WEAPON_ORDER, WEAPON_CATALOG, WEAPON_MODELS, WEAPON_TEXTURE_META,
          renderWeaponCanvas, localToWeaponTexture, weaponMuzzlePoint,
        } = mod;

        const S = WEAPON_TEXTURE_META.pixels; // 256
        const ids = [...WEAPON_ORDER];
        const toDataUrl = (c) => c.toDataURL('image/png');

        const sprites = {};
        const checks = [];

        for (const id of ids) {
          const c0 = renderWeaponCanvas(id, { pixelSize: S, recoil: 0 });
          const c1 = renderWeaponCanvas(id, { pixelSize: S, recoil: 1 });
          sprites[id] = toDataUrl(c0);

          const ctx0 = c0.getContext('2d');
          const ctx1 = c1.getContext('2d');
          const cornerAlpha = [
            ctx0.getImageData(0, 0, 1, 1).data[3],
            ctx0.getImageData(S - 1, 0, 1, 1).data[3],
            ctx0.getImageData(0, S - 1, 1, 1).data[3],
            ctx0.getImageData(S - 1, S - 1, 1, 1).data[3],
          ];

          const img0 = ctx0.getImageData(0, 0, S, S).data;
          const img1 = ctx1.getImageData(0, 0, S, S).data;
          let minX = S, minY = S, maxX = -1, maxY = -1, diffCount = 0;
          for (let y = 0; y < S; y++) {
            for (let x = 0; x < S; x++) {
              const idx = (y * S + x) * 4;
              if (img0[idx + 3] > 0) {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
              }
              if (
                Math.abs(img0[idx] - img1[idx]) > 8 ||
                Math.abs(img0[idx + 1] - img1[idx + 1]) > 8 ||
                Math.abs(img0[idx + 3] - img1[idx + 3]) > 8
              ) diffCount++;
            }
          }

          checks.push({ id, cornerAlpha, bounds: { minX, minY, maxX, maxY }, recoilDiffPixels: diffCount });
        }

        // 2×2 图集
        const atlas = document.createElement('canvas');
        atlas.width = S * 2;
        atlas.height = S * 2;
        const actx = atlas.getContext('2d');
        const frames = {};

        ids.forEach((id, i) => {
          const fx = (i % 2) * S;
          const fy = Math.floor(i / 2) * S;
          const sprite = renderWeaponCanvas(id, { pixelSize: S });
          actx.drawImage(sprite, fx, fy);

          const m = WEAPON_MODELS[id];
          const spec = WEAPON_CATALOG[id];
          const pivotPx = localToWeaponTexture([0, 0], S);
          const muzzlePx = localToWeaponTexture(m.muzzle, S);
          const mpAtFullRecoil = weaponMuzzlePoint(m, 1);

          frames[id] = {
            file: id + '.png',
            name: m.name,
            nameEn: m.nameEn,
            caliberMm: spec.caliberMm,
            mass: spec.mass,
            damage: spec.damage,
            penetration: spec.penetration,
            recoilImpulse: spec.recoilImpulse,
            seatRingDiameter: m.seatRingDiameter,
            frame: { x: fx, y: fy, w: S, h: S },
            anchor: { x: pivotPx.x, y: pivotPx.y },
            anchorNorm: { x: pivotPx.x / S, y: pivotPx.y / S },
            rotated: false,
            trimmed: false,
            muzzle: {
              x: muzzlePx.x,
              y: muzzlePx.y,
              localX: m.muzzle[0],
              localY: m.muzzle[1],
              offsetX: (muzzlePx.x - pivotPx.x),
              offsetY: (muzzlePx.y - pivotPx.y),
              fullRecoilLocalX: mpAtFullRecoil.x,
            },
            boreDiameter: m.boreDiameter,
            boreDiameterPx: m.boreDiameter * WEAPON_TEXTURE_META.scale,
            recoilTravel: m.recoilTravel,
            recoilTravelPx: m.recoilTravel * WEAPON_TEXTURE_META.scale,
            mantletLocalX: [m.mantlet.fromX, m.mantlet.toX],
          };
        });

        // 两排对照总图（常态 + 满后坐）
        const sheet = document.createElement('canvas');
        sheet.width = 1840;
        sheet.height = 1120;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        sctx.fillStyle = '#38BDF8';
        sctx.fillRect(40, 34, 6, 30);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 25px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('四武器建模与贴图 · PRECISION SANDBOX', 60, 57);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '14px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('正交俯视 · 母版 128×128 · 枢轴 (56,64) · 精灵 256×256 @2× RGBA · 炮口 +X · 武器与炮塔外壳分离', 60, 86);
        sctx.textAlign = 'right';
        sctx.fillStyle = '#38BDF8';
        sctx.fillText('WEAPON ATLAS 512×512 · RGBA', sheet.width - 40, 57);
        sctx.textAlign = 'left';

        function drawCardRow(rowRecoil, startY, labelPrefix) {
          const cardW = 430;
          const cardH = 462;
          const gap = 20;
          const startX = 40;

          ids.forEach((id, i) => {
            const m = WEAPON_MODELS[id];
            const spec = WEAPON_CATALOG[id];
            const x0 = startX + i * (cardW + gap);
            const y0 = startY;

            sctx.fillStyle = '#0B1424';
            sctx.strokeStyle = '#1B2940';
            sctx.lineWidth = 1.5;
            sctx.beginPath();
            sctx.roundRect(x0, y0, cardW, cardH, 12);
            sctx.fill();
            sctx.stroke();

            sctx.fillStyle = '#38BDF8';
            sctx.beginPath();
            sctx.roundRect(x0, y0, cardW, 4, [12, 12, 0, 0]);
            sctx.fill();

            sctx.fillStyle = '#EDF3FB';
            sctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", sans-serif';
            sctx.fillText(m.name + ' · ' + spec.caliberMm + 'mm', x0 + 20, y0 + 38);
            sctx.textAlign = 'right';
            sctx.fillStyle = '#7DD3FC';
            sctx.font = 'bold 12px Consolas, sans-serif';
            sctx.fillText(labelPrefix, x0 + cardW - 20, y0 + 36);
            sctx.textAlign = 'left';
            sctx.fillStyle = '#8EA0BA';
            sctx.font = '11px Consolas, sans-serif';
            sctx.fillText(m.nameEn + ' · ' + spec.mass + 't', x0 + 20, y0 + 60);

            // 舞台
            const stX = x0 + 18;
            const stY = y0 + 74;
            const stW = cardW - 36;
            const stH = 250;
            sctx.fillStyle = '#0E1A2E';
            sctx.beginPath();
            sctx.roundRect(stX, stY, stW, stH, 8);
            sctx.fill();

            sctx.save();
            sctx.beginPath();
            sctx.roundRect(stX, stY, stW, stH, 8);
            sctx.clip();

            sctx.strokeStyle = 'rgba(96, 165, 250, 0.08)';
            sctx.lineWidth = 1;
            for (let gx = stX; gx <= stX + stW; gx += 20) {
              sctx.beginPath(); sctx.moveTo(gx, stY); sctx.lineTo(gx, stY + stH); sctx.stroke();
            }
            for (let gy = stY; gy <= stY + stH; gy += 20) {
              sctx.beginPath(); sctx.moveTo(stX, gy); sctx.lineTo(stX + stW, gy); sctx.stroke();
            }

            // 按武器长度自适应缩放并让整体（含炮尾与炮口）在舞台居中
            const minLocalX = Math.min(
              m.mantlet.fromX - 6,
              ...m.boxes.map((b) => b.x - b.w / 2),
            );
            const maxLocalX = m.muzzle[0];
            const scale = (stW * 0.8) / (maxLocalX - minLocalX);
            const ccx = stX + stW / 2 - ((minLocalX + maxLocalX) / 2) * scale;
            const ccy = stY + stH * 0.52;

            // 推荐座圈参考虚线环
            sctx.setLineDash([4, 4]);
            sctx.strokeStyle = 'rgba(125, 211, 252, 0.35)';
            sctx.beginPath();
            sctx.arc(ccx, ccy, (m.seatRingDiameter / 2) * scale, 0, Math.PI * 2);
            sctx.stroke();
            sctx.setLineDash([]);

            const sprite = renderWeaponCanvas(id, { pixelSize: 256, recoil: rowRecoil });
            // 枢轴在母版 (56, 64)，按舞台缩放 scale（母版单位 → 舞台像素）对齐左上角
            const drawSize = 128 * scale;
            sctx.drawImage(sprite, ccx - 56 * scale, ccy - 64 * scale, drawSize, drawSize);

            // 枢轴十字
            sctx.strokeStyle = '#38BDF8';
            sctx.lineWidth = 1.6;
            sctx.beginPath();
            sctx.moveTo(ccx - 9, ccy); sctx.lineTo(ccx + 9, ccy);
            sctx.moveTo(ccx, ccy - 9); sctx.lineTo(ccx, ccy + 9);
            sctx.stroke();

            // 当前炮口位置
            const mp = weaponMuzzlePoint(m, rowRecoil);
            const mx = ccx + mp.x * scale;
            const myy = ccy + mp.y * scale;
            sctx.save();
            sctx.setLineDash([3, 4]);
            sctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
            sctx.beginPath(); sctx.moveTo(ccx, ccy); sctx.lineTo(mx, myy); sctx.stroke();
            if (rowRecoil > 0) {
              // 画出常态炮口残影位置，直观显示后坐位移
              const restX = ccx + m.muzzle[0] * scale;
              sctx.strokeStyle = 'rgba(248, 113, 113, 0.65)';
              sctx.beginPath(); sctx.arc(restX, ccy, 5, 0, Math.PI * 2); sctx.stroke();
              sctx.strokeStyle = '#F87171';
              sctx.setLineDash([]);
              sctx.beginPath(); sctx.moveTo(restX, ccy - 14); sctx.lineTo(mx, myy - 14); sctx.stroke();
            }
            sctx.restore();

            sctx.strokeStyle = '#7DD3FC';
            sctx.lineWidth = 1.5;
            sctx.beginPath(); sctx.arc(mx, myy, 5, 0, Math.PI * 2); sctx.stroke();

            sctx.fillStyle = '#64748B';
            sctx.font = '11px Consolas, sans-serif';
            sctx.fillText('PIVOT (0,0) / SEAT Ø' + m.seatRingDiameter, stX + 10, stY + 17);
            sctx.restore();

            const rows = [
              ['伤害 / 穿深', spec.damage + ' / ' + spec.penetration],
              ['弹速 / 有效射程', spec.muzzleVelocity + ' 格/s · ' + spec.effectiveRange + ' 格'],
              ['炮口局部 X', m.muzzle[0] + ' → 当前 ' + mp.x.toFixed(1)],
              ['后坐行程', m.recoilTravel + ' 母版px · 当前 ' + rowRecoil.toFixed(1)],
            ];
            rows.forEach(([k, v], idx) => {
              const ry = stY + stH + 28 + idx * 26;
              sctx.fillStyle = '#64748B';
              sctx.font = '13px "Microsoft YaHei", sans-serif';
              sctx.fillText(k, x0 + 20, ry);
              sctx.fillStyle = '#E2E8F0';
              sctx.font = '13px Consolas, "Microsoft YaHei", monospace';
              sctx.fillText(v, x0 + 122, ry);
            });
          });
        }

        drawCardRow(0, 112, 'NORMAL POSE · RECOIL 0');
        drawCardRow(1, 610, 'RECOIL 1.0 · 后坐状态');

        return {
          sprites,
          atlas: toDataUrl(atlas),
          sheet: toDataUrl(sheet),
          frames,
          checks,
          meta: WEAPON_TEXTURE_META,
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
      console.log(`[bake-weapons] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const id of Object.keys(data.sprites)) {
      savePng(`${id}.png`, data.sprites[id]);
    }
    savePng('weapon-atlas.png', data.atlas);
    savePng('weapon-sheet.png', data.sheet);

    const atlasJson = {
      meta: {
        image: 'weapon-atlas.png',
        format: 'RGBA',
        size: { w: data.meta.pixels * 2, h: data.meta.pixels * 2 },
        scale: data.meta.scale,
        masterSize: data.meta.masterSize,
        frameSize: data.meta.pixels,
        anchor: { x: data.meta.anchor.x * data.meta.scale, y: data.meta.anchor.y * data.meta.scale },
        anchorMaster: data.meta.anchor,
        anchorDescription: '座圈旋转枢轴在精灵贴图中的像素位置（非画布几何中心 128,128，而是 112,128）',
        facing: '+X (right, rotation = 0)',
        bakedRecoil: 0,
      },
      frames: data.frames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'weapon-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-weapons] weapon-atlas.json');

    let failed = false;
    for (const c of data.checks) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const inside = c.bounds.minX >= 4 && c.bounds.minY >= 4 && c.bounds.maxX <= 251 && c.bounds.maxY <= 251;
      const recoilOk = c.recoilDiffPixels > 1000;
      const ok = cornersOk && inside && recoilOk;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.id}: cornersTransparent=${cornersOk} insideBounds=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] recoilDiffPx=${c.recoilDiffPixels} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-weapons] 全部导出与自检通过 →', OUT_DIR);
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
