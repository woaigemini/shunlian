/**
 * 地图美术建模与贴图烘焙脚本
 *
 * 用法：npm run bake:maps
 *
 * 产物目录：public/assets/maps/
 * - 主题地面贴图（7）：ground-<biome>.png（256×256 RGBA，可无缝平铺）
 * - 地形贴图（12）：terrain-<key>.png（256×256 RGBA，可无缝平铺）
 * - 墙体材质贴图（7）：wall-<key>.png（256×256 RGBA，完好档）
 * - 地形/地面图集：terrain-atlas.png（1280×1024，5×4）+ terrain-atlas.json
 * - 墙体图集：wall-atlas.png（1792×768，7×3，行 = 完好/受损/濒毁）+ wall-atlas.json
 * - 展示总图：map-art-sheet.png
 *
 * 同时做像素自检：每张贴图必须完全不透明、非纯色、四边无缝（接缝差 / 内部相邻差 ≤ 阈值）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'maps');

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
  console.log(`[bake-maps] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'map-art-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/map-art-preview.html` });

    for (let i = 0; i < 120; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `document.body.dataset.mapArtReady === '1'`,
        returnByValue: true,
      });
      if (check.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const mod = await import('/src/mapArt/index.ts');
        const {
          MAP_ART_TILE_SIZE, TERRAIN_ATLAS_WIDTH, TERRAIN_ATLAS_HEIGHT,
          WALL_ATLAS_WIDTH, WALL_ATLAS_HEIGHT, WALL_DAMAGE_LABELS,
          GROUND_ART_ORDER, TERRAIN_ART_ORDER, WALL_ART_ORDER,
          getGroundArt, getTerrainArt, getWallArt,
          terrainAtlasFrame, wallAtlasFrame,
          renderGroundTileCanvas, renderTerrainTileCanvas, renderWallTileCanvas,
          groundTileFileName, terrainTileFileName, wallTileFileName,
          MAP_ART_TEXTURE_META,
        } = mod;
        const { getWallSpec, getTerrainSpec } = await import('/src/mapTerrain.ts');

        const toDataUrl = (c) => c.toDataURL('image/png');

        // 像素自检：不透明率、颜色多样性、四边无缝（接缝差 / 内部相邻差）
        function analyze(canvas) {
          const w = canvas.width, h = canvas.height;
          const d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
          const px = (x, y) => (y * w + x) * 4;
          let opaque = 0;
          const colors = new Set();
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] === 255) opaque++;
            if (colors.size < 5000) colors.add((d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | (d[i + 2] >> 3));
          }
          const diff = (x1, y1, x2, y2) => {
            const a = px(x1, y1), b = px(x2, y2);
            return (Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2])) / 3;
          };
          const colDiff = (x1, x2) => { let s = 0; for (let y = 0; y < h; y++) s += diff(x1, y, x2, y); return s / h; };
          const rowDiff = (y1, y2) => { let s = 0; for (let x = 0; x < w; x++) s += diff(x, y1, x, y2); return s / w; };
          // 无缝判定：把「左边界列 ↔ 右边界列」的跨接缝差，与接缝两侧紧邻像素差（0↔1、w-2↔w-1）相比；
          // 真正无缝时二者同量级（≈1），若接缝只画了一侧或两侧图案不连续，比值会明显 > 1.8。
          const edgeX = colDiff(w - 1, 0);
          const nbX = (colDiff(0, 1) + colDiff(w - 2, w - 1)) / 2;
          const edgeY = rowDiff(h - 1, 0);
          const nbY = (rowDiff(0, 1) + rowDiff(h - 2, h - 1)) / 2;
          return {
            size: [w, h],
            opaqueRatio: opaque / (w * h),
            colorBuckets: colors.size,
            seamRatioX: edgeX / Math.max(nbX, 0.35),
            seamRatioY: edgeY / Math.max(nbY, 0.35),
            edgeDiff: [Number(edgeX.toFixed(2)), Number(edgeY.toFixed(2))],
            neighborDiff: [Number(nbX.toFixed(2)), Number(nbY.toFixed(2))],
          };
        }

        const TILE = MAP_ART_TILE_SIZE;
        const checks = [];
        const groundSprites = {};
        const terrainSprites = {};
        const wallSprites = {};
        const wallStateSprites = {};

        // 1. 主题地面（7）
        for (const biome of GROUND_ART_ORDER) {
          const c = renderGroundTileCanvas(biome, TILE);
          groundSprites[biome] = toDataUrl(c);
          checks.push({ id: 'ground:' + biome, ...analyze(c) });
        }
        // 2. 地形（12）
        for (const key of TERRAIN_ART_ORDER) {
          const c = renderTerrainTileCanvas(key, TILE);
          terrainSprites[key] = toDataUrl(c);
          checks.push({ id: 'terrain:' + key, ...analyze(c) });
        }
        // 3. 墙体（7；可摧毁墙含 3 档破损）
        for (const key of WALL_ART_ORDER) {
          const m = getWallArt(key);
          wallStateSprites[key] = {};
          for (const state of m.damageStates) {
            const c = renderWallTileCanvas(key, state.level, TILE);
            wallStateSprites[key][state.level] = toDataUrl(c);
            if (state.level === 0) wallSprites[key] = wallStateSprites[key][0];
            checks.push({ id: 'wall:' + key + ':d' + state.level, ...analyze(c) });
          }
        }

        // 4. 地形/地面图集（5×4）
        const terrainAtlas = document.createElement('canvas');
        terrainAtlas.width = TERRAIN_ATLAS_WIDTH;
        terrainAtlas.height = TERRAIN_ATLAS_HEIGHT;
        const tactx = terrainAtlas.getContext('2d');
        const terrainFrames = {};
        GROUND_ART_ORDER.forEach((biome, i) => {
          const m = getGroundArt(biome);
          const frame = terrainAtlasFrame(i);
          tactx.drawImage(renderGroundTileCanvas(biome, TILE), frame.x, frame.y);
          terrainFrames['ground:' + biome] = {
            kind: 'ground',
            biome,
            name: m.name,
            file: groundTileFileName(biome),
            frame,
            baseColor: m.baseColor,
            altColor: m.altColor,
            accentColor: m.accentColor,
            designNote: m.designNote,
          };
        });
        TERRAIN_ART_ORDER.forEach((key, i) => {
          const m = getTerrainArt(key);
          const spec = getTerrainSpec(m.terrainId);
          const frame = terrainAtlasFrame(GROUND_ART_ORDER.length + i);
          tactx.drawImage(renderTerrainTileCanvas(key, TILE), frame.x, frame.y);
          terrainFrames['terrain:' + key] = {
            kind: 'terrain',
            key,
            terrainId: m.terrainId,
            name: m.name,
            file: terrainTileFileName(key),
            frame,
            baseColor: m.baseColor,
            altColor: m.altColor,
            accentColor: m.accentColor,
            edgeColor: m.edgeColor,
            tags: [...m.tags],
            lethalToTank: spec.lethalToTank,
            blocksBullet: spec.blocksBullet,
            visionMode: spec.visionMode,
            screenVisionMultiplier: spec.screenVisionMultiplier,
            designNote: m.designNote,
          };
        });

        // 5. 墙体图集（7×3）
        const wallAtlas = document.createElement('canvas');
        wallAtlas.width = WALL_ATLAS_WIDTH;
        wallAtlas.height = WALL_ATLAS_HEIGHT;
        const wactx = wallAtlas.getContext('2d');
        const wallFrames = {};
        WALL_ART_ORDER.forEach((key, col) => {
          const m = getWallArt(key);
          const spec = getWallSpec(m.wallId);
          const states = m.damageStates.map((state) => {
            const frame = wallAtlasFrame(col, state.level);
            wactx.drawImage(renderWallTileCanvas(key, state.level, TILE), frame.x, frame.y);
            return {
              level: state.level,
              label: state.label,
              cracks: state.cracks,
              missing: state.missing,
              note: state.note,
              frame,
            };
          });
          wallFrames[key] = {
            key,
            wallId: m.wallId,
            name: m.name,
            destructible: m.destructible,
            pattern: m.pattern,
            file: wallTileFileName(key),
            baseColor: m.baseColor,
            altColor: m.altColor,
            accentColor: m.accentColor,
            designNote: m.designNote,
            shotsToBreak: spec
              ? Object.fromEntries(
                  Object.entries(spec.shotsToBreak).map(([k, v]) => [k, Number.isFinite(v) ? v : null]),
                )
              : null,
            states,
          };
        });

        // 6. 展示总图 map-art-sheet.png
        const W = 1880;
        const H = 1560;
        const sheet = document.createElement('canvas');
        sheet.width = W;
        sheet.height = H;
        const sctx = sheet.getContext('2d');
        sctx.fillStyle = '#070C17';
        sctx.fillRect(0, 0, W, H);

        sctx.fillStyle = '#38BDF8';
        sctx.fillRect(40, 34, 6, 30);
        sctx.fillStyle = '#EDF3FB';
        sctx.font = 'bold 25px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('地图美术建模与贴图 · MAP ART (7 主题地面 / 12 地形 / 7 墙体)', 60, 57);
        sctx.fillStyle = '#8EA0BA';
        sctx.font = '14px "Microsoft YaHei", "PingFang SC", sans-serif';
        sctx.fillText('全部贴图 256×256 RGBA · 四边无缝平铺（repeat）· 颜色与地形/墙体机制识别色一致 · 可摧毁墙含 完好/受损/濒毁 三档', 60, 86);
        sctx.textAlign = 'right';
        sctx.fillStyle = '#38BDF8';
        sctx.fillText('PRECISION SANDBOX · TERRAIN & WALL ART', W - 40, 57);
        sctx.textAlign = 'left';

        const drawCard = (x, y, w, h, accent) => {
          sctx.fillStyle = '#0B1424';
          sctx.strokeStyle = '#1B2940';
          sctx.lineWidth = 1.5;
          sctx.beginPath(); sctx.roundRect(x, y, w, h, 10); sctx.fill(); sctx.stroke();
          sctx.fillStyle = accent;
          sctx.beginPath(); sctx.roundRect(x, y, w, 3, [10, 10, 0, 0]); sctx.fill();
        };

        // 行 A：7 主题地面（2×2 平铺验证）
        let y = 112;
        sctx.fillStyle = '#CBD5E1';
        sctx.font = 'bold 16px "Microsoft YaHei", sans-serif';
        sctx.fillText('① 主题地面贴图 · 7 张 · 2×2 平铺验证', 40, y + 4);
        y += 18;
        const gCardW = 244, gGap = 16, gH = 330;
        GROUND_ART_ORDER.forEach((biome, i) => {
          const m = getGroundArt(biome);
          const x0 = 40 + i * (gCardW + gGap);
          drawCard(x0, y, gCardW, gH, m.accentColor);
          const tile = renderGroundTileCanvas(biome, 200);
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) sctx.drawImage(tile, x0 + 14 + dx * 108, y + 14 + dy * 108, 108, 108);
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 14px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.name, x0 + 14, y + 248);
          sctx.fillStyle = m.accentColor;
          sctx.font = '11px Consolas, monospace';
          sctx.fillText(biome.toUpperCase() + ' · ' + m.baseColor, x0 + 14, y + 268);
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '11px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.designNote.slice(0, 19), x0 + 14, y + 290);
          sctx.fillText(m.designNote.slice(19, 38), x0 + 14, y + 306);
        });
        y += gH + 34;

        // 行 B：12 地形（6 列 × 2 行）
        sctx.fillStyle = '#CBD5E1';
        sctx.font = 'bold 16px "Microsoft YaHei", sans-serif';
        sctx.fillText('② 地形贴图 · 12 种 · 2×2 平铺验证', 40, y + 4);
        y += 18;
        const tCardW = 284, tGap = 16, tH = 256;
        TERRAIN_ART_ORDER.forEach((key, i) => {
          const m = getTerrainArt(key);
          const col = i % 6, row = Math.floor(i / 6);
          const x0 = 40 + col * (tCardW + tGap);
          const y0 = y + row * (tH + 16);
          drawCard(x0, y0, tCardW, tH, m.accentColor);
          const tile = renderTerrainTileCanvas(key, 200);
          for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) sctx.drawImage(tile, x0 + 14 + dx * 98, y0 + 14 + dy * 98, 98, 98);
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 14px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.name, x0 + 14, y0 + 208);
          sctx.fillStyle = m.accentColor;
          sctx.font = '11px Consolas, monospace';
          sctx.fillText(key + ' · ' + m.tags.join(' / '), x0 + 14, y0 + 226);
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '11px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.designNote.slice(0, 21), x0 + 14, y0 + 244);
        });
        y += 2 * (tH + 16) + 18;

        // 行 C：7 墙体 × 3 档破损
        sctx.fillStyle = '#CBD5E1';
        sctx.font = 'bold 16px "Microsoft YaHei", sans-serif';
        sctx.fillText('③ 墙体材质贴图 · 7 种 × 完好 / 受损 / 濒毁', 40, y + 4);
        y += 18;
        const wCardW = 244, wGap = 16, wH = 228;
        WALL_ART_ORDER.forEach((key, i) => {
          const m = getWallArt(key);
          const x0 = 40 + i * (wCardW + wGap);
          drawCard(x0, y, wCardW, wH, m.accentColor);
          sctx.fillStyle = '#EDF3FB';
          sctx.font = 'bold 14px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.name, x0 + 14, y + 28);
          sctx.fillStyle = m.destructible ? '#FDBA74' : '#94A3B8';
          sctx.font = '11px Consolas, monospace';
          sctx.fillText(m.destructible ? 'DESTRUCTIBLE · 3 STATES' : 'INDESTRUCTIBLE · 1 STATE', x0 + 14, y + 46);
          const stateW = 66;
          for (let lv = 0; lv < 3; lv++) {
            const sx = x0 + 14 + lv * (stateW + 8);
            const sy = y + 60;
            if (lv < m.damageStates.length) {
              sctx.drawImage(renderWallTileCanvas(key, lv, TILE), sx, sy, stateW, stateW);
            } else {
              sctx.fillStyle = '#0E1A2E';
              sctx.fillRect(sx, sy, stateW, stateW);
              sctx.fillStyle = '#475569';
              sctx.font = '10px "Microsoft YaHei", sans-serif';
              sctx.fillText('不可摧毁', sx + 12, sy + 38);
            }
            sctx.fillStyle = '#94A3B8';
            sctx.font = '10px "Microsoft YaHei", sans-serif';
            sctx.fillText(WALL_DAMAGE_LABELS[lv], sx + 20, sy + stateW + 14);
          }
          sctx.fillStyle = '#8EA0BA';
          sctx.font = '11px "Microsoft YaHei", sans-serif';
          sctx.fillText(m.designNote.slice(0, 21), x0 + 14, y + 170);
          sctx.fillText(m.designNote.slice(21, 42), x0 + 14, y + 186);
          sctx.fillStyle = m.accentColor;
          sctx.font = '11px Consolas, monospace';
          sctx.fillText(key + ' · ' + m.pattern, x0 + 14, y + 210);
        });

        return {
          groundSprites,
          terrainSprites,
          wallSprites,
          terrainAtlas: toDataUrl(terrainAtlas),
          wallAtlas: toDataUrl(wallAtlas),
          sheet: toDataUrl(sheet),
          terrainFrames,
          wallFrames,
          checks,
          meta: {
            tileSize: TILE,
            textureMeta: MAP_ART_TEXTURE_META,
            rowLabels: [...WALL_DAMAGE_LABELS],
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
      console.log(`[bake-maps] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const biome of Object.keys(data.groundSprites)) savePng(`ground-${biome}.png`, data.groundSprites[biome]);
    for (const key of Object.keys(data.terrainSprites)) savePng(`terrain-${key}.png`, data.terrainSprites[key]);
    for (const key of Object.keys(data.wallSprites)) savePng(`wall-${key}.png`, data.wallSprites[key]);
    savePng('terrain-atlas.png', data.terrainAtlas);
    savePng('wall-atlas.png', data.wallAtlas);
    savePng('map-art-sheet.png', data.sheet);

    const terrainJson = {
      meta: {
        image: 'terrain-atlas.png',
        format: 'RGBA',
        tileSize: data.meta.tileSize,
        tileable: true,
        grid: { cols: data.meta.textureMeta.terrainAtlas.cols, rows: data.meta.textureMeta.terrainAtlas.rows },
        size: { w: data.meta.textureMeta.terrainAtlas.width, h: data.meta.textureMeta.terrainAtlas.height },
        cellsPerTile: 4,
        order: '前 7 帧为 7 张主题地面贴图（ground-<biome>.png），其后 12 帧为 12 种地形贴图（terrain-<key>.png）',
        description: '256×256 可无缝平铺贴图；四边以 repeat 平铺连续，无接缝；所有贴图完全不透明。',
      },
      frames: data.terrainFrames,
    };
    const wallJson = {
      meta: {
        image: 'wall-atlas.png',
        format: 'RGBA',
        tileSize: data.meta.tileSize,
        tileable: true,
        grid: { cols: data.meta.textureMeta.wallAtlas.cols, rows: data.meta.textureMeta.wallAtlas.rows },
        size: { w: data.meta.textureMeta.wallAtlas.width, h: data.meta.textureMeta.wallAtlas.height },
        rowLabels: data.meta.rowLabels,
        shotsToBreakNullMeans: 'shotsToBreak 中 null 表示该武器无法击穿（免疫）；JSON 不支持 Infinity。',
        emptyStatePolicy: '不可摧毁墙（rock / bastion）仅第 0 行「完好」有内容，第 1/2 行为空；states 数组长度即有效档位数。',
        description: '7 种墙体材质贴图；列 = 墙体顺序，行 = 完好 / 受损 / 濒毁 三档破损；单张完好档另存为 wall-<key>.png。',
      },
      frames: data.wallFrames,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'terrain-atlas.json'), JSON.stringify(terrainJson, null, 2) + '\n', 'utf8');
    fs.writeFileSync(path.join(OUT_DIR, 'wall-atlas.json'), JSON.stringify(wallJson, null, 2) + '\n', 'utf8');
    console.log('[bake-maps] terrain-atlas.json & wall-atlas.json');

    let failed = false;
    for (const c of data.checks) {
      const opaqueOk = c.opaqueRatio >= 0.999;
      const richOk = c.colorBuckets >= 12;
      const seamOk = c.seamRatioX <= 1.8 && c.seamRatioY <= 1.8;
      const sizeOk = c.size[0] === 256 && c.size[1] === 256;
      const ok = opaqueOk && richOk && seamOk && sizeOk;
      if (!ok) failed = true;
      console.log(
        `[check] ${c.id.padEnd(24)} opaque=${c.opaqueRatio.toFixed(3)} colors=${c.colorBuckets} seamX=${c.seamRatioX.toFixed(2)}(${c.edgeDiff[0]}/${c.neighborDiff[0]}) seamY=${c.seamRatioY.toFixed(2)}(${c.edgeDiff[1]}/${c.neighborDiff[1]}) => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }
    if (failed) throw new Error('部分地图贴图像素自检未通过（不透明 / 非纯色 / 无缝 / 尺寸）');
    console.log('[bake-maps] 全部导出与自检通过 →', OUT_DIR);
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
