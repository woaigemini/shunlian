/**
 * 战斗音乐重设计烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:battle-music   （或 node scripts/bake-battle-music.mjs）
 *
 * 输出目录：public/assets/maps/battle-redesign/
 *   - 6 个 44.1kHz 16-bit 立体声无缝循环 WAV：<id>.wav
 *     （V1/V2/V4 完整版 + V6 仅第一段循环 + V7/V9 仅前两段循环、惊吓前纯静音）
 *   - battle-music-manifest.json（曲目设定、段落结构、循环时长、频谱/接缝/响度质检指标与惊吓静音弧线指标）
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'maps', 'battle-redesign');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `battle-music-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/battleMusicLab/index.ts'; export { analyzeMapMusic, encodeMapMusicWav16 } from './src/maps/mapMusic.ts';`,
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

/** 区间 RMS（左右声道平均功率） */
function rmsRange(audio, t0, t1) {
  const { left, right, sampleRate } = audio;
  const i0 = Math.max(0, Math.floor(t0 * sampleRate));
  const i1 = Math.min(left.length, Math.floor(t1 * sampleRate));
  let s = 0;
  for (let i = i0; i < i1; i += 1) s += (left[i] * left[i] + right[i] * right[i]) * 0.5;
  return i1 > i0 ? Math.sqrt(s / (i1 - i0)) : 0;
}

