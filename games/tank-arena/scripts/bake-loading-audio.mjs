/**
 * 加载界面战斗音效烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:loading-audio（或 node scripts/bake-loading-audio.mjs）
 *
 * 输出目录：public/assets/loading/audio/
 * - cannon-light.wav       玩家主炮
 * - cannon-heavy.wav       敌方重炮
 * - armor-hit.wav          装甲命中
 * - ricochet.wav           跳弹
 * - explosion.wav          坦克殉爆
 * - victory.wav            加载完成确认
 * - stage-tick.wav         阶段推进轻响
 * - loading-combat-demo.wav 全流程演示（便于试听）
 * - loading-audio-manifest.json
 *
 * 说明：运行时加载界面使用 loadingAudio.ts 的纯合成内核直接播放（零资源请求）；
 * 本脚本生成同款 WAV 便于试听、复用与验收。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'loading', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `loading-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `
      export * from './src/loading/loadingAudio.ts';
      export { encodeWav16, analyzeAudio } from './src/chassis/chassisAudio.ts';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: tmpBundle,
  logLevel: 'silent',
});

const SR = 44100;
const failures = [];

function rmsRange(left, right, sr, t0, t1) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(left.length, Math.floor(t1 * sr));
  let sum = 0;
  for (let i = i0; i < i1; i += 1) sum += left[i] * left[i] + right[i] * right[i];
  return i1 > i0 ? Math.sqrt(sum / ((i1 - i0) * 2)) : 0;
}

function mixInto(targetL, targetR, clip, offsetSec) {
  const offset = Math.floor(offsetSec * SR);
  for (let i = 0; i < clip.left.length; i += 1) {
    const idx = offset + i;
    if (idx >= targetL.length) break;
    targetL[idx] += clip.left[i];
    targetR[idx] += clip.right[i];
  }
}

function normalizeStereo(left, right, targetPeak) {
  let peak = 0;
  for (let i = 0; i < left.length; i += 1) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  if (peak <= 1e-6) return;
  const scale = targetPeak / peak;
  for (let i = 0; i < left.length; i += 1) {
    left[i] *= scale;
    right[i] *= scale;
  }
}

try {
  const mod = await import(pathToFileURL(tmpBundle).href);
  console.log(`[bake-loading-audio] 渲染 ${mod.LOADING_SFX_META.length} 个加载界面音效 →`, OUT_DIR);

  const entries = [];
  const clips = new Map();
  for (const meta of mod.LOADING_SFX_META) {
    const audio = mod.renderLoadingSfx(meta.id, SR);
    const bytes = mod.encodeWav16(audio);
    const frames = audio.left.length;
    const expectedFrames = Math.ceil(meta.duration * SR);
    const stats = mod.analyzeAudio(audio);

    if (bytes.length !== 44 + frames * 4) failures.push(`${meta.id}: WAV 字节数不符`);
    if (frames !== expectedFrames) failures.push(`${meta.id}: 帧数不符 ${frames} != ${expectedFrames}`);
    if (!Number.isFinite(stats.peak) || stats.peak > 0.95) failures.push(`${meta.id}: 峰值异常 ${stats.peak}`);
    if (stats.rms < 0.015) failures.push(`${meta.id}: 响度过低 ${stats.rms}`);
    for (let i = 0; i < frames; i += 1) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${meta.id}: 包含 NaN/Infinity`);
        break;
      }
    }

    const fileName = `${meta.id}.wav`;
    fs.writeFileSync(path.join(OUT_DIR, fileName), Buffer.from(bytes));
    clips.set(meta.id, audio);
    entries.push({
      id: meta.id,
      name: meta.name,
      usage: meta.usage,
      file: fileName,
      duration: Number(audio.duration.toFixed(4)),
      frames,
      sampleRate: SR,
      peak: Number(stats.peak.toFixed(4)),
      rms: Number(stats.rms.toFixed(4)),
    });
    console.log(
      `[bake-loading-audio] ${fileName.padEnd(18)} ${audio.duration.toFixed(2)}s  peak=${stats.peak.toFixed(2)}  rms=${stats.rms.toFixed(3)}`,
    );
  }

  // 全流程演示：玩家炮击 → 命中 → 跳弹 → 敌方重炮 → 再次命中 → 殉爆 + 胜利确认
  const demoDuration = 4.2;
  const demoL = new Float32Array(Math.ceil(demoDuration * SR));
  const demoR = new Float32Array(Math.ceil(demoDuration * SR));
  const timeline = [
    ['cannon-light', 0.0],
    ['armor-hit', 0.22],
    ['ricochet', 0.72],
    ['cannon-heavy', 1.12],
    ['cannon-light', 1.62],
    ['armor-hit', 1.84],
    ['explosion', 2.38],
    ['victory', 2.75],
  ];
  for (const [id, start] of timeline) {
    const clip = clips.get(id);
    if (clip) mixInto(demoL, demoR, clip, start);
  }
  normalizeStereo(demoL, demoR, 0.9);
  fs.writeFileSync(
    path.join(OUT_DIR, 'loading-combat-demo.wav'),
    Buffer.from(mod.encodeWav16({ left: demoL, right: demoR, sampleRate: SR })),
  );
  const demoPeak = (() => {
    let peak = 0;
    for (let i = 0; i < demoL.length; i += 1) {
      peak = Math.max(peak, Math.abs(demoL[i]), Math.abs(demoR[i]));
    }
    return peak;
  })();
  console.log(`[bake-loading-audio] loading-combat-demo ${demoDuration.toFixed(1)}s  peak=${demoPeak.toFixed(2)}`);

  if (failures.length) {
    console.error('[bake-loading-audio] 质检失败:');
    for (const failure of failures) console.error(' -', failure);
    process.exitCode = 1;
  } else {
    const manifest = {
      version: 1,
      generatedAt: new Date().toISOString(),
      generator: 'scripts/bake-loading-audio.mjs',
      format: 'PCM WAV (little-endian) / 16-bit / stereo / 44100 Hz',
      runtime: 'LoadingAudio（Web Audio 实时合成，与 WAV 使用同一合成内核）',
      clips: entries,
      demo: {
        file: 'loading-combat-demo.wav',
        duration: demoDuration,
        timeline: timeline.map(([id, at]) => ({ id, at })),
      },
    };
    fs.writeFileSync(
      path.join(OUT_DIR, 'loading-audio-manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    );
    console.log(`[bake-loading-audio] 完成：${entries.length} 个音效 + 演示音轨 + manifest，质检通过`);
  }
} finally {
  fs.rmSync(tmpBundle, { force: true });
}