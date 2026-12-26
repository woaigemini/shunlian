/**
 * 基地建模与贴图烘焙脚本
 *
 * 用法：npm run bake:base （或 node scripts/bake-base.mjs）
 *
 * 产物目录：public/assets/base/
 * - base-player-deck.png / base-enemy-deck.png（512×512 RGBA：静态底座 = 平台 + 核心）
 * - base-player-turret.png / base-enemy-turret.png（512×512 RGBA：独立回转炮塔层，无投影）
 * - base-player-wreck.png / base-enemy-wreck.png（512×512 RGBA：已毁残骸，不含炮塔）
 * - base-atlas.png（1024×1536，2 列 × 3 行图集）
 * - base-atlas.json（帧矩形、锚点、炮口 / 停机坪偏移、规格与受损档位）
 * - base-sheet.png（双方对照 + 五档受损展示总图）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'base');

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
  console.log(`[bake-base] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'base-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/base-preview.html` });

    for (let i = 0; i < 100; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `document.querySelectorAll('.damage-card').length`,
        returnByValue: true,
      });
      if (check.result?.value === 5) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const mod = await import('/src/baseArt/index.ts');
        const baseMod = await import('/src/base/index.ts');
        const {
          BASE_ART_FACTIONS, BASE_ART_DAMAGE_STATES, BASE_ART_TEXTURE_META,
          BASE_ART_MASTER_SIZE, BASE_ART_ANCHOR, BASE_ART_PX_PER_CELL,
          BASE_ART_FOOTPRINT_RADIUS, BASE_ART_CORE_RADIUS, BASE_ART_APRON_DISTANCE,
          BASE_ART_MUZZLE_OFFSET, BASE_ART_TURRET_WEAPON_SCALE, BASE_ART_TURRET_RECOIL_TRAVEL,
          baseTurretMuzzleLocal, localToBaseArtTexture, renderBaseCanvas, paintBase,
        } = mod;
        const { BASE_SPEC, BASE_TURRET_SPEC } = baseMod;

        const S = BASE_ART_TEXTURE_META.pixels; // 512
        const scale = BASE_ART_TEXTURE_META.scale; // 2
        const toDataUrl = (c) => c.toDataURL('image/png');

        const layerSpecs = [
          { key: 'player-deck', side: 'player', layer: 'deck' },
          { key: 'player-turret', side: 'player', layer: 'turret' },
          { key: 'enemy-deck', side: 'enemy', layer: 'deck' },
          { key: 'enemy-turret', side: 'enemy', layer: 'turret' },
          { key: 'player-wreck', side: 'player', layer: 'wreck' },
          { key: 'enemy-wreck', side: 'enemy', layer: 'wreck' },
        ];

        const sprites = {};
        const checks = [];
        const images = {};

        for (const spec of layerSpecs) {
          const canvas = renderBaseCanvas(spec.side, { layer: spec.layer, pixelSize: S });
          sprites[spec.key] = toDataUrl(canvas);
          const ctx = canvas.getContext('2d');
          const data = ctx.getImageData(0, 0, S, S).data;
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
          images[spec.key] = data;
          checks.push({ key: spec.key, cornerAlpha, bounds: { minX, minY, maxX, maxY }, opaque });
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

        // 2 列 × 3 行图集
        const cols = 2;
        const rows = 3;
        const atlas = document.createElement('canvas');
        atlas.width = S * cols;
        atlas.height = S * rows;
        const actx = atlas.getContext('2d');
        const frames = {};
        const anchorPx = localToBaseArtTexture([0, 0], S);
        const muzzlePx = localToBaseArtTexture([BASE_ART_MUZZLE_OFFSET, 0], S);
        const apronPx = localToBaseArtTexture([BASE_ART_APRON_DISTANCE, 0], S);

        layerSpecs.forEach((spec, i) => {
          const fx = (i % cols) * S;
          const fy = Math.floor(i / cols) * S;
          actx.drawImage(renderBaseCanvas(spec.side, { layer: spec.layer, pixelSize: S }), fx, fy);
          const entry = {
            file: 'base-' + spec.key + '.png',
            side: spec.side,
            layer: spec.layer,
            frame: { x: fx, y: fy, w: S, h: S },
            anchor: { x: anchorPx.x, y: anchorPx.y },
            anchorNorm: { x: anchorPx.x / S, y: anchorPx.y / S },
            rotated: false,
            trimmed: false,
            facing: '+X (right, rotation = 0)',
            shadowIncluded: spec.layer !== 'turret',
          };
          if (spec.layer === 'turret') {
            entry.muzzle = {
              x: muzzlePx.x,
              y: muzzlePx.y,
              localX: BASE_ART_MUZZLE_OFFSET,
              localY: 0,
              offsetX: muzzlePx.x - anchorPx.x,
              offsetY: muzzlePx.y - anchorPx.y,
              fullRecoilLocalX: baseTurretMuzzleLocal(1).x,
            };
            entry.weaponScale = BASE_ART_TURRET_WEAPON_SCALE;
            entry.recoilTravel = BASE_ART_TURRET_RECOIL_TRAVEL;
            entry.recoilTravelPx = BASE_ART_TURRET_RECOIL_TRAVEL * scale;
          }
          if (spec.layer === 'deck' || spec.layer === 'wreck') {
            entry.apron = {
              x: apronPx.x,
              y: apronPx.y,
              offsetX: apronPx.x - anchorPx.x,
              offsetY: apronPx.y - anchorPx.y,
              distancePx: BASE_ART_APRON_DISTANCE * scale,
            };
            entry.footprintRadiusPx = BASE_ART_FOOTPRINT_RADIUS * scale;
            entry.coreRadiusPx = BASE_ART_CORE_RADIUS * scale;
          }
          frames[spec.key] = entry;
        });

        /* ───────────── 展示总图 base-sheet.png ───────────── */
        const sheet = document.createElement('canvas');
        sheet.width = 1840;
        sheet.height = 1060;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, sheet.width, sheet.height);

        // 页眉
        sctx.fillStyle = '#38BDF8';
        sctx.fillRect(40, 34, 6, 30);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 25px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('基地建模与贴图 · BASE CITADEL', 60, 57);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '14px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('正交俯视 · 母版 256×256 · 锚点 (128,128) · 40 px/格 · 精灵 512×512 @2× RGBA · 平台 2.4 格 / 核心 1.5 格 / 停机坪 2.6 格 / 炮口 1.6 格', 60, 86);
        sctx.textAlign = 'right';
        sctx.fillStyle = '#38BDF8';
        sctx.fillText('BASE ATLAS 1024×1536 · RGBA', sheet.width - 40, 57);
        sctx.textAlign = 'left';

        function drawStageBg(x, y, w, h, step) {
          sctx.fillStyle = '#0E1A2E';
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

        function drawBaseSprite(side, level, cx, cy, spriteScale, rotation, turretAngle) {
          paintBase(sctx, side, {
            centerX: cx,
            centerY: cy,
            scale: spriteScale,
            rotation,
            turretAngle,
            damageLevel: level,
            glowPulse: 0.5,
            shadow: true,
          });
        }

        // 第一排：双方基地对照
        const row1Y = 112;
        const row1H = 440;
        const cardW1 = 870;
        const gap1 = 20;
        const sides = [
          { side: 'player', title: '我方基地 · ALLIED BASE', sub: '天蓝 #38BDF8 · 双箭头徽记 · 正面朝东（+X）', rot: 0, angle: 0 },
          { side: 'enemy', title: '敌方基地 · HOSTILE BASE', sub: '玫红 #FB7185 · 裂菱徽记 · 正面朝西（-X）', rot: Math.PI, angle: Math.PI },
        ];
        sides.forEach((item, i) => {
          const x0 = 40 + i * (cardW1 + gap1);
          const y0 = row1Y;
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW1, row1H, 12);
          sctx.fill();
          sctx.stroke();
          sctx.fillStyle = BASE_ART_FACTIONS[item.side].accent;
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW1, 4, [12, 12, 0, 0]);
          sctx.fill();
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 22px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(item.title, x0 + 22, y0 + 38);
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '12px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(item.sub, x0 + 22, y0 + 60);
          const stX = x0 + 20;
          const stY = y0 + 74;
          const stW = cardW1 - 40;
          const stH = row1H - 94;
          drawStageBg(stX, stY, stW, stH, 26);
          drawBaseSprite(item.side, 0, stX + stW / 2, stY + stH / 2, 1.34, item.rot, item.angle);
          sctx.fillStyle = '#64748B';
          sctx.font = '11px Consolas, monospace';
          sctx.fillText('ANCHOR (128,128) · 40 px/CELL · PLATFORM R=2.4 · CORE R=1.5', stX + 12, stY + 18);
          sctx.textAlign = 'right';
          sctx.fillStyle = item.side === 'player' ? '#7DD3FC' : '#FDA4AF';
          sctx.fillText(item.side === 'player' ? 'FRONT +X →' : '← FRONT -X', stX + stW - 12, stY + 18);
          sctx.textAlign = 'left';
        });

        // 第二排：五档受损状态
        const row2Y = 572;
        const gap2 = 14;
        const cardW2 = (1840 - 80 - gap2 * 4) / 5;
        const cardH2 = 450;
        const barColors = ['#34D399', '#FACC15', '#FB923C', '#F87171', '#64748B'];
        BASE_ART_DAMAGE_STATES.forEach((state, i) => {
          const x0 = 40 + i * (cardW2 + gap2);
          const y0 = row2Y;
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW2, cardH2, 12);
          sctx.fill();
          sctx.stroke();
          sctx.fillStyle = barColors[state.level];
          sctx.beginPath();
          sctx.roundRect(x0, y0, cardW2, 4, [12, 12, 0, 0]);
          sctx.fill();
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 20px "Microsoft YaHei", "PingFang SC", sans-serif';
          sctx.fillText(state.label, x0 + 18, y0 + 36);
          sctx.textAlign = 'right';
          sctx.fillStyle = '#7F92AD';
          sctx.font = '11px Consolas, monospace';
          sctx.fillText(state.nameEn, x0 + cardW2 - 18, y0 + 34);
          sctx.textAlign = 'left';
          sctx.fillStyle = '#7DD3FC';
          sctx.font = '12px Consolas, "Microsoft YaHei", monospace';
          sctx.fillText(state.level === 4 ? 'HP 0 · 对局结束' : 'HP ' + state.hpRange[0] + '–' + state.hpRange[1], x0 + 18, y0 + 58);
          const stX = x0 + 14;
          const stY = y0 + 70;
          const stW = cardW2 - 28;
          const stH = 300;
          drawStageBg(stX, stY, stW, stH, 24);
          drawBaseSprite('player', state.level, stX + stW / 2, stY + stH / 2, 1.0, 0, 0);
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '11px "Microsoft YaHei", "PingFang SC", sans-serif';
          const note = state.note;
          let line = '';
          let ly = stY + stH + 22;
          for (let ci = 0; ci < note.length; ci++) {
            const test = line + note[ci];
            if (sctx.measureText(test).width > cardW2 - 36) {
              sctx.fillText(line, x0 + 18, ly);
              ly += 17;
              line = note[ci];
            } else {
              line = test;
            }
          }
          if (line) sctx.fillText(line, x0 + 18, ly);
          sctx.fillStyle = '#64748B';
          sctx.font = '11px Consolas, "Microsoft YaHei", monospace';
          sctx.fillText(
            '裂纹 ' + state.cracks + ' · 缺口 ' + state.missingChunks + ' · 辉光 ' + Math.round(state.glow * 100) + '% · 烟雾 ' + Math.round(state.smoke * 100) + '%',
            x0 + 18,
            y0 + cardH2 - 16,
          );
        });

        return {
          sprites,
          atlas: toDataUrl(atlas),
          sheet: toDataUrl(sheet),
          frames,
          checks,
          diff: {
            playerVsEnemyDeck: diffPixels(images['player-deck'], images['enemy-deck']),
            deckVsWreck: diffPixels(images['player-deck'], images['player-wreck']),
            turretPlayerVsEnemy: diffPixels(images['player-turret'], images['enemy-turret']),
          },
          meta: {
            masterSize: BASE_ART_MASTER_SIZE,
            anchor: { x: BASE_ART_ANCHOR[0], y: BASE_ART_ANCHOR[1] },
            pxPerCell: BASE_ART_PX_PER_CELL,
            frameSize: S,
            scale,
            pixels: BASE_ART_TEXTURE_META.pixels,
            footprintRadiusPx: BASE_ART_FOOTPRINT_RADIUS,
            coreRadiusPx: BASE_ART_CORE_RADIUS,
            apronDistancePx: BASE_ART_APRON_DISTANCE,
            muzzleOffsetPx: BASE_ART_MUZZLE_OFFSET,
          },
          spec: {
            maxHp: BASE_SPEC.maxHp,
            defense: BASE_SPEC.defense,
            coreRadius: BASE_SPEC.coreRadius,
            footprintRadius: BASE_SPEC.footprintRadius,
            spawnApronDistance: BASE_SPEC.spawnApronDistance,
            respawnDelay: BASE_SPEC.respawnDelay,
          },
          turretSpec: {
            id: BASE_TURRET_SPEC.id,
            name: BASE_TURRET_SPEC.name,
            weaponId: BASE_TURRET_SPEC.weapon.id,
            engagementRange: BASE_TURRET_SPEC.engagementRange,
            traverseSpeedDegPerSec: BASE_TURRET_SPEC.traverseSpeedDegPerSec,
            acquireTime: BASE_TURRET_SPEC.acquireTime,
            fireToleranceDeg: BASE_TURRET_SPEC.fireToleranceDeg,
            muzzleOffset: BASE_TURRET_SPEC.muzzleOffset,
            reloadTime: BASE_TURRET_SPEC.weapon.reloadTime,
            damage: BASE_TURRET_SPEC.weapon.damage,
            penetration: BASE_TURRET_SPEC.weapon.penetration,
          },
          factions: BASE_ART_FACTIONS,
          damageStates: BASE_ART_DAMAGE_STATES,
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
      console.log(`[bake-base] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const key of Object.keys(data.sprites)) {
      savePng(`base-${key}.png`, data.sprites[key]);
    }
    savePng('base-atlas.png', data.atlas);
    savePng('base-sheet.png', data.sheet);

    const meta = data.meta;
    const atlasJson = {
      meta: {
        image: 'base-atlas.png',
        format: 'RGBA',
        size: { w: meta.frameSize * 2, h: meta.frameSize * 3 },
        masterSize: meta.masterSize,
        frameSize: meta.frameSize,
        scale: meta.scale,
        anchor: { x: meta.anchor.x * meta.scale, y: meta.anchor.y * meta.scale },
        anchorMaster: meta.anchor,
        anchorDescription: '基地核心中心（= 炮塔回转枢轴）在精灵贴图中的像素位置；母版 256×256 的几何中心',
        pxPerCell: meta.pxPerCell,
        pxPerCellAtScale: meta.pxPerCell * meta.scale,
        facing: '+X (right, rotation = 0)',
        compose:
          '静态底座 deck（平台 + 核心，已含投影）+ 独立炮塔 turret（绕锚点旋转，无投影）；敌方基地整体旋转 π；wreck 为已毁残骸（不含炮塔）；受损档位 0–3 由 damageLevel 实时绘制，不单独烘焙。',
        spec: {
          ...data.spec,
          coreRadiusPx: meta.coreRadiusPx,
          footprintRadiusPx: meta.footprintRadiusPx,
          apronDistancePx: meta.apronDistancePx,
          muzzleOffsetPx: meta.muzzleOffsetPx,
        },
        turret: {
          ...data.turretSpec,
          weaponScale: data.frames['player-turret'].weaponScale,
          recoilTravel: data.frames['player-turret'].recoilTravel,
          recoilTravelPx: data.frames['player-turret'].recoilTravelPx,
          muzzleLocal: { x: meta.muzzleOffsetPx, y: 0 },
          muzzleLocalAtScale: { x: meta.muzzleOffsetPx * meta.scale, y: 0 },
          shadowIncluded: false,
        },
        factions: data.factions,
        damageStates: data.damageStates.map((s) => ({
          level: s.level,
          key: s.key,
          label: s.label,
          hpRange: s.hpRange,
          cracks: s.cracks,
          scorch: s.scorch,
          missingChunks: s.missingChunks,
          glow: s.glow,
          smoke: s.smoke,
          embers: s.embers,
        })),
      },
      frames: data.frames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'base-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-base] base-atlas.json');

    let failed = false;
    const anchorPxX = meta.anchor.x * meta.scale;
    const muzzleReach = anchorPxX + (meta.muzzleOffsetPx - 6) * meta.scale;
    for (const c of data.checks) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const inside = c.bounds.minX >= 4 && c.bounds.minY >= 4 && c.bounds.maxX <= meta.frameSize - 5 && c.bounds.maxY <= meta.frameSize - 5;
      const opaqueOk = c.opaque > (c.key.includes('turret') ? 6000 : 50000);
      let reachOk = true;
      if (c.key.includes('turret')) {
        reachOk = c.bounds.maxX >= muzzleReach && c.bounds.minX <= anchorPxX - 50;
      }
      const ok = cornersOk && inside && opaqueOk && reachOk;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.key}: cornersTransparent=${cornersOk} insideBounds=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} muzzleReach=${reachOk} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }
    const diffChecks = [
      ['playerVsEnemyDeck', 500],
      ['deckVsWreck', 5000],
      ['turretPlayerVsEnemy', 100],
    ];
    for (const [key, min] of diffChecks) {
      const value = data.diff[key];
      const ok = value >= min;
      if (!ok) failed = true;
      console.log(`[check] ${key}: diffPx=${value} (min ${min}) => ${ok ? 'PASS' : 'FAIL'}`);
    }

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }
    console.log('[bake-base] 全部导出与自检通过 →', OUT_DIR);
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
