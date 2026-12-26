/**
 * 基地防御音效烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:base-audio   （或 node scripts/bake-base-audio.mjs）
 *
 * 输出目录：public/assets/base/audio/（44.1kHz / 16-bit / 立体声 WAV，共 23 个）
 *   - base-idle-loop.wav        核心待机低鸣（4.0s 无缝循环）
 *   - base-acquire-lock.wav     索敌火控锁定（时长严格等于 acquireTime = 0.6s）
 *   - base-acquire-cancel.wav   目标丢失取消锁定
 *   - base-traverse-loop.wav    炮塔回转伺服循环（55°/s，2.0s 无缝循环）
 *   - base-traverse-cycle.wav   炮塔回转起停动作（加速→匀速→制动停稳）
 *   - base-traverse-slew.wav    短角回转（-24°，0.56s 到位，衔接 0.6s 火控锁定）
 *   - base-turret-fire.wav      固定式标准炮开火（75mm，含固定炮座共鸣与右侧抛壳）
 *   - base-turret-reload.wav    自动装填循环（时长严格等于 2.4s 装填周期）
 *   - base-hit-deflect.wav      基地核心受击 · 未击穿跳弹（机枪 0 伤害）
 *   - base-hit-penetrate.wav    基地核心受击 · 击穿（重炮 520 伤害满强度）
 *   - base-alarm-loop.wav       耐久告急警报（HP ≤ 25%，1.6s 无缝循环）
 *   - base-destroyed.wav        基地被毁 · 对局结束（约 3.8s）
 *   - base-turret-hit-deflect.wav       炮塔受击 · 未击穿跳弹（壳体高模态）
 *   - base-turret-hit-penetrate.wav     炮塔受击 · 击穿（重炮 520 满强度）
 *   - base-turret-explode-main.wav      主炮塔被摧毁爆炸（HP 1200，2.6s）
 *   - base-turret-explode-secondary.wav 副炮塔被摧毁爆炸（HP 500，1.8s）
 *   - base-wall-hit-brick.wav           基地城墙受击 · 砖墙（DEF 190 / HP 520）
 *   - base-wall-hit-ice.wav             基地城墙受击 · 冰壁（DEF 60 / HP 110）
 *   - base-wall-hit-steel.wav           基地城墙受击 · 钢墙（DEF 200 / HP 1000）
 *   - base-wall-explode-brick.wav       基地城墙炸毁 · 砖墙（1.4s）
 *   - base-wall-explode-ice.wav         基地城墙炸毁 · 冰壁（1.1s）
 *   - base-wall-explode-steel.wav       基地城墙炸毁 · 钢墙（1.9s）
 *   - base-defense-demo.wav     防御全流程演示（13.0s，时间线见 src/baseAudio/demoScene.ts）
 * 以及 base-audio-manifest.json（文件索引、规格来源、时长规则、质检指标）。
 *
 * 受击 / 炮塔 / 城墙 / 基地被毁均为纯确定性声源（无随机白噪声 / 噪声扫频 / 随机砂砾）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'base', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `base-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `
      export * from './src/baseAudio/baseAudio.ts';
      export * from './src/baseAudio/demoScene.ts';
      export * from './src/base/spec.ts';
      export * from './src/base/types.ts';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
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
  const ac = mod.BASE_DEFENSE_ACOUSTICS;
  const brief = mod.BASE_AUDIO_BRIEF;

  console.log('[bake-base-audio] 渲染基地防御音效 →', OUT_DIR);
  console.log(
    `[bake-base-audio] 基地 HP ${ac.maxHp} / DEF ${ac.defense} · 炮塔 ${ac.caliberMm}mm · 装填 ${ac.cycleTime}s · 锁定 ${ac.acquireTime}s · 回转 ${ac.traverseSpeedDegPerSec}°/s · 射界 ${ac.engagementRange} 格`,
  );

  // 每个素材的烘焙参数（与界面默认 / 演示场景一致）
  const renderOptions = {
    idle: {},
    acquire: {},
    'acquire-cancel': {},
    'traverse-loop': { speedFraction: 1 },
    'traverse-cycle': { speedFraction: 1 },
    'traverse-slew': { angleDeg: mod.BASE_DEMO_TARGET.angleDeg },
    fire: {},
    reload: {},
    'hit-deflect': { penetrating: false, damage: 0, weaponId: 'machine-gun' },
    'hit-penetrate': {
      penetrating: true,
      damage: mod.BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    },
    alarm: {},
    destroyed: {},
    'turret-hit-deflect': { role: 'main', penetrating: false, damage: 0, weaponId: 'machine-gun' },
    'turret-hit-penetrate': {
      role: 'main',
      penetrating: true,
      damage: mod.BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    },
    'turret-explode-main': { role: 'main' },
    'turret-explode-secondary': { role: 'secondary' },
    'wall-hit-brick': {
      material: 'brick',
      penetrating: true,
      damage: mod.BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    },
    'wall-hit-ice': {
      material: 'ice',
      penetrating: true,
      damage: mod.BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    },
    'wall-hit-steel': {
      material: 'steel',
      penetrating: true,
      damage: mod.BASE_DEMO_HEAVY_DAMAGE,
      weaponId: 'heavy-cannon',
    },
    'wall-explode-brick': { material: 'brick' },
    'wall-explode-ice': { material: 'ice' },
    'wall-explode-steel': { material: 'steel' },
    demo: {},
  };

  const clips = {};
  const savedFiles = [];

  const save = (kind) => {
    const info = mod.BASE_CLIP_INFO[kind];
    const options = renderOptions[kind] ?? {};
    const audio = mod.renderBaseClip(kind, { ...options, sampleRate: SR });
    const stats = mod.analyzeBaseAudio(audio);
    const bytes = mod.encodeBaseWav16(audio);
    const expected = 44 + audio.left.length * 4;
    if (bytes.length !== expected) failures.push(`${info.file}: WAV 字节数不符`);
    for (let i = 0; i < audio.left.length; i++) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${info.file}: 含 NaN/Infinity`);
        break;
      }
    }
    if (stats.peak > 0.92) failures.push(`${info.file}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.008) failures.push(`${info.file}: 响度过低 rms=${stats.rms}`);
    if (stats.rms > 0.5) failures.push(`${info.file}: 响度过高 rms=${stats.rms}`);
    if (info.loop && stats.seamJumpRatio > 2.5) {
      failures.push(`${info.file}: 循环接缝不连续 seam=${stats.seamJumpRatio}`);
    }
    fs.writeFileSync(path.join(OUT_DIR, info.file), Buffer.from(bytes));
    console.log(
      `  [wav] ${info.file.padEnd(28)} ${(bytes.length / 1024).toFixed(0).padStart(5)} KB  ${audio.duration.toFixed(3).padStart(6)}s peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)} seam=${stats.seamJumpRatio.toFixed(2)}`,
    );
    const entry = {
      kind,
      label: info.label,
      file: info.file,
      loop: info.loop,
      drivenBy: info.drivenBy,
      note: info.note,
      duration: Number(audio.duration.toFixed(6)),
      stats,
    };
    if (kind === 'hit-penetrate') {
      entry.bakedWith = { damage: mod.BASE_DEMO_HEAVY_DAMAGE, weaponId: 'heavy-cannon' };
    }
    if (kind === 'turret-hit-deflect') {
      entry.bakedWith = { role: 'main', penetrating: false, damage: 0, weaponId: 'machine-gun' };
    }
    if (kind === 'turret-hit-penetrate') {
      entry.bakedWith = {
        role: 'main',
        penetrating: true,
        damage: mod.BASE_DEMO_HEAVY_DAMAGE,
        weaponId: 'heavy-cannon',
      };
    }
    if (kind === 'turret-explode-main') entry.bakedWith = { role: 'main' };
    if (kind === 'turret-explode-secondary') entry.bakedWith = { role: 'secondary' };
    if (kind.startsWith('wall-hit-')) {
      entry.bakedWith = {
        material: kind.slice('wall-hit-'.length),
        penetrating: true,
        damage: mod.BASE_DEMO_HEAVY_DAMAGE,
        weaponId: 'heavy-cannon',
      };
    }
    if (kind.startsWith('wall-explode-')) {
      entry.bakedWith = { material: kind.slice('wall-explode-'.length) };
    }
    if (kind === 'traverse-slew') {
      entry.bakedWith = { angleDeg: mod.BASE_DEMO_TARGET.angleDeg };
    }
    if (kind === 'traverse-loop') {
      entry.bakedWith = { speedFraction: 1, omegaRadPerSec: Number(ac.traverseOmega.toFixed(4)) };
    }
    clips[kind] = entry;
    savedFiles.push(entry);
    return { audio, stats, entry };
  };

  for (const kind of mod.BASE_CLIP_ORDER) save(kind);

  // ── 质检：时长严格对齐规格、锁定/闭锁落在结束前一刻、重炮受击更低更沉 ──
  const acquire = clips.acquire;
  const reload = clips.reload;
  const acquireDurationOk = Math.abs(acquire.duration - ac.acquireTime) <= 1 / SR + 1e-6;
  const reloadDurationOk = Math.abs(reload.duration - ac.cycleTime) <= 1 / SR + 1e-6;
  if (!acquireDurationOk) failures.push('base-acquire-lock.wav 时长应严格等于 acquireTime');
  if (!reloadDurationOk) failures.push('base-turret-reload.wav 时长应严格等于 baseTurretCycleSeconds');

  const acquireAudio = mod.renderBaseAcquireClip({ sampleRate: SR });
  const reloadAudio = mod.renderBaseReloadClip({ sampleRate: SR });
  const acquireLockPeak = peakWindow(acquireAudio.left, SR, acquireAudio.duration - 0.16, acquireAudio.duration - 0.01);
  const reloadLockPeak = peakWindow(reloadAudio.left, SR, reloadAudio.duration - 0.16, reloadAudio.duration - 0.01);
  if (acquireLockPeak < 0.3) failures.push(`索敌锁定峰值过弱 lockPeak=${acquireLockPeak.toFixed(3)}`);
  if (reloadLockPeak < 0.3) failures.push(`装填闭锁峰值过弱 lockPeak=${reloadLockPeak.toFixed(3)}`);

  const stdHit = mod.renderBaseHitClip({
    sampleRate: SR,
    penetrating: true,
    damage: mod.BASE_DEMO_STANDARD_DAMAGE,
    weaponId: 'standard-cannon',
  });
  const heavyHit = mod.renderBaseHitClip({
    sampleRate: SR,
    penetrating: true,
    damage: mod.BASE_DEMO_HEAVY_DAMAGE,
    weaponId: 'heavy-cannon',
  });
  const stdStats = mod.analyzeBaseAudio(stdHit);
  const heavyStats = mod.analyzeBaseAudio(heavyHit);
  if (!(heavyStats.lowRatio > stdStats.lowRatio)) {
    failures.push(`重炮受击低频占比应高于标准炮：${heavyStats.lowRatio} vs ${stdStats.lowRatio}`);
  }
  if (!(heavyStats.rms > stdStats.rms)) {
    failures.push(`重炮受击响度应高于标准炮：${heavyStats.rms} vs ${stdStats.rms}`);
  }

  const demoDurationOk = Math.abs(clips.demo.duration - mod.BASE_DEMO_DURATION) <= 1 / SR + 1e-6;
  if (!demoDurationOk) failures.push('base-defense-demo.wav 时长应等于 BASE_DEMO_DURATION');

  // ── 质检：炮塔受击 / 爆炸、基地城墙三材质受击 / 炸毁 ──
  const turretHitStd = mod.renderBaseTurretHitClip({
    sampleRate: SR,
    role: 'main',
    penetrating: true,
    damage: mod.BASE_DEMO_STANDARD_DAMAGE,
    weaponId: 'standard-cannon',
  });
  const turretHitHeavy = mod.renderBaseTurretHitClip({
    sampleRate: SR,
    role: 'main',
    penetrating: true,
    damage: mod.BASE_DEMO_HEAVY_DAMAGE,
    weaponId: 'heavy-cannon',
  });
  const turretHitSecHeavy = mod.renderBaseTurretHitClip({
    sampleRate: SR,
    role: 'secondary',
    penetrating: true,
    damage: mod.BASE_DEMO_HEAVY_DAMAGE,
    weaponId: 'heavy-cannon',
  });
  const turretHitStdStats = mod.analyzeBaseAudio(turretHitStd);
  const turretHitHeavyStats = mod.analyzeBaseAudio(turretHitHeavy);
  const turretHitSecHeavyStats = mod.analyzeBaseAudio(turretHitSecHeavy);
  if (!(turretHitHeavyStats.lowRatio > turretHitStdStats.lowRatio)) {
    failures.push(`炮塔重炮受击低频占比应高于标准炮：${turretHitHeavyStats.lowRatio} vs ${turretHitStdStats.lowRatio}`);
  }
  if (!(turretHitHeavyStats.rms > turretHitStdStats.rms)) {
    failures.push(`炮塔重炮受击响度应高于标准炮：${turretHitHeavyStats.rms} vs ${turretHitStdStats.rms}`);
  }
  if (!(turretHitHeavyStats.lowRatio > turretHitSecHeavyStats.lowRatio)) {
    failures.push(`主炮塔击穿应比副炮塔更低沉：${turretHitHeavyStats.lowRatio} vs ${turretHitSecHeavyStats.lowRatio}`);
  }

  const turretMain = clips['turret-explode-main'];
  const turretSec = clips['turret-explode-secondary'];
  const turretExplodeOk =
    turretMain.duration > turretSec.duration &&
    turretMain.stats.rms > turretSec.stats.rms &&
    turretMain.stats.lowRatio > turretSec.stats.lowRatio;
  if (!turretExplodeOk) {
    failures.push(
      `主炮塔爆炸应比副炮塔更长 / 更响 / 更低沉：main(${turretMain.duration}s, rms ${turretMain.stats.rms}, low ${turretMain.stats.lowRatio}) vs sec(${turretSec.duration}s, rms ${turretSec.stats.rms}, low ${turretSec.stats.lowRatio})`,
    );
  }

  const wallHitBrick = clips['wall-hit-brick'];
  const wallHitIce = clips['wall-hit-ice'];
  const wallHitSteel = clips['wall-hit-steel'];
  const wallHitOrderOk =
    wallHitIce.stats.lowRatio < wallHitBrick.stats.lowRatio &&
    wallHitBrick.stats.lowRatio < wallHitSteel.stats.lowRatio &&
    wallHitIce.duration < wallHitBrick.duration &&
    wallHitBrick.duration < wallHitSteel.duration;
  if (!wallHitOrderOk) {
    failures.push(
      `城墙受击材质排序不符（冰最亮最短 → 砖 → 钢最沉最长）：ice(${wallHitIce.duration}s, low ${wallHitIce.stats.lowRatio}) brick(${wallHitBrick.duration}s, low ${wallHitBrick.stats.lowRatio}) steel(${wallHitSteel.duration}s, low ${wallHitSteel.stats.lowRatio})`,
    );
  }

  const wallExpBrick = clips['wall-explode-brick'];
  const wallExpIce = clips['wall-explode-ice'];
  const wallExpSteel = clips['wall-explode-steel'];
  const wallExplodeOrderOk =
    wallExpIce.duration < wallExpBrick.duration &&
    wallExpBrick.duration < wallExpSteel.duration &&
    wallExpIce.stats.lowRatio < wallExpBrick.stats.lowRatio &&
    wallExpBrick.stats.lowRatio < wallExpSteel.stats.lowRatio &&
    wallExpIce.stats.rms < wallExpBrick.stats.rms &&
    wallExpBrick.stats.rms < wallExpSteel.stats.rms;
  if (!wallExplodeOrderOk) {
    failures.push(
      `城墙炸毁材质排序不符（冰 → 砖 → 钢 递增）：ice(${wallExpIce.duration}s, low ${wallExpIce.stats.lowRatio}, rms ${wallExpIce.stats.rms}) brick(${wallExpBrick.duration}s, low ${wallExpBrick.stats.lowRatio}, rms ${wallExpBrick.stats.rms}) steel(${wallExpSteel.duration}s, low ${wallExpSteel.stats.lowRatio}, rms ${wallExpSteel.stats.rms})`,
    );
  }

  const loopSeamOk = ['idle', 'traverse-loop', 'alarm'].every((k) => clips[k].stats.seamJumpRatio < 2.5);

  const manifest = {
    meta: {
      title: '基地防御音效',
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      previewPage: '/base-audio.html',
      designSource: 'src/base/spec.ts · src/base/defense.ts · src/base/battle.ts',
      synthKernel: 'src/baseAudio/baseAudio.ts',
      player: 'src/baseAudio/baseAudioPlayer.ts',
      demoScene: 'src/baseAudio/demoScene.ts',
      bakeScript: 'scripts/bake-base-audio.mjs',
      style: '精密沙盘 (Precision Sandbox)：干净、有材质层次、绝不糊成一片噪音',
    },
    brief,
    acoustics: ac,
    order: mod.BASE_CLIP_ORDER,
    clips,
    diagnostics: {
      acquireDurationOk,
      reloadDurationOk,
      demoDurationOk,
      loopSeamOk,
      turretExplodeOk,
      wallHitOrderOk,
      wallExplodeOrderOk,
      acquireLockPeak: Number(acquireLockPeak.toFixed(4)),
      reloadLockPeak: Number(reloadLockPeak.toFixed(4)),
      standardHit: { damage: Number(mod.BASE_DEMO_STANDARD_DAMAGE.toFixed(2)), rms: stdStats.rms, lowRatio: stdStats.lowRatio },
      heavyHit: { damage: mod.BASE_DEMO_HEAVY_DAMAGE, rms: heavyStats.rms, lowRatio: heavyStats.lowRatio },
      turretHit: {
        standard: { damage: Number(mod.BASE_DEMO_STANDARD_DAMAGE.toFixed(2)), rms: turretHitStdStats.rms, lowRatio: turretHitStdStats.lowRatio },
        heavy: { damage: mod.BASE_DEMO_HEAVY_DAMAGE, rms: turretHitHeavyStats.rms, lowRatio: turretHitHeavyStats.lowRatio },
        secondaryHeavy: { damage: mod.BASE_DEMO_HEAVY_DAMAGE, rms: turretHitSecHeavyStats.rms, lowRatio: turretHitSecHeavyStats.lowRatio },
      },
      failures,
    },
  };
  fs.writeFileSync(path.join(OUT_DIR, 'base-audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\n[bake-base-audio] 已写入 ${savedFiles.length} 个 WAV + base-audio-manifest.json`);
  console.log(
    `[bake-base-audio] 质检：acquire=${acquire.duration.toFixed(3)}s（规格 ${ac.acquireTime}s）· reload=${reload.duration.toFixed(3)}s（规格 ${ac.cycleTime}s）· 锁定峰值 ${acquireLockPeak.toFixed(3)} / 闭锁峰值 ${reloadLockPeak.toFixed(3)} · 重炮 lowRatio ${heavyStats.lowRatio} > 标准炮 ${stdStats.lowRatio}`,
  );
  console.log(
    `[bake-base-audio] 质检：炮塔爆炸主/副 ${turretExplodeOk ? 'OK' : 'FAIL'} · 城墙受击材质排序 ${wallHitOrderOk ? 'OK' : 'FAIL'} · 城墙炸毁材质排序 ${wallExplodeOrderOk ? 'OK' : 'FAIL'} · 主炮塔击穿 lowRatio ${turretHitHeavyStats.lowRatio} > 副炮塔 ${turretHitSecHeavyStats.lowRatio}`,
  );
  if (failures.length > 0) {
    console.error('\n[bake-base-audio] 质检未通过：');
    for (const f of failures) console.error('  -', f);
    process.exitCode = 1;
  } else {
    console.log('[bake-base-audio] 全部质检通过');
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // 临时打包文件清理失败不影响结果
  }
}