/** 区间峰值（左右声道最大绝对值） */
function peakRange(audio, t0, t1) {
  const { left, right, sampleRate } = audio;
  const i0 = Math.max(0, Math.floor(t0 * sampleRate));
  const i1 = Math.min(left.length, Math.floor(t1 * sampleRate));
  let peak = 0;
  for (let i = i0; i < i1; i += 1) {
    const al = Math.abs(left[i]);
    const ar = Math.abs(right[i]);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
  }
  return peak;
}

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
  console.log(`[bake-battle-music] 渲染 ${mod.BATTLE_VARIANTS.length} 首保留的战斗音乐重设计原型 →`, OUT_DIR);
  const variants = [];
  const summary = [];

  for (const meta of mod.BATTLE_VARIANTS) {
    const renderer = mod.BATTLE_VARIANT_RENDERERS[meta.id];
    const fileName = `${meta.id}.wav`;
    if (!renderer) {
      failures.push(`${meta.id}: 缺少渲染器`);
      continue;
    }
    const t0 = performance.now();
    const audio = renderer(SR);
    const renderMs = Math.round(performance.now() - t0);
    const bytes = mod.encodeMapMusicWav16(audio);
    const stats = mod.analyzeMapMusic(audio);
    const seamPercentile = Number(seamPercentileOf(audio).toFixed(5));
    const frames = audio.left.length;
    const duration = Number(audio.duration.toFixed(4));
    const expectedFrames = Math.round(((meta.bars * meta.beatsPerBar * 60) / meta.bpm) * SR);

    // ── 质检 ──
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
    if (stats.rms < 0.15 || stats.rms > 0.42) failures.push(`${fileName}: 响度超出范围 rms=${stats.rms}`);
    if (stats.seamJumpRatio >= 3) failures.push(`${fileName}: 循环接缝跳变比过大 seam=${stats.seamJumpRatio}`);
    if (seamPercentile >= 0.995) failures.push(`${fileName}: 接缝跳变过于突兀 percentile=${seamPercentile}`);
    if (stats.stereoCorrelation > 0.995) failures.push(`${fileName}: 立体声几乎无宽度 corr=${stats.stereoCorrelation}`);

    // ── 段落结构自检：必须从 0 连续覆盖到曲尾 ──
    if (meta.structure.length === 0 || meta.structure[0].startBar !== 0) failures.push(`${meta.id}: structure 必须从第 0 小节开始`);
    for (let k = 0; k < meta.structure.length; k += 1) {
      const sec = meta.structure[k];
      if (!(sec.endBar > sec.startBar)) failures.push(`${meta.id}: structure 段落 ${sec.name} 区间非法`);
      if (k > 0 && sec.startBar !== meta.structure[k - 1].endBar) failures.push(`${meta.id}: structure 段落 ${sec.name} 与前段不连续`);
    }
    if (meta.structure.length > 0 && meta.structure[meta.structure.length - 1].endBar !== meta.bars) {
      failures.push(`${meta.id}: structure 未覆盖到曲尾`);
    }

    // ── 接触惊吓弧线（仅 V7/V9）：低音量潜伏 → 惊吓重击跃升 → 余波段推进 → 平稳接回潜伏 ──
    let arc = null;
    if (typeof meta.contactShockBar === 'number') {
      const barSec = (60 / meta.bpm) * meta.beatsPerBar;
      const shockT = meta.contactShockBar * barSec;
      const introRms = Number(rmsRange(audio, 0, shockT - 0.08).toFixed(4));
      const preRms = Number(rmsRange(audio, shockT - 0.4, shockT - 0.02).toFixed(4));
      const shockRms = Number(rmsRange(audio, shockT, shockT + 0.35).toFixed(4));
      const shockPeak = Number(peakRange(audio, shockT, shockT + 0.35).toFixed(4));
      const aftermathRms = Number(rmsRange(audio, shockT + 0.35, audio.duration).toFixed(4));
      const tailRms = Number(rmsRange(audio, audio.duration - 0.3, audio.duration).toFixed(4));
      const shockSpike = Number((shockRms / Math.max(1e-6, preRms)).toFixed(2));
      const introVsAftermath = Number((introRms / Math.max(1e-6, aftermathRms)).toFixed(3));
      const tailRatio = Number((tailRms / Math.max(1e-6, aftermathRms)).toFixed(2));
      arc = {
        shockBar: meta.contactShockBar,
        shockTimeSec: Number(shockT.toFixed(3)),
        introRms,
        preRms,
        shockRms,
        shockPeak,
        aftermathRms,
        tailRms,
        shockSpike,
        introVsAftermath,
        tailRatio,
      };

      // 设定自检：只保留前两段（潜伏段 + 惊吓余波段），惊吓段位于最后且覆盖到曲尾
      if (meta.structure.length !== 2) failures.push(`${meta.id}: 接触惊吓向曲目只应保留前两段，当前 ${meta.structure.length} 段`);
      const firstSection = meta.structure[0];
      const shockSection = meta.structure.find((s) => s.startBar === meta.contactShockBar);
      const laterSection = meta.structure.find((s) => s.startBar > meta.contactShockBar);
      if (!firstSection || firstSection.startBar !== 0 || firstSection.endBar !== meta.contactShockBar) {
        failures.push(`${meta.id}: 第一段应为 0..${meta.contactShockBar} 的潜伏段`);
      }
      if (!shockSection) failures.push(`${meta.id}: structure 缺少起始于 contactShockBar=${meta.contactShockBar} 的惊吓段`);
      if (laterSection) failures.push(`${meta.id}: 接触惊吓向曲目不应保留惊吓段之后的段落`);
      if (!shockSection || shockSection.endBar !== meta.bars) failures.push(`${meta.id}: 惊吓段应覆盖到曲尾`);
      if (!(meta.contactShockBar >= 2 && meta.contactShockBar < meta.bars)) {
        failures.push(`${meta.id}: contactShockBar 应位于潜伏段之后、曲尾之前`);
      }
      // 听觉检查：潜伏段可听但明显更安静，惊吓点必须有足够跃升与冲击，余波段保持推进
      if (!(introRms >= 0.02)) failures.push(`${meta.id}: 潜伏段应有可听内容 introRms=${introRms}`);
      if (!(introVsAftermath < 0.7)) failures.push(`${meta.id}: 潜伏段不够安静 intro/aftermath=${introVsAftermath}`);
      if (!(shockSpike >= 2.0)) failures.push(`${meta.id}: 惊吓点跃升不足 shockSpike=${shockSpike}`);
      if (!(shockRms >= 0.25)) failures.push(`${meta.id}: 惊吓点冲击不足 shockRms=${shockRms}`);
      if (!(shockPeak >= 0.8)) failures.push(`${meta.id}: 惊吓点峰值不足 shockPeak=${shockPeak}`);
      if (!(aftermathRms >= 0.1)) failures.push(`${meta.id}: 惊吓余波段能量不足 aftermathRms=${aftermathRms}`);
      // 末尾不得出现突兀的收尾推进（已删去 Riser / 滚奏 / 通鼓过门）
      if (!(tailRatio < 1.6)) failures.push(`${meta.id}: 末尾存在突兀的收尾推进 tailRatio=${tailRatio}`);
    }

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
      ...(arc ? { arc } : {}),
    };
    variants.push(entry);
    summary.push({ id: meta.id, duration, stats, arc });

    console.log(
      `  [wav] ${fileName.padEnd(24)} ${(bytes.length / 1024 / 1024).toFixed(2).padStart(5)} MB  ${duration.toFixed(2).padStart(6)}s  ${String(meta.bpm).padStart(3)} BPM  ` +
        `peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)} seam=${stats.seamJumpRatio.toFixed(2)}/${seamPercentile.toFixed(3)} ` +
        `centroid=${stats.spectralCentroid.toFixed(0)}Hz low=${stats.lowBandRatio.toFixed(2)} dyn=${stats.energyVariation.toFixed(3)}` +
        (arc ? `  ⚡ intro/after=${arc.introVsAftermath} spike=${arc.shockSpike} shock=${arc.shockRms} peak=${arc.shockPeak} tail=${arc.tailRatio}` : ''),
    );
  }

  // ── 风格多样性自检 ──
  const keyCount = new Set(mod.BATTLE_VARIANTS.map((v) => v.keyName)).size;
  const bpmCount = new Set(mod.BATTLE_VARIANTS.map((v) => v.bpm)).size;
  const centroids = summary.map((s) => s.stats.spectralCentroid);
  const centroidSpread = Math.max(...centroids) - Math.min(...centroids);
  if (keyCount < 5) failures.push(`调式区分不足，仅 ${keyCount} 种`);
  if (bpmCount < 4) failures.push(`速度区分不足，仅 ${bpmCount} 种 BPM`);
  if (centroidSpread < 300) failures.push(`频谱质心区分不足：${centroids.map((c) => c.toFixed(0)).join(' / ')}`);
  const shockCount = summary.filter((s) => s.arc).length;
  if (shockCount < 2) failures.push(`接触惊吓向曲目不足 2 首：${shockCount}`);

  const manifest = {
    meta: {
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      format: 'PCM WAV (little-endian)',
      module: 'src/battleMusicLab/（保留六首战斗音乐重设计：V1/V2/V4 完整版 + V6 仅第一段循环（已删末尾 Riser）+ V7/V9 仅前两段循环（保留潜伏段，已删惊吓前与末尾的 Riser 推进））',
      previewPage: '/battle-music.html',
      bakeCommand: 'npm run bake:battle-music',
      loopRule:
        '每个 WAV 是整段无缝循环素材：播放时 loop=true，播到 duration 即回到 0，无淡入淡出；渲染采用三周期连续合成后截取中间周期，接缝处采样连续',
      pitchModRule:
        '每首曲目在每个段落内部都施加轻微音高调制：约 ±10 音分、0.42Hz 的慢速漂移（按段落长度取整为整数周期，不改调性、时长与循环接缝）',
      arcRule:
        'V7/V9 只保留前两段并循环：前 4 小节为低音量潜伏（心跳/边击/失谐铺底/声呐点音，已删去惊吓前的渐强 Riser），contactShockBar 小节第 1 拍惊吓重击炸出，随后 4 小节余波推进并平稳接回潜伏；原第二段末尾衔接第三段的 Riser、滚奏与加花已删去；arc 字段记录潜伏/惊吓/余波/末尾窗口 RMS、惊吓跃升与末尾能量比',
    },
    order: variants.map((v) => v.id),
    variants,
    diagnostics: {
      trackCount: variants.length,
      totalDurationSec: Number(summary.reduce((a, s) => a + s.duration, 0).toFixed(2)),
      centroidRangeHz: [Number(Math.min(...centroids).toFixed(1)), Number(Math.max(...centroids).toFixed(1))],
      bpmRange: [Math.min(...mod.BATTLE_VARIANTS.map((v) => v.bpm)), Math.max(...mod.BATTLE_VARIANTS.map((v) => v.bpm))],
      uniqueKeys: keyCount,
      uniqueBpms: bpmCount,
      contactShockVariants: summary.filter((s) => s.arc).map((s) => s.id),
    },
  };

  fs.writeFileSync(path.join(OUT_DIR, 'battle-music-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\n[bake-battle-music] 已生成 ${variants.length} 首循环战斗音乐（总时长 ${manifest.diagnostics.totalDurationSec}s）与 battle-music-manifest.json`);

  if (failures.length > 0) {
    console.error('\n[bake-battle-music] 质检未通过:');
    for (const f of failures) console.error('  - ' + f);
    process.exitCode = 1;
  } else {
    console.log(`[bake-battle-music] 全部 ${variants.length} 首 WAV 的接缝/响度/频谱/潜伏→惊吓弧线/风格多样性质检通过！`);
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // Windows 文件句柄延迟释放时留由系统临时目录清理
  }
}
