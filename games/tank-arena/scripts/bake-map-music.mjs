/**
 * 7 张地图环境音乐烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:map-music   （或 node scripts/bake-map-music.mjs）
 *
 * 输出目录：public/assets/maps/audio/
 * 每张地图（desert / plains / snow / volcano / city / neon / future）各 1 首无缝循环环境音乐，共 7 个 44.1kHz 16-bit 立体声 WAV：
 *   - <biome>-ambient.wav   环境音乐（慢速铺底 + 主题旋律 + 地貌噪声床，适合平时探索/布阵）
 * 以及 map-music-manifest.json（曲目索引、调式、速度、循环时长、频谱/接缝/响度质检指标）。
 * 战斗音乐统一由 battle-redesign 烘焙脚本维护，不在本脚本范围内。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'maps', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `map-music-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/maps/mapMusic.ts';`,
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

const mod = await import(pathToFileURL(tmpBundle).href);
const SR = mod.MAP_MUSIC_SAMPLE_RATE;
const failures = [];
const mapOrder = [...mod.MAP_MUSIC_BIOME_ORDER];

function rmsWindow(buf, sr, t0, t1) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(buf.length, Math.floor(t1 * sr));
  let s = 0;
  for (let i = i0; i < i1; i++) s += buf[i] * buf[i];
  return i1 > i0 ? Math.sqrt(s / (i1 - i0)) : 0;
}

try {
  console.log('[bake-map-music] 渲染 7 张地图环境音乐 →', OUT_DIR);
  const manifestMaps = {};
  const summary = [];

  for (const biome of mapOrder) {
    const style = mod.getMapMusicStyle(biome);
    const entry = {
      name: style.name,
      style: {
        ambientTitle: style.ambientTitle,
        keyName: style.keyName,
        ambientBpm: style.ambientBpm,
        bars: style.bars,
        ambientInstrumentation: style.ambientInstrumentation,
        ambientNote: style.ambientNote,
      },
    };
    console.log(`\n[bake-map-music] ${style.name}（${biome}）· ${style.keyName}`);

    const audio = mod.renderMapMusic(biome, SR);
    const bytes = mod.encodeMapMusicWav16(audio);
    const expectedBytes = 44 + audio.left.length * 4;
    const fileName = `${biome}-ambient.wav`;
    if (bytes.length !== expectedBytes) failures.push(`${fileName}: WAV 字节数不符 ${bytes.length} != ${expectedBytes}`);
    for (let i = 0; i < audio.left.length; i++) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${fileName}: 含 NaN/Infinity`);
        break;
      }
    }
    const stats = mod.analyzeMapMusic(audio);
    if (stats.peak > 0.95) failures.push(`${fileName}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.02) failures.push(`${fileName}: 响度过低 rms=${stats.rms}`);
    if (stats.rms > 0.45) failures.push(`${fileName}: 响度过高 rms=${stats.rms}`);
    if (stats.seamJumpRatio > 2.5) failures.push(`${fileName}: 循环接缝跳变过大 seam=${stats.seamJumpRatio}`);
    if (stats.stereoCorrelation > 0.995) failures.push(`${fileName}: 立体声几乎无宽度 corr=${stats.stereoCorrelation}`);
    // 首尾 50ms 的 RMS 应保持在同一量级（避免循环点突然静音/爆音）
    const headRms = rmsWindow(audio.left, SR, 0, 0.05);
    const tailRms = rmsWindow(audio.left, SR, audio.duration - 0.05, audio.duration);
    if (tailRms < 0.002 || headRms < 0.002) failures.push(`${fileName}: 循环首尾出现静音 head=${headRms.toFixed(4)} tail=${tailRms.toFixed(4)}`);
    fs.writeFileSync(path.join(OUT_DIR, fileName), Buffer.from(bytes));
    const durationSec = Number(audio.duration.toFixed(4));
    console.log(
      `  [wav] ${fileName.padEnd(22)} ${(bytes.length / 1024 / 1024).toFixed(2).padStart(5)} MB  ${durationSec.toFixed(3).padStart(7)}s  ${audio.bpm} BPM  ` +
        `peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)} seam=${stats.seamJumpRatio.toFixed(2)} centroid=${stats.spectralCentroid.toFixed(0)}Hz ` +
        `low=${stats.lowBandRatio.toFixed(2)} high=${stats.highBandRatio.toFixed(3)} dyn=${stats.energyVariation.toFixed(3)}`,
    );
    entry.ambient = {
      file: fileName,
      title: style.ambientTitle,
      bpm: audio.bpm,
      bars: audio.bars,
      loopBeats: audio.bars * 4,
      duration: durationSec,
      sampleRate: SR,
      loop: true,
      note: style.ambientNote,
      stats,
    };
    summary.push({ biome, stats, duration: durationSec, bpm: audio.bpm });
    manifestMaps[biome] = entry;
  }

  // 7 张地图风格区分度：环境曲之间的谱质心/时长/调式应有可测差异
  const centroids = summary.map((s) => s.stats.spectralCentroid);
  if (Math.max(...centroids) - Math.min(...centroids) < 80) {
    failures.push(`7 张地图环境曲频谱质心过于接近: ${centroids.map((c) => c.toFixed(0)).join(' / ')}`);
  }
  const styleKeys = new Set(mapOrder.map((b) => mod.getMapMusicStyle(b).keyName));
  if (styleKeys.size < 6) failures.push(`地图调式区分不足，仅 ${styleKeys.size} 种`);

  const manifest = {
    meta: {
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      format: 'PCM WAV (little-endian)',
      musicKernelModule: 'src/maps/mapMusic.ts（7 张地图环境音乐纯合成内核）',
      playerModule: 'src/maps/mapMusicPlayer.ts（Web Audio 无缝循环播放）',
      previewPage: '/map-music.html',
      loopRule:
        '每个 WAV 是整段无缝循环素材：播放时 loop=true，播到 duration 即回到 0，无淡入淡出；渲染采用三周期连续合成后截取中间周期，接缝处采样连续',
    },
    mapOrder,
    maps: manifestMaps,
    diagnostics: {
      trackCount: summary.length,
      ambientCentroidRangeHz: [Math.min(...centroids), Math.max(...centroids)].map((v) => Number(v.toFixed(1))),
      totalDurationSec: Number(summary.reduce((a, s) => a + s.duration, 0).toFixed(2)),
    },
  };

  fs.writeFileSync(path.join(OUT_DIR, 'map-music-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\n[bake-map-music] 已生成 ${summary.length} 首环境循环音乐（总时长 ${manifest.diagnostics.totalDurationSec}s）与 map-music-manifest.json`);

  if (failures.length > 0) {
    console.error('\n[bake-map-music] 质检未通过:');
    for (const f of failures) console.error('  - ' + f);
    process.exitCode = 1;
  } else {
    console.log('[bake-map-music] 全部 7 首 WAV 的接缝/响度/频谱质检通过！');
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // Windows 文件句柄延迟释放时留由系统临时目录清理
  }
}
