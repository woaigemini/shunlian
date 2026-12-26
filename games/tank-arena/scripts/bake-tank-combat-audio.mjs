/**
 * 坦克受击与核心殉爆音效烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:tank-combat-audio   （或 node scripts/bake-tank-combat-audio.mjs）
 *
 * 输出目录：public/assets/tank-combat/audio/（44.1kHz / 16-bit / 立体声 WAV，共 7 个）
 *   - tank-hit-deflect.wav           受击 · 未击穿跳弹（0.5s）
 *   - tank-hit-penetrate-light.wav   受击 · 轻击穿（轻炮 -95，约 0.73s）
 *   - tank-hit-penetrate-heavy.wav   受击 · 重击穿（重炮 -460，约 1.05s）
 *   - tank-hit-blast.wav             受击 · 殉爆冲击波拍击车体（0.95s）
 *   - tank-explosion-light.wav       殉爆 · 轻坦核心（E 30，2.4s）
 *   - tank-explosion-heavy.wav       殉爆 · 重坦核心（E 100，3.1s）
 *   - tank-combat-demo.wav           受击 → 殉爆全流程演示（5.4s）
 * 以及 tank-combat-audio-manifest.json（文件索引、参数来源、时长规则、质检指标）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'tank-combat', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `tank-combat-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/tankCombatAudio/tankCombatAudio.ts';`,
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
  console.log('[bake-tank-combat-audio] 渲染坦克受击 / 殉爆音效 →', OUT_DIR);
  console.log(
    `[bake-tank-combat-audio] 参考时长：跳弹 ${mod.TANK_HIT_DEFLECT_DURATION}s · 轻击穿 ${mod.tankHitPenetrateDuration(95).toFixed(3)}s · 重击穿 ${mod.tankHitPenetrateDuration(460).toFixed(3)}s · 冲击波 ${mod.TANK_HIT_BLAST_DURATION}s · 轻殉爆 ${mod.resolveTankExplosionParams({ coreEnergy: mod.TANK_EXPLOSION_LIGHT_CORE_ENERGY }).duration.toFixed(2)}s · 重殉爆 ${mod.resolveTankExplosionParams({ coreEnergy: mod.TANK_EXPLOSION_HEAVY_CORE_ENERGY }).duration.toFixed(2)}s · 演示 ${mod.TANK_COMBAT_DEMO_DURATION}s`,
  );

  const clips = {};
  const savedFiles = [];

  const save = (kind) => {
    const info = mod.TANK_COMBAT_CLIP_INFO[kind];
    const t0 = performance.now();
    const audio = mod.renderTankCombatClip(kind, { sampleRate: SR });
    const renderMs = Math.round(performance.now() - t0);
    const stats = mod.analyzeTankCombatAudio(audio);
    const bytes = mod.encodeTankCombatWav16(audio);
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
      `  [wav] ${info.file.padEnd(30)} ${(bytes.length / 1024).toFixed(0).padStart(5)} KB  ${audio.duration.toFixed(3).padStart(6)}s  render=${String(renderMs).padStart(4)}ms  peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)} low=${stats.lowRatio.toFixed(3)} high=${stats.highRatio.toFixed(3)} centroid=${stats.spectralCentroidHz.toFixed(0)}Hz corr=${stats.stereoCorrelation.toFixed(3)}`,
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

  for (const kind of mod.TANK_COMBAT_CLIP_ORDER) save(kind);

  // ── 质检：受击音效的声学轮廓 ──
  const deflect = mod.renderTankHitClip({ penetrating: false, sampleRate: SR });
  const penLight = mod.renderTankHitClip({ penetrating: true, damage: 95, sampleRate: SR });
  const penHeavy = mod.renderTankHitClip({ penetrating: true, damage: 460, sampleRate: SR });
  const blast = mod.renderTankBlastHitClip({ damage: 180, sampleRate: SR });

  const deflectPeak = peakWindow(deflect.left, SR, 0, 0.06);
  if (deflectPeak < 0.5) failures.push(`跳弹受击开头冲击峰值过弱 deflectPeak=${deflectPeak.toFixed(3)}`);
  if (clips['hit-deflect'].stats.lowRatio > 0.2) {
    failures.push(`跳弹受击低频过多，不够清亮 lowRatio=${clips['hit-deflect'].stats.lowRatio}`);
  }
  if (clips['hit-penetrate-heavy'].stats.lowRatio <= clips['hit-penetrate-light'].stats.lowRatio) {
    failures.push(
      `重击穿低频占比应高于轻击穿 light=${clips['hit-penetrate-light'].stats.lowRatio} heavy=${clips['hit-penetrate-heavy'].stats.lowRatio}`,
    );
  }
  if (clips['hit-penetrate-heavy'].stats.rms <= clips['hit-penetrate-light'].stats.rms) {
    failures.push(
      `重击穿响度应高于轻击穿 light=${clips['hit-penetrate-light'].stats.rms} heavy=${clips['hit-penetrate-heavy'].stats.rms}`,
    );
  }
  if (clips['hit-deflect'].stats.highRatio <= clips['hit-penetrate-heavy'].stats.highRatio * 2) {
    failures.push(
      `跳弹高频能量占比应明显高于击穿 deflect=${clips['hit-deflect'].stats.highRatio} heavy=${clips['hit-penetrate-heavy'].stats.highRatio}`,
    );
  }
  if (clips['hit-deflect'].stats.spectralCentroidHz < 2000) {
    failures.push(`跳弹受击高频清亮度不足 centroid=${clips['hit-deflect'].stats.spectralCentroidHz}Hz`);
  }
  if (Math.abs(clips['hit-deflect'].duration - mod.TANK_HIT_DEFLECT_DURATION) > 1 / SR + 1e-6) {
    failures.push('tank-hit-deflect.wav 时长应等于 TANK_HIT_DEFLECT_DURATION');
  }
  if (Math.abs(clips['hit-penetrate-light'].duration - mod.tankHitPenetrateDuration(95)) > 1 / SR + 1e-6) {
    failures.push('tank-hit-penetrate-light.wav 时长应等于 tankHitPenetrateDuration(95)');
  }
  if (Math.abs(clips['hit-penetrate-heavy'].duration - mod.tankHitPenetrateDuration(460)) > 1 / SR + 1e-6) {
    failures.push('tank-hit-penetrate-heavy.wav 时长应等于 tankHitPenetrateDuration(460)');
  }
  if (Math.abs(clips['hit-blast'].duration - mod.TANK_HIT_BLAST_DURATION) > 1 / SR + 1e-6) {
    failures.push('tank-hit-blast.wav 时长应等于 TANK_HIT_BLAST_DURATION');
  }
  if (clips['hit-blast'].stats.lowRatio < 0.3) {
    failures.push(`殉爆冲击波低频占比不足 lowRatio=${clips['hit-blast'].stats.lowRatio}`);
  }
  if (clips['hit-blast'].stats.stereoCorrelation > 0.98) {
    failures.push(`殉爆冲击波立体声宽度不足 corr=${clips['hit-blast'].stats.stereoCorrelation}`);
  }
  const penDurationOk = penHeavy.duration > penLight.duration;
  if (!penDurationOk) failures.push('重击穿时长应大于轻击穿');

  // ── 质检：核心殉爆的声学轮廓 ──
  const expLight = mod.renderTankExplosionClip({ coreEnergy: mod.TANK_EXPLOSION_LIGHT_CORE_ENERGY, sampleRate: SR });
  const expHeavy = mod.renderTankExplosionClip({ coreEnergy: mod.TANK_EXPLOSION_HEAVY_CORE_ENERGY, sampleRate: SR });
  const expDiag = (audio, kind) => {
    const d = audio.duration;
    const stats = clips[kind].stats;
    return {
      blastPeak: peakWindow(audio.left, SR, 0, 0.15),
      earlyRms: rmsWindow(audio.left, SR, 0, 0.6),
      midRms: rmsWindow(audio.left, SR, 0.8, 1.5),
      tailRms: rmsWindow(audio.left, SR, d - 0.5, d - 0.05),
      cookoffPeak: peakWindow(audio.left, SR, 0.2, 0.42),
      latePeak: peakWindow(audio.left, SR, 0.95, 1.4),
      lowRatio: stats.lowRatio,
      stereoCorrelation: stats.stereoCorrelation,
    };
  };
  const diagLight = expDiag(expLight, 'explosion-light');
  const diagHeavy = expDiag(expHeavy, 'explosion-heavy');

  for (const [name, diag, kind] of [
    ['轻坦殉爆', diagLight, 'explosion-light'],
    ['重坦殉爆', diagHeavy, 'explosion-heavy'],
  ]) {
    if (diag.blastPeak < 0.5) failures.push(`${name}开头冲击峰值过弱 blastPeak=${diag.blastPeak.toFixed(3)}`);
    if (!(diag.earlyRms > diag.midRms && diag.midRms > diag.tailRms)) {
      failures.push(
        `${name}能量应随时间衰减 early=${diag.earlyRms.toFixed(4)} mid=${diag.midRms.toFixed(4)} tail=${diag.tailRms.toFixed(4)}`,
      );
    }
    if (clips[kind].stats.lowRatio < 0.3) {
      failures.push(`${name}低频占比不足 lowRatio=${clips[kind].stats.lowRatio}`);
    }
    if (clips[kind].stats.stereoCorrelation > 0.97) {
      failures.push(`${name}立体声宽度不足 corr=${clips[kind].stats.stereoCorrelation}`);
    }
    if (diag.cookoffPeak < 0.05) failures.push(`${name}弹药二次殉爆峰值过弱 cookoffPeak=${diag.cookoffPeak.toFixed(3)}`);
  }
  if (!(clips['explosion-heavy'].stats.lowRatio > clips['explosion-light'].stats.lowRatio)) {
    failures.push(
      `重坦殉爆低频占比应高于轻坦 light=${clips['explosion-light'].stats.lowRatio} heavy=${clips['explosion-heavy'].stats.lowRatio}`,
    );
  }
  if (!(clips['explosion-heavy'].duration > clips['explosion-light'].duration)) {
    failures.push('重坦殉爆时长应大于轻坦殉爆');
  }
  if (Math.abs(clips['explosion-light'].duration - mod.resolveTankExplosionParams({ coreEnergy: mod.TANK_EXPLOSION_LIGHT_CORE_ENERGY }).duration) > 1 / SR + 1e-6) {
    failures.push('tank-explosion-light.wav 时长与 resolveTankExplosionParams 不一致');
  }
  if (Math.abs(clips['explosion-heavy'].duration - mod.resolveTankExplosionParams({ coreEnergy: mod.TANK_EXPLOSION_HEAVY_CORE_ENERGY }).duration) > 1 / SR + 1e-6) {
    failures.push('tank-explosion-heavy.wav 时长与 resolveTankExplosionParams 不一致');
  }

  // ── 质检：全流程演示 ──
  const demo = mod.renderTankCombatDemoClip({ sampleRate: SR });
  const demoExplosionStart = mod.TANK_COMBAT_DEMO_EVENTS.find((e) => e.kind === 'explosion-heavy')?.t ?? 2.3;
  const demoPrePeak = peakWindow(demo.left, SR, 0, demoExplosionStart - 0.05);
  const demoExplosionPeak = peakWindow(demo.left, SR, demoExplosionStart, demoExplosionStart + 0.15);
  const demoTailRms = rmsWindow(demo.left, SR, demo.duration - 0.45, demo.duration - 0.08);
  if (demoPrePeak < 0.4) failures.push(`演示前段受击峰值过弱 prePeak=${demoPrePeak.toFixed(3)}`);
  if (demoExplosionPeak < 0.5) failures.push(`演示殉爆段峰值过弱 explosionPeak=${demoExplosionPeak.toFixed(3)}`);
  if (demoTailRms < 0.015) failures.push(`演示殉爆尾音过弱 tailRms=${demoTailRms.toFixed(4)}`);
  if (Math.abs(clips.demo.duration - mod.TANK_COMBAT_DEMO_DURATION) > 1 / SR + 1e-6) {
    failures.push('tank-combat-demo.wav 时长应等于 TANK_COMBAT_DEMO_DURATION');
  }

  const manifest = {
    meta: {
      title: '坦克受击与核心殉爆音效',
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      previewPage: '/tank-combat-audio.html',
      designSource:
        'src/game/sim.ts（hitTank / hitDetector / blastHit / explode 事件）· src/chassis/coreExplosion.ts（核心能量与殉爆半径）· src/weapons/catalog.ts（武器伤害）',
      synthKernel: 'src/tankCombatAudio/tankCombatAudio.ts',
      player: 'src/tankCombatAudio/tankCombatAudioPlayer.ts',
      bakeScript: 'scripts/bake-tank-combat-audio.mjs',
      style: '精密沙盘 (Precision Sandbox)：干净、有材质层次、绝不糊成一片噪音',
    },
    brief: mod.TANK_COMBAT_AUDIO_BRIEF,
    order: mod.TANK_COMBAT_CLIP_ORDER,
    clips,
    diagnostics: {
      deflect: {
        peak: Number(deflectPeak.toFixed(4)),
        lowRatio: clips['hit-deflect'].stats.lowRatio,
        highRatio: clips['hit-deflect'].stats.highRatio,
        centroidHz: clips['hit-deflect'].stats.spectralCentroidHz,
      },
      penetrate: {
        lightLowRatio: clips['hit-penetrate-light'].stats.lowRatio,
        heavyLowRatio: clips['hit-penetrate-heavy'].stats.lowRatio,
        lightRms: clips['hit-penetrate-light'].stats.rms,
        heavyRms: clips['hit-penetrate-heavy'].stats.rms,
        lightDuration: clips['hit-penetrate-light'].duration,
        heavyDuration: clips['hit-penetrate-heavy'].duration,
        heavyLonger: penDurationOk,
      },
      blast: {
        lowRatio: clips['hit-blast'].stats.lowRatio,
        stereoCorrelation: clips['hit-blast'].stats.stereoCorrelation,
      },
      explosionLight: Object.fromEntries(Object.entries(diagLight).map(([k, v]) => [k, Number(v.toFixed(4))])),
      explosionHeavy: Object.fromEntries(Object.entries(diagHeavy).map(([k, v]) => [k, Number(v.toFixed(4))])),
      demo: {
        prePeak: Number(demoPrePeak.toFixed(4)),
        explosionPeak: Number(demoExplosionPeak.toFixed(4)),
        tailRms: Number(demoTailRms.toFixed(4)),
      },
      failures,
    },
  };
  fs.writeFileSync(
    path.join(OUT_DIR, 'tank-combat-audio-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    'utf8',
  );
  console.log(`\n[bake-tank-combat-audio] 已写入 ${savedFiles.length} 个 WAV + tank-combat-audio-manifest.json`);
  console.log(
    `[bake-tank-combat-audio] 质检：跳弹 centroid=${clips['hit-deflect'].stats.spectralCentroidHz}Hz · 轻/重击穿 low=${clips['hit-penetrate-light'].stats.lowRatio}/${clips['hit-penetrate-heavy'].stats.lowRatio} rms=${clips['hit-penetrate-light'].stats.rms}/${clips['hit-penetrate-heavy'].stats.rms} · 殉爆 轻[early=${diagLight.earlyRms.toFixed(3)} mid=${diagLight.midRms.toFixed(3)} tail=${diagLight.tailRms.toFixed(3)} low=${clips['explosion-light'].stats.lowRatio} corr=${clips['explosion-light'].stats.stereoCorrelation}] 重[early=${diagHeavy.earlyRms.toFixed(3)} mid=${diagHeavy.midRms.toFixed(3)} tail=${diagHeavy.tailRms.toFixed(3)} low=${clips['explosion-heavy'].stats.lowRatio} corr=${clips['explosion-heavy'].stats.stereoCorrelation}] · 演示 explosionPeak=${demoExplosionPeak.toFixed(3)} tailRms=${demoTailRms.toFixed(4)}`,
  );
  if (failures.length > 0) {
    console.error('\n[bake-tank-combat-audio] 质检未通过：');
    for (const f of failures) console.error('  -', f);
    process.exitCode = 1;
  } else {
    console.log('[bake-tank-combat-audio] 全部质检通过');
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // 临时打包文件清理失败不影响结果
  }
}
