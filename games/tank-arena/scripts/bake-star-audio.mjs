/**
 * 星阶机制音效烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:star-audio
 * 输出：public/assets/star/audio/ 下 7 个 44.1kHz / 16-bit / 立体声 WAV + star-audio-manifest.json
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'star', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `star-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/starAudio/starAudio.ts';`,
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

try {
  const mod = await import(pathToFileURL(tmpBundle).href);
  console.log('[bake-star-audio] 渲染星阶音效 →', OUT_DIR);

  const clips = {};
  for (const kind of mod.STAR_AUDIO_CLIP_ORDER) {
    const info = mod.STAR_AUDIO_CLIP_INFO[kind];
    const t0 = performance.now();
    const audio = mod.renderStarClip(kind, { sampleRate: SR });
    const renderMs = Math.round(performance.now() - t0);
    const stats = mod.analyzeStarAudio(audio);
    const bytes = mod.encodeStarWav16(audio);
    const expected = 44 + audio.left.length * 4;
    if (bytes.length !== expected) failures.push(`${info.file}: WAV 字节数不符`);
    for (let i = 0; i < audio.left.length; i += 1) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${info.file}: 含 NaN/Infinity`);
        break;
      }
    }
    if (stats.peak > 0.95) failures.push(`${info.file}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.005) failures.push(`${info.file}: 响度过低 rms=${stats.rms}`);
    if (stats.rms > 0.5) failures.push(`${info.file}: 响度过高 rms=${stats.rms}`);
    fs.writeFileSync(path.join(OUT_DIR, info.file), Buffer.from(bytes));
    console.log(
      `  [wav] ${info.file.padEnd(24)} ${(bytes.length / 1024).toFixed(0).padStart(5)} KB  ` +
        `${audio.duration.toFixed(3).padStart(6)}s  peak=${stats.peak.toFixed(3)}  ` +
        `rms=${stats.rms.toFixed(3)}  low=${stats.lowRatio.toFixed(3)}  ` +
        `high=${stats.highRatio.toFixed(3)}  corr=${stats.stereoCorrelation.toFixed(3)}`,
    );
    clips[kind] = {
      kind,
      label: info.label,
      file: info.file,
      loop: info.loop,
      drivenBy: info.drivenBy,
      note: info.note,
      duration: Number(audio.duration.toFixed(6)),
      renderMs,
      stats,
    };
  }

  const manifest = {
    meta: {
      title: '星阶机制音效',
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      designSource: 'src/game/sim.ts（starSpawn / starPickup / starOverdrive / starDrop）',
      synthKernel: 'src/starAudio/starAudio.ts',
      player: 'src/starAudio/starAudioPlayer.ts',
      bakeScript: 'scripts/bake-star-audio.mjs',
      style: '精密沙盘 · 星辉：玻璃钟声 + D 大调琶音 + 轻质星尘噪声',
    },
    brief: mod.STAR_AUDIO_BRIEF,
    order: [...mod.STAR_AUDIO_CLIP_ORDER],
    clips,
  };
  fs.writeFileSync(path.join(OUT_DIR, 'star-audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  if (failures.length > 0) {
    console.error('[bake-star-audio] 质检失败：');
    for (const failure of failures) console.error('  -', failure);
    process.exitCode = 1;
  } else {
    console.log(`[bake-star-audio] 完成：${mod.STAR_AUDIO_CLIP_ORDER.length} 个 WAV + manifest`);
  }
} finally {
  fs.rmSync(tmpBundle, { force: true });
}