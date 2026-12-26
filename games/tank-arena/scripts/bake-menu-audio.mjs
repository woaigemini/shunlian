/**
 * 独立主菜单界面配乐与音效烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:menu-audio   （或 node scripts/bake-menu-audio.mjs）
 *
 * 输出目录：public/assets/menu/audio/
 *   - 5 首界面配乐无缝循环 WAV（44.1kHz 16-bit 立体声）：home / match / bot / garage / settings .wav
 *   - 16 个界面音效 WAV（44.1kHz 16-bit 立体声，L=R）：sfx-<id>.wav
 *   - menu-audio-manifest.json（曲目设定、音效清单、循环时长、频谱 / 接缝 / 响度质检指标）
 *
 * 质检硬约束（与项目战斗音乐一致，防止出现明亮欢快气氛）：
 *   小调 / 弗里几亚调式 · 频谱质心 < 1500 Hz · 低频（<250Hz）占比 ≥ 0.6 · 高频（>2.5kHz）占比 < 0.08
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'menu', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `menu-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/menuUi/menuMusic.ts'; export * from './src/menuUi/menuSfx.ts'; export { analyzeMapMusic, encodeMapMusicWav16 } from './src/maps/mapMusic.ts';`,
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
const SR = 44100;
const failures = [];

/** 接缝跳变在全部相邻采样差中的分位（0..1；越小越平滑） */
function seamPercentileOf(audio) {
  const { left, right } = audio;
  const n = left.length;
  const seam = (Math.abs(left[0] - left[n - 1]) + Math.abs(right[0] - right[n - 1])) * 0.5;
  let smaller = 0;
  for (let i = 0; i < n; i += 1) {
    const p = i === 0 ? n - 1 : i - 1;
    const step = (Math.abs(left[i] - left[p]) + Math.abs(right[i] - right[p])) * 0.5;
    if (step < seam) smaller += 1;
  }
  return smaller / n;
}

try {
  console.log(`[bake-menu-audio] 渲染 ${mod.MENU_MUSIC_TRACKS.length} 首界面配乐 + ${mod.MENU_SFX_META.length} 个界面音效 →`, OUT_DIR);
  const tracks = [];
  const summary = [];

  for (const meta of mod.MENU_MUSIC_TRACKS) {
    const fileName = `${meta.id}.wav`;
    const t0 = performance.now();
    const audio = mod.renderMenuMusic(meta.id, SR);
    const renderMs = Math.round(performance.now() - t0);
    const bytes = mod.encodeMapMusicWav16(audio);
    const stats = mod.analyzeMapMusic(audio);
    const seamPercentile = Number(seamPercentileOf(audio).toFixed(5));
    const frames = audio.left.length;
    const duration = Number(audio.duration.toFixed(4));
    const expectedFrames = Math.round(((meta.bars * 4 * 60) / meta.bpm) * SR);

    // ── 基础质检 ──
    if (bytes.length !== 44 + frames * 4) failures.push(`${fileName}: WAV 字节数不符 ${bytes.length} != ${44 + frames * 4}`);
    if (frames !== expectedFrames) failures.push(`${fileName}: 帧数不符 ${frames} != ${expectedFrames}（BPM × 小节公式）`);
    if (audio.sampleRate !== SR) failures.push(`${fileName}: 采样率不符 ${audio.sampleRate}`);
    for (let i = 0; i < frames; i += 1) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${fileName}: 含 NaN/Infinity`);
        break;
      }
    }
    if (stats.peak > 0.95) failures.push(`${fileName}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.12 || stats.rms > 0.42) failures.push(`${fileName}: 响度超出范围 rms=${stats.rms}`);
    if (stats.seamJumpRatio >= 3) failures.push(`${fileName}: 循环接缝跳变比过大 seam=${stats.seamJumpRatio}`);
    if (seamPercentile >= 0.995) failures.push(`${fileName}: 接缝跳变过于突兀 percentile=${seamPercentile}`);
    if (stats.stereoCorrelation > 0.995) failures.push(`${fileName}: 立体声几乎无宽度 corr=${stats.stereoCorrelation}`);

    // ── 硬约束：调式与频谱（防止出现明亮欢快气氛） ──
    if (!/小调|弗里几亚/.test(meta.keyName)) failures.push(`${meta.id}: 调式说明未注明小调 / 弗里几亚（${meta.keyName}）`);
    if (!(stats.spectralCentroid < 1500)) failures.push(`${meta.id}: 频谱质心过高 centroid=${stats.spectralCentroid}Hz（需 < 1500）`);
    if (!(stats.lowBandRatio >= 0.6)) failures.push(`${meta.id}: 低频占比不足 low=${stats.lowBandRatio}（需 ≥ 0.6）`);
    if (!(stats.highBandRatio < 0.08)) failures.push(`${meta.id}: 高频占比过高 high=${stats.highBandRatio}（需 < 0.08）`);

    fs.writeFileSync(path.join(OUT_DIR, fileName), Buffer.from(bytes));
    const entry = {
      ...meta,
      file: fileName,
      duration,
      frames,
      sampleRate: SR,
      loop: true,
      renderMs,
      stats: { ...stats, seamPercentile },
    };
    tracks.push(entry);
    summary.push({ id: meta.id, duration, stats });

    console.log(
      `  [wav] ${fileName.padEnd(12)} ${(bytes.length / 1024 / 1024).toFixed(2).padStart(5)} MB  ${duration.toFixed(2).padStart(6)}s  ${String(meta.bpm).padStart(3)} BPM  ` +
        `peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)} seam=${stats.seamJumpRatio.toFixed(2)}/${seamPercentile.toFixed(3)} ` +
        `centroid=${stats.spectralCentroid.toFixed(0)}Hz low=${stats.lowBandRatio.toFixed(2)} high=${stats.highBandRatio.toFixed(3)} dyn=${stats.energyVariation.toFixed(3)} corr=${stats.stereoCorrelation.toFixed(2)}`,
    );
  }

  // ── 风格多样性自检 ──
  const keyCount = new Set(mod.MENU_MUSIC_TRACKS.map((v) => v.keyName)).size;
  const bpmCount = new Set(mod.MENU_MUSIC_TRACKS.map((v) => v.bpm)).size;
  const centroids = summary.map((s) => s.stats.spectralCentroid);
  const centroidSpread = Math.max(...centroids) - Math.min(...centroids);
  if (keyCount < 5) failures.push(`调式区分不足，仅 ${keyCount} 种`);
  if (bpmCount < 4) failures.push(`速度区分不足，仅 ${bpmCount} 种 BPM`);
  if (centroidSpread < 120) failures.push(`频谱质心区分不足：${centroids.map((c) => c.toFixed(0)).join(' / ')}`);

  // ── 界面音效烘焙 ──
  const sfx = [];
  for (const meta of mod.MENU_SFX_META) {
    const fileName = `sfx-${meta.id}.wav`;
    const audio = mod.renderMenuSfx(meta.id, SR);
    const bytes = mod.encodeMapMusicWav16(audio);
    const frames = audio.left.length;
    const expectedFrames = Math.ceil(meta.duration * SR);
    let peak = 0;
    let sumSq = 0;
    for (let i = 0; i < frames; i += 1) {
      const l = audio.left[i];
      const r = audio.right[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) {
        failures.push(`${fileName}: 含 NaN/Infinity`);
        break;
      }
      peak = Math.max(peak, Math.abs(l), Math.abs(r));
      sumSq += (l * l + r * r) * 0.5;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, frames));
    const head = Math.abs(audio.left[0]);
    const tail = Math.abs(audio.left[frames - 1]);
    if (frames !== expectedFrames) failures.push(`${fileName}: 帧数不符 ${frames} != ${expectedFrames}`);
    if (bytes.length !== 44 + frames * 4) failures.push(`${fileName}: WAV 字节数不符`);
    if (Math.abs(peak - meta.targetPeak) > 0.02) failures.push(`${fileName}: 峰值未归一化到目标 ${peak.toFixed(3)} != ${meta.targetPeak}`);
    if (head > 0.02) failures.push(`${fileName}: 起始采样未归零 head=${head.toFixed(4)}`);
    if (tail > 0.02) failures.push(`${fileName}: 末尾采样未归零 tail=${tail.toFixed(4)}`);
    if (!(meta.duration >= 0.03 && meta.duration <= 2.0)) failures.push(`${fileName}: 时长异常 ${meta.duration}s`);

    fs.writeFileSync(path.join(OUT_DIR, fileName), Buffer.from(bytes));
    sfx.push({
      ...meta,
      file: fileName,
      frames,
      sampleRate: SR,
      channels: 2,
      peak: Number(peak.toFixed(4)),
      rms: Number(rms.toFixed(4)),
    });
    console.log(
      `  [sfx] ${fileName.padEnd(22)} ${String(frames).padStart(6)} 帧  ${meta.duration.toFixed(2).padStart(5)}s  peak=${peak.toFixed(3)} rms=${rms.toFixed(3)}  ${meta.name}`,
    );
  }

  const manifest = {
    meta: {
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      format: 'PCM WAV (little-endian)',
      module: 'src/menuUi/menuMusic.ts（五界面配乐合成内核）+ src/menuUi/menuSfx.ts（界面音效合成内核）',
      player: 'src/menuUi/menuAudio.ts（Web Audio 播放器：切屏交叉淡入淡出 / 音量总线 / 音效池）',
      previewPage: '/menu.html',
      bakeCommand: 'npm run bake:menu-audio',
      loopRule:
        '每首配乐 WAV 是整段无缝循环素材：播放时 loop=true，播到 duration 即回到 0，无淡入淡出；渲染采用三周期连续合成后截取中间周期，接缝处采样连续',
      moodRule:
        '全部配乐采用小调 / 弗里几亚调式，低沉克制、有战术压迫感；频谱硬约束：质心 < 1500Hz、低频（<250Hz）占比 ≥ 0.6、高频（>2.5kHz）占比 < 0.08',
      screenRule: 'home=主菜单 / match=匹配对战 / bot=人机对战 / garage=坦克库 / settings=设置，切屏时旧曲淡出、新曲淡入',
    },
    order: tracks.map((v) => v.id),
    tracks,
    sfx,
    diagnostics: {
      trackCount: tracks.length,
      sfxCount: sfx.length,
      totalDurationSec: Number(summary.reduce((a, s) => a + s.duration, 0).toFixed(2)),
      centroidRangeHz: [Number(Math.min(...centroids).toFixed(1)), Number(Math.max(...centroids).toFixed(1))],
      bpmRange: [Math.min(...mod.MENU_MUSIC_TRACKS.map((v) => v.bpm)), Math.max(...mod.MENU_MUSIC_TRACKS.map((v) => v.bpm))],
      uniqueKeys: keyCount,
      uniqueBpms: bpmCount,
    },
  };

  fs.writeFileSync(path.join(OUT_DIR, 'menu-audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(
    `\n[bake-menu-audio] 已生成 ${tracks.length} 首界面配乐（总时长 ${manifest.diagnostics.totalDurationSec}s）+ ${sfx.length} 个音效与 menu-audio-manifest.json`,
  );

  if (failures.length > 0) {
    console.error('\n[bake-menu-audio] 质检未通过:');
    for (const f of failures) console.error('  - ' + f);
    process.exitCode = 1;
  } else {
    console.log(`[bake-menu-audio] 全部 ${tracks.length} 首配乐与 ${sfx.length} 个音效的接缝/响度/频谱/调式硬约束质检通过！`);
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // Windows 文件句柄延迟释放时留由系统临时目录清理
  }
}
