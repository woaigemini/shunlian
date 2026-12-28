/**
 * 终局音效烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:outcome-audio   （或 node scripts/bake-outcome-audio.mjs）
 *
 * 输出目录：public/assets/outcome/audio/（44.1kHz / 16-bit / 立体声 WAV，共 4 个）
 *   - base-destroyed-explosion.wav  基地摧毁爆炸（6.0s）
 *   - victory-fanfare.wav           游戏胜利 · 终局号角（5.2s，D 大调 120 BPM）
 *   - draw-fanfare.wav              平局 · 中性终局号角（4.8s，A 小调 96 BPM）
 *   - finale-demo.wav               终局演示 · 既有基地终局音 + 新爆炸 + 延迟 1.25s 胜利号角（6.45s）
 * 以及 outcome-audio-manifest.json（文件索引、混音参数、时长规则、质检指标）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'outcome', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `outcome-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/outcomeAudio/outcomeAudio.ts'; export { renderBaseDestroyedClip } from './src/baseAudio/baseAudio.ts';`,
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

function rmsWindow(buf, sr, t0, t1) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(buf.length, Math.floor(t1 * sr));
  let s = 0;
  for (let i = i0; i < i1; i++) s += buf[i] * buf[i];
  return i1 > i0 ? Math.sqrt(s / (i1 - i0)) : 0;
}

function peakWindow(buf, sr, t0, t1) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(buf.length, Math.floor(t1 * sr));
  let p = 0;
  for (let i = i0; i < i1; i++) p = Math.max(p, Math.abs(buf[i]));
  return p;
}

try {
  const mod = await import(pathToFileURL(tmpBundle).href);
  console.log('[bake-outcome-audio] 渲染终局音效 →', OUT_DIR);
  console.log(
    `[bake-outcome-audio] 爆炸 ${mod.OUTCOME_EXPLOSION_DURATION}s · 胜利 ${mod.OUTCOME_VICTORY_DURATION}s · 平局 ${mod.OUTCOME_DRAW_DURATION}s · 胜利延迟 ${mod.OUTCOME_VICTORY_DELAY_SEC}s · 演示 ${mod.OUTCOME_DEMO_DURATION}s`,
  );

  const clips = {};
  const savedFiles = [];

  const save = (kind) => {
    const info = mod.OUTCOME_CLIP_INFO[kind];
    const t0 = performance.now();
    const audio = mod.renderOutcomeClip(kind, { sampleRate: SR });
    const renderMs = Math.round(performance.now() - t0);
    const stats = mod.analyzeOutcomeAudio(audio);
    const bytes = mod.encodeOutcomeWav16(audio);
    const expected = 44 + audio.left.length * 4;
    if (bytes.length !== expected) failures.push(`${info.file}: WAV 字节数不符`);
    for (let i = 0; i < audio.left.length; i++) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${info.file}: 含 NaN/Infinity`);
        break;
      }
    }
    if (stats.peak > 0.95) failures.push(`${info.file}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.02) failures.push(`${info.file}: 响度过低 rms=${stats.rms}`);
    if (stats.rms > 0.5) failures.push(`${info.file}: 响度过高 rms=${stats.rms}`);
    fs.writeFileSync(path.join(OUT_DIR, info.file), Buffer.from(bytes));
    console.log(
      `  [wav] ${info.file.padEnd(30)} ${(bytes.length / 1024).toFixed(0).padStart(5)} KB  ${audio.duration.toFixed(3).padStart(6)}s  render=${String(renderMs).padStart(4)}ms  peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)} low=${stats.lowRatio.toFixed(3)} centroid=${stats.spectralCentroidHz.toFixed(0)}Hz corr=${stats.stereoCorrelation.toFixed(3)}`,
    );
    const entry = {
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
    clips[kind] = entry;
    savedFiles.push(entry);
    return { audio, stats, entry };
  };

  for (const kind of mod.OUTCOME_CLIP_ORDER) save(kind);

  // ── 质检：爆炸 / 胜利 / 演示的声学轮廓 ──
  const explosion = mod.renderBaseExplosionClip({ sampleRate: SR });
  const expBlastPeak = peakWindow(explosion.left, SR, 0, 0.15);
  const expEarlyRms = rmsWindow(explosion.left, SR, 0, 1.2);
  const expMidRms = rmsWindow(explosion.left, SR, 2.4, 3.4);
  const expTailRms = rmsWindow(explosion.left, SR, 5.2, 5.95);
  if (expBlastPeak < 0.5) failures.push(`基地爆炸开头冲击峰值过弱 blastPeak=${expBlastPeak.toFixed(3)}`);
  if (!(expEarlyRms > expMidRms && expMidRms > expTailRms)) {
    failures.push(
      `基地爆炸能量应随时间衰减 early=${expEarlyRms.toFixed(4)} mid=${expMidRms.toFixed(4)} tail=${expTailRms.toFixed(4)}`,
    );
  }
  if (clips['base-explosion'].stats.lowRatio < 0.4) {
    failures.push(`基地爆炸低频占比不足 lowRatio=${clips['base-explosion'].stats.lowRatio}`);
  }
  if (clips['base-explosion'].stats.stereoCorrelation > 0.96) {
    failures.push(`基地爆炸立体声宽度不足 corr=${clips['base-explosion'].stats.stereoCorrelation}`);
  }
  if (Math.abs(clips['base-explosion'].duration - mod.OUTCOME_EXPLOSION_DURATION) > 1 / SR + 1e-6) {
    failures.push('base-destroyed-explosion.wav 时长应等于 OUTCOME_EXPLOSION_DURATION');
  }

  const victory = mod.renderVictoryClip({ sampleRate: SR });
  const vicIntroRms = rmsWindow(victory.left, SR, 0, 0.5);
  const vicDownbeatRms = rmsWindow(victory.left, SR, 0.5, 1.2);
  const vicFinalRms = rmsWindow(victory.left, SR, 3.0, 4.2);
  const vicTailRms = rmsWindow(victory.left, SR, 4.85, 5.15);
  if (!(vicDownbeatRms > vicIntroRms * 1.2)) {
    failures.push(`胜利号角落点应明显强于引子 intro=${vicIntroRms.toFixed(4)} downbeat=${vicDownbeatRms.toFixed(4)}`);
  }
  if (!(vicFinalRms > vicIntroRms)) {
    failures.push(`胜利号角终止全奏应强于引子 intro=${vicIntroRms.toFixed(4)} final=${vicFinalRms.toFixed(4)}`);
  }
  if (!(vicTailRms < vicFinalRms * 0.6)) {
    failures.push(`胜利号角尾音应收束 final=${vicFinalRms.toFixed(4)} tail=${vicTailRms.toFixed(4)}`);
  }
  if (clips.victory.stats.stereoCorrelation > 0.97) {
    failures.push(`胜利号角立体声宽度不足 corr=${clips.victory.stats.stereoCorrelation}`);
  }
  if (Math.abs(clips.victory.duration - mod.OUTCOME_VICTORY_DURATION) > 1 / SR + 1e-6) {
    failures.push('victory-fanfare.wav 时长应等于 OUTCOME_VICTORY_DURATION');
  }

  const draw = mod.renderDrawClip({ sampleRate: SR });
  const drawIntroRms = rmsWindow(draw.left, SR, 0, 0.6);
  const drawMotiveRms = rmsWindow(draw.left, SR, 0.6, 1.8);
  const drawOpenRms = rmsWindow(draw.left, SR, 3.0, 3.9);
  const drawTailRms = rmsWindow(draw.left, SR, 4.3, 4.75);
  if (!(drawMotiveRms > drawIntroRms * 1.1)) {
    failures.push(`平局号角动机应强于引子 intro=${drawIntroRms.toFixed(4)} motive=${drawMotiveRms.toFixed(4)}`);
  }
  if (!(drawOpenRms > drawIntroRms)) {
    failures.push(`平局号角开放长音应强于引子 intro=${drawIntroRms.toFixed(4)} open=${drawOpenRms.toFixed(4)}`);
  }
  if (!(drawTailRms < drawOpenRms * 0.5)) {
    failures.push(`平局号角尾音应收束 open=${drawOpenRms.toFixed(4)} tail=${drawTailRms.toFixed(4)}`);
  }
  if (clips.draw.stats.stereoCorrelation > 0.97) {
    failures.push(`平局号角立体声宽度不足 corr=${clips.draw.stats.stereoCorrelation}`);
  }
  if (Math.abs(clips.draw.duration - mod.OUTCOME_DRAW_DURATION) > 1 / SR + 1e-6) {
    failures.push('draw-fanfare.wav 时长应等于 OUTCOME_DRAW_DURATION');
  }

  const demo = mod.renderOutcomeDemoClip({ sampleRate: SR });
  const demoPreVictoryRms = rmsWindow(demo.left, SR, 0.85, mod.OUTCOME_VICTORY_DELAY_SEC);
  const demoVictoryRms = rmsWindow(demo.left, SR, mod.OUTCOME_VICTORY_DELAY_SEC + 0.5, mod.OUTCOME_VICTORY_DELAY_SEC + 1.2);
  if (!(demoVictoryRms > demoPreVictoryRms)) {
    failures.push(
      `终局演示中胜利号角进入后应抬升能量 pre=${demoPreVictoryRms.toFixed(4)} victory=${demoVictoryRms.toFixed(4)}`,
    );
  }
  if (Math.abs(clips.demo.duration - mod.OUTCOME_DEMO_DURATION) > 1 / SR + 1e-6) {
    failures.push('finale-demo.wav 时长应等于 OUTCOME_DEMO_DURATION');
  }

  // ── 游戏内分层混音（既有 base-destroyed + 新爆炸）原始叠加峰值检查（不含压缩器）──
  const baseDestroyed = mod.renderBaseDestroyedClip({ sampleRate: SR });
  const mixN = Math.max(baseDestroyed.left.length, explosion.left.length);
  const gainBase = mod.OUTCOME_GAME_MIX.masterVolume * mod.OUTCOME_GAME_MIX.baseDestroyedGain;
  const gainExp = mod.OUTCOME_GAME_MIX.masterVolume * mod.OUTCOME_GAME_MIX.explosionGain;
  let layerPeak = 0;
  for (let i = 0; i < mixN; i += 1) {
    const l = (baseDestroyed.left[i] ?? 0) * gainBase + (explosion.left[i] ?? 0) * gainExp;
    const r = (baseDestroyed.right[i] ?? 0) * gainBase + (explosion.right[i] ?? 0) * gainExp;
    layerPeak = Math.max(layerPeak, Math.abs(l), Math.abs(r));
  }
  if (layerPeak > 1.0) failures.push(`游戏内爆炸分层原始叠加峰值过高 layerPeak=${layerPeak.toFixed(3)}`);

  const manifest = {
    meta: {
      title: '终局音效（游戏胜利号角 + 平局中性号角 + 基地摧毁爆炸）',
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      previewPage: '/outcome-audio.html',
      designSource: 'src/game/sim.ts（baseDestroyed / victory 事件）· src/base/spec.ts（基地被毁立即判负）',
      synthKernel: 'src/outcomeAudio/outcomeAudio.ts',
      player: 'src/outcomeAudio/outcomeAudioPlayer.ts',
      bakeScript: 'scripts/bake-outcome-audio.mjs',
      style: '精密沙盘 (Precision Sandbox)：干净、有材质层次、绝不糊成一片噪音',
    },
    brief: mod.OUTCOME_AUDIO_BRIEF,
    order: mod.OUTCOME_CLIP_ORDER,
    timelines: mod.OUTCOME_TIMELINES,
    clips,
    diagnostics: {
      explosion: {
        blastPeak: Number(expBlastPeak.toFixed(4)),
        earlyRms: Number(expEarlyRms.toFixed(4)),
        midRms: Number(expMidRms.toFixed(4)),
        tailRms: Number(expTailRms.toFixed(4)),
      },
      victory: {
        introRms: Number(vicIntroRms.toFixed(4)),
        downbeatRms: Number(vicDownbeatRms.toFixed(4)),
        finalRms: Number(vicFinalRms.toFixed(4)),
        tailRms: Number(vicTailRms.toFixed(4)),
      },
      draw: {
        introRms: Number(drawIntroRms.toFixed(4)),
        motiveRms: Number(drawMotiveRms.toFixed(4)),
        openRms: Number(drawOpenRms.toFixed(4)),
        tailRms: Number(drawTailRms.toFixed(4)),
      },
      demo: {
        preVictoryRms: Number(demoPreVictoryRms.toFixed(4)),
        victoryRms: Number(demoVictoryRms.toFixed(4)),
      },
      gameLayerPeak: Number(layerPeak.toFixed(4)),
      failures,
    },
  };
  fs.writeFileSync(path.join(OUT_DIR, 'outcome-audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\n[bake-outcome-audio] 已写入 ${savedFiles.length} 个 WAV + outcome-audio-manifest.json`);
  console.log(
    `[bake-outcome-audio] 质检：爆炸 blastPeak=${expBlastPeak.toFixed(3)} early=${expEarlyRms.toFixed(3)} mid=${expMidRms.toFixed(3)} tail=${expTailRms.toFixed(3)} · 胜利 intro=${vicIntroRms.toFixed(3)} downbeat=${vicDownbeatRms.toFixed(3)} final=${vicFinalRms.toFixed(3)} tail=${vicTailRms.toFixed(3)} · 平局 intro=${drawIntroRms.toFixed(3)} motive=${drawMotiveRms.toFixed(3)} open=${drawOpenRms.toFixed(3)} tail=${drawTailRms.toFixed(3)} · 分层叠加峰值=${layerPeak.toFixed(3)}`,
  );
  if (failures.length > 0) {
    console.error('\n[bake-outcome-audio] 质检未通过：');
    for (const f of failures) console.error('  -', f);
    process.exitCode = 1;
  } else {
    console.log('[bake-outcome-audio] 全部质检通过');
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // 临时打包文件清理失败不影响结果
  }
}
