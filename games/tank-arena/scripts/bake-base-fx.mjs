/**
 * 基地受击与爆炸美术烘焙脚本
 *
 * 用法：npm run bake:base-fx （或 node scripts/bake-base-fx.mjs）
 *
 * 产物目录：public/assets/base-fx/
 * - base-hit-penetrate-player.png / base-hit-penetrate-enemy.png（512×512 RGBA 击穿爆点）
 * - base-hit-deflect-player.png / base-hit-deflect-enemy.png（512×512 RGBA 未击穿偏转爆点）
 * - base-turret-burst.png（512×512 RGBA 炮塔被毁爆点）
 * - base-explosion-player-atlas.png / base-explosion-enemy-atlas.png（2048×1024，4×2 帧翻转书）
 * - base-explosion-scorch.png（512×512 RGBA 殉爆焦痕贴花）
 * - base-fx-sheet.png（1920×1160 美术总览图）
 * - base-fx-atlas.json（帧矩形、锚点、色板、反馈规则与像素自检结果）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'base-fx');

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
  console.log(`[bake-base-fx] Vite dev server: ${baseUrl}`);

  const browserPath = findBrowser();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'base-fx-bake-'));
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
    await cdp.send('Page.navigate', { url: `${baseUrl}/base-fx-preview.html` });

    for (let i = 0; i < 120; i++) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: `window.__baseFxPreviewReady === true`,
        returnByValue: true,
      });
      if (check.result?.value === true) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const evalResult = await cdp.send('Runtime.evaluate', {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const mod = await import('/src/baseFxArt/index.ts');
        const {
          BASE_FX_MASTER_SIZE, BASE_FX_ANCHOR, BASE_FX_TEXTURE_SIZE, BASE_FX_SAFE_RADIUS, BASE_FX_PX_PER_CELL,
          BASE_FX_PALETTE, BASE_FX_FACTIONS, BASE_FX_SPRITES, BASE_FX_FILES, BASE_FX_FEEDBACK, BASE_FX_MODEL,
          BASE_HIT_IMPACTS, BASE_TURRET_BURST, BASE_BREACH_STATES, BASE_AMBIENT_RULES,
          BASE_EXPLOSION_FRAMES, BASE_EXPLOSION_SPEC, BASE_EXPLOSION_FRAME_SIZE, BASE_EXPLOSION_ANCHOR,
          BASE_EXPLOSION_FRAME_COUNT, BASE_EXPLOSION_COLS, BASE_EXPLOSION_ROWS,
          BASE_SCORCH_SPEC, BASE_SCORCH_SIZE, BASE_SCORCH_ANCHOR,
          renderBaseFxSpriteCanvas, renderBaseExplosionFrameCanvas, renderBaseExplosionAtlasCanvas,
          renderBaseExplosionScorchCanvas, renderBaseFxSheetCanvas,
        } = mod;

        const S = BASE_FX_TEXTURE_SIZE; // 512
        const HALF = S / 2;
        const toDataUrl = (c) => c.toDataURL('image/png');

        function analyze(canvas, maxRadius) {
          const w = canvas.width;
          const h = canvas.height;
          const data = canvas.getContext('2d').getImageData(0, 0, w, h).data;
          const cornerAlpha = [
            data[3],
            data[(w - 1) * 4 + 3],
            data[(h - 1) * w * 4 + 3],
            data[((h - 1) * w + w - 1) * 4 + 3],
          ];
          let minX = w, minY = h, maxX = -1, maxY = -1, opaque = 0, solid = 0, outsideRadius = 0;
          const cx = w / 2;
          const cy = h / 2;
          const r2 = maxRadius * maxRadius;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              const idx = (y * w + x) * 4;
              if (data[idx + 3] > 8) {
                opaque++;
                if (data[idx + 3] > 200) solid++;
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
                const dx = x + 0.5 - cx;
                const dy = y + 0.5 - cy;
                if (dx * dx + dy * dy > r2) outsideRadius++;
              }
            }
          }
          return { cornerAlpha, bounds: { minX, minY, maxX, maxY }, opaque, solid, outsideRadius, data };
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

        /* ───────────── 1. 受击 / 炮塔爆点贴图（5 张 512） ───────────── */
        const sprites = {};
        const spriteChecks = [];
        const spriteData = {};
        for (const sprite of BASE_FX_SPRITES) {
          const canvas = renderBaseFxSpriteCanvas(sprite.key, S);
          sprites[sprite.file] = toDataUrl(canvas);
          const info = analyze(canvas, HALF - 6);
          spriteData[sprite.key] = info.data;
          spriteChecks.push({
            key: sprite.key,
            file: sprite.file,
            cornerAlpha: info.cornerAlpha,
            bounds: info.bounds,
            opaque: info.opaque,
            outsideRadius: info.outsideRadius,
          });
        }

        /* ───────────── 2. 爆炸 8 帧 + 双方图集（2048×1024） ───────────── */
        const atlases = {};
        const frames = {};
        const frameChecks = [];
        const frameData = {};
        for (const side of ['player', 'enemy']) {
          const atlasCanvas = renderBaseExplosionAtlasCanvas(BASE_EXPLOSION_FRAME_SIZE, side);
          atlases[side] = toDataUrl(atlasCanvas);
          frames[side] = [];
          for (let i = 0; i < BASE_EXPLOSION_FRAME_COUNT; i++) {
            const canvas = renderBaseExplosionFrameCanvas(i, BASE_EXPLOSION_FRAME_SIZE, side);
            frames[side].push(toDataUrl(canvas));
            const info = analyze(canvas, 250);
            frameData[side + ':' + i] = info.data;
            frameChecks.push({
              side,
              index: i,
              cornerAlpha: info.cornerAlpha,
              bounds: info.bounds,
              opaque: info.opaque,
              solid: info.solid,
              outsideRadius: info.outsideRadius,
            });
          }
        }

        /* ───────────── 3. 殉爆焦痕（512） ───────────── */
        const scorchCanvas = renderBaseExplosionScorchCanvas(BASE_SCORCH_SIZE, 0.85);
        const scorch = toDataUrl(scorchCanvas);
        const scorchInfo = analyze(scorchCanvas, 250);
        const scorchData = scorchInfo.data;
        const scorchCheck = {
          cornerAlpha: scorchInfo.cornerAlpha,
          bounds: scorchInfo.bounds,
          opaque: scorchInfo.opaque,
          outsideRadius: scorchInfo.outsideRadius,
        };

        /* ───────────── 4. 总览图 ───────────── */
        const sheet = toDataUrl(renderBaseFxSheetCanvas());

        /* ───────────── 5. 差异校验 ───────────── */
        const diff = {
          hitPenetratePlayerVsEnemy: diffPixels(spriteData['hit-penetrate-player'], spriteData['hit-penetrate-enemy']),
          hitDeflectPlayerVsEnemy: diffPixels(spriteData['hit-deflect-player'], spriteData['hit-deflect-enemy']),
          hitPenetrateVsDeflect: diffPixels(spriteData['hit-penetrate-player'], spriteData['hit-deflect-player']),
          explosionPlayerVsEnemy: diffPixels(frameData['player:0'], frameData['enemy:0']),
          explosionFrame0VsFrame7: diffPixels(frameData['player:0'], frameData['player:7']),
          explosionFrame2VsFrame5: diffPixels(frameData['player:2'], frameData['player:5']),
          scorchVsTransparent: 0,
        };

        const meta = {
          model: BASE_FX_MODEL,
          masterSize: BASE_FX_MASTER_SIZE,
          anchorMaster: { x: BASE_FX_ANCHOR[0], y: BASE_FX_ANCHOR[1] },
          anchor: { x: BASE_FX_ANCHOR[0] * 4, y: BASE_FX_ANCHOR[1] * 4 },
          textureSize: S,
          textureScale: S / BASE_FX_MASTER_SIZE,
          safeRadius: BASE_FX_SAFE_RADIUS,
          pxPerCell: BASE_FX_PX_PER_CELL,
          palette: BASE_FX_PALETTE,
          factions: BASE_FX_FACTIONS,
          hitImpacts: BASE_HIT_IMPACTS,
          turretBurst: BASE_TURRET_BURST,
          breach: BASE_BREACH_STATES,
          ambient: BASE_AMBIENT_RULES,
          feedback: BASE_FX_FEEDBACK,
          explosion: {
            ...BASE_EXPLOSION_SPEC,
            frameSize: BASE_EXPLOSION_FRAME_SIZE,
            anchor: { x: BASE_EXPLOSION_ANCHOR[0], y: BASE_EXPLOSION_ANCHOR[1] },
            cols: BASE_EXPLOSION_COLS,
            rows: BASE_EXPLOSION_ROWS,
            frameCount: BASE_EXPLOSION_FRAME_COUNT,
            frames: BASE_EXPLOSION_FRAMES,
          },
          scorch: {
            ...BASE_SCORCH_SPEC,
            size: BASE_SCORCH_SIZE,
            anchor: { x: BASE_SCORCH_ANCHOR[0], y: BASE_SCORCH_ANCHOR[1] },
          },
          sprites: BASE_FX_SPRITES,
          files: BASE_FX_FILES,
        };

        return {
          sprites, atlases, frames, scorch, sheet, meta,
          spriteChecks, frameChecks, scorchCheck, diff,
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
      console.log(`[bake-base-fx] ${name} (${(buf.length / 1024).toFixed(1)} KB)`);
    };

    for (const [file, dataUrl] of Object.entries(data.sprites)) savePng(file, dataUrl);
    savePng('base-explosion-player-atlas.png', data.atlases.player);
    savePng('base-explosion-enemy-atlas.png', data.atlases.enemy);
    savePng('base-explosion-scorch.png', data.scorch);
    savePng('base-fx-sheet.png', data.sheet);

    /* ───────────── 像素自检 ───────────── */
    let failed = false;

    for (const c of data.spriteChecks) {
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const inside = c.outsideRadius === 0;
      const opaqueOk = c.opaque > 9000;
      const ok = cornersOk && inside && opaqueOk;
      if (!ok) failed = true;
      console.log(
        `[check] sprite ${c.key}: cornersTransparent=${cornersOk} withinSafeRadius=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }

    for (const side of ['player', 'enemy']) {
      const sideFrames = data.frameChecks.filter((c) => c.side === side);
      const opaqueByIndex = sideFrames.map((c) => c.opaque);
      for (const c of sideFrames) {
        const cornersOk = c.cornerAlpha.every((a) => a === 0);
        const inside = c.outsideRadius === 0;
        const opaqueOk = c.opaque > 1800;
        const ok = cornersOk && inside && opaqueOk;
        if (!ok) failed = true;
        console.log(
          `[check] explosion ${side} #${c.index}: cornersTransparent=${cornersOk} withinMaxRadius=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} => ${ok ? 'PASS' : 'FAIL'}`,
        );
      }
      const solidByIndex = sideFrames.map((c) => c.solid);
      const peakSolid = Math.max(solidByIndex[2], solidByIndex[3]);
      const peakOk = peakSolid > solidByIndex[0] && peakSolid > solidByIndex[7];
      if (!peakOk) failed = true;
      console.log(
        `[check] explosion ${side} peakSolid: max(frame2=${solidByIndex[2]}, frame3=${solidByIndex[3]})=${peakSolid} > frame0(${solidByIndex[0]}) && > frame7(${solidByIndex[7]}) => ${peakOk ? 'PASS' : 'FAIL'}`,
      );
    }

    {
      const c = data.scorchCheck;
      const cornersOk = c.cornerAlpha.every((a) => a === 0);
      const inside = c.outsideRadius === 0;
      const opaqueOk = c.opaque > 30000;
      const ok = cornersOk && inside && opaqueOk;
      if (!ok) failed = true;
      console.log(
        `[check] scorch: cornersTransparent=${cornersOk} withinMaxRadius=${inside} [${c.bounds.minX},${c.bounds.minY}..${c.bounds.maxX},${c.bounds.maxY}] opaquePx=${c.opaque} => ${ok ? 'PASS' : 'FAIL'}`,
      );
    }

    const diffChecks = [
      ['hitPenetratePlayerVsEnemy', 200],
      ['hitDeflectPlayerVsEnemy', 200],
      ['hitPenetrateVsDeflect', 3000],
      ['explosionPlayerVsEnemy', 800],
      ['explosionFrame0VsFrame7', 5000],
      ['explosionFrame2VsFrame5', 8000],
    ];
    for (const [key, min] of diffChecks) {
      const value = data.diff[key];
      const ok = value >= min;
      if (!ok) failed = true;
      console.log(`[check] diff ${key}: diffPx=${value} (min ${min}) => ${ok ? 'PASS' : 'FAIL'}`);
    }

    if (failed) {
      throw new Error('部分像素自检未通过，请检查上方 [check] 输出');
    }

    /* ───────────── 写入图集元数据 JSON ───────────── */
    const meta = data.meta;
    const S = meta.textureSize;
    const atlasJson = {
      meta: {
        name: 'base-fx',
        format: 'RGBA',
        generatedBy: 'scripts/bake-base-fx.mjs',
        masterSize: meta.masterSize,
        anchor: meta.anchor,
        anchorMaster: meta.anchorMaster,
        textureSize: S,
        textureScale: meta.textureScale,
        safeRadius: meta.safeRadius,
        pxPerCell: meta.pxPerCell,
        palette: meta.palette,
        factions: meta.factions,
        feedback: meta.feedback,
        hitImpacts: meta.hitImpacts,
        turretBurst: meta.turretBurst,
        breach: meta.breach,
        ambient: meta.ambient,
        explosion: meta.explosion,
        scorch: meta.scorch,
        checks: {
          sprites: data.spriteChecks.map((c) => ({
            key: c.key,
            file: c.file,
            bounds: c.bounds,
            opaquePx: c.opaque,
            cornersTransparent: c.cornerAlpha.every((a) => a === 0),
            withinSafeRadius: c.outsideRadius === 0,
          })),
          explosion: data.frameChecks.map((c) => ({
            side: c.side,
            index: c.index,
            bounds: c.bounds,
            opaquePx: c.opaque,
            cornersTransparent: c.cornerAlpha.every((a) => a === 0),
            withinMaxRadius: c.outsideRadius === 0,
          })),
          scorch: {
            bounds: data.scorchCheck.bounds,
            opaquePx: data.scorchCheck.opaque,
            cornersTransparent: data.scorchCheck.cornerAlpha.every((a) => a === 0),
            withinMaxRadius: data.scorchCheck.outsideRadius === 0,
          },
          diff: data.diff,
        },
      },
      sprites: Object.fromEntries(
        meta.sprites.map((s) => {
          const check = data.spriteChecks.find((c) => c.key === s.key);
          return [
            s.key,
            {
              file: s.file,
              group: s.group,
              side: s.side,
              kind: s.kind,
              label: s.label,
              nameEn: s.nameEn,
              accent: s.accent,
              size: { w: S, h: S },
              anchor: meta.anchor,
              bounds: check?.bounds ?? null,
              note: s.note,
            },
          ];
        }),
      ),
      explosion: {
        playerAtlas: 'base-explosion-player-atlas.png',
        enemyAtlas: 'base-explosion-enemy-atlas.png',
        atlasWidth: meta.explosion.atlasWidth,
        atlasHeight: meta.explosion.atlasHeight,
        cols: meta.explosion.cols,
        rows: meta.explosion.rows,
        frameCount: meta.explosion.frameCount,
        frameSize: meta.explosion.frameSize,
        frameDuration: meta.explosion.frameDuration,
        totalDuration: meta.explosion.totalDuration,
        hold: meta.explosion.hold,
        life: meta.explosion.life,
        anchor: meta.explosion.anchor,
        maxRadius: meta.explosion.maxRadius,
        frames: meta.explosion.frames.map((f) => ({
          index: f.index,
          key: f.key,
          label: f.label,
          time: f.time,
          rect: {
            x: (f.index % meta.explosion.cols) * meta.explosion.frameSize,
            y: Math.floor(f.index / meta.explosion.cols) * meta.explosion.frameSize,
            w: meta.explosion.frameSize,
            h: meta.explosion.frameSize,
          },
        })),
      },
      scorch: {
        file: 'base-explosion-scorch.png',
        size: meta.scorch.size,
        anchor: meta.scorch.anchor,
        maxRadius: meta.scorch.maxRadius,
        crackCount: meta.scorch.crackCount,
        hotCrackCount: meta.scorch.hotCrackCount,
        shardCount: meta.scorch.shardCount,
      },
      files: meta.files,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'base-fx-atlas.json'), JSON.stringify(atlasJson, null, 2) + '\n', 'utf8');
    console.log('[bake-base-fx] base-fx-atlas.json');
    console.log('[bake-base-fx] 全部导出与自检通过 →', OUT_DIR);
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
