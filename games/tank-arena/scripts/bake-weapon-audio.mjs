/**
 * 四种武器的开火与炮塔转动声音烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:weapon-audio   （或 node scripts/bake-weapon-audio.mjs）
 *
 * 输出目录：public/assets/weapons/audio/
 * 每种武器（机枪 / 轻炮 / 标准炮 / 重炮）6 个 44.1kHz 16-bit 立体声 WAV，共 24 个：
 *   - <id>-fire-single.wav     纯净单发开火（含后坐复位金属尾音，不含装填，方便游戏内自由叠加）
 *   - <id>-reload.wav          装填机械声（时长严格等于 reloadTime，闭锁声刚好在装填完成时响起）
 *   - <id>-burst.wav           射击节奏（机枪 2s 连射；单发炮连打 2 发并呈现中间一次完整装填）
 *   - <id>-traverse-loop.wav   方向机匀速转动无缝循环（炮塔挂载对应武器，参考角速度见 manifest）
 *   - <id>-traverse-cycle.wav  方向机完整转动动作（加速→匀速→断电惯量滑行停稳→反向加速→停稳）
 *   - <id>-combat-demo.wav     开火 + 转动联合战斗演示（转向追踪目标、边装填边转位、多目标连续射击）
 * 以及 weapon-audio-manifest.json（文件索引、参考参数、时长规则、质检指标）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'weapons', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

// 用 esbuild 打包纯 TS 合成模块（兼容源码中的无扩展名相对导入），临时文件在结束时删除
const tmpBundle = path.join(os.tmpdir(), `weapon-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `
      export * from './src/weapons/weaponAudio.ts';
      export * from './src/turret/turretAudio.ts';
      export * from './src/weapons/catalog.ts';
      export * from './src/weapons/formulas.ts';
      export * from './src/turret/traverse.ts';
      export * from './src/weaponAudioLab/combatScene.ts';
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

let mod;
try {
  mod = await import(pathToFileURL(tmpBundle).href);
} finally {
  // 延迟到结束清理（Windows 上需先释放模块句柄，try 中完成所有渲染）
}

const SR = 44100;
const POWER_PU = 0.6; // 方向机功率参考值（与 corePower 峰值范围 0.37–0.93 PU 同尺度）
const failures = [];
const order = ['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon'];

function rmsWindow(buf, sr, t0, t1) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(buf.length, Math.floor(t1 * sr));
  let s = 0;
  for (let i = i0; i < i1; i++) s += buf[i] * buf[i];
  return i1 > i0 ? Math.sqrt(s / (i1 - i0)) : 0;
}

function lowRatio(audio, cutoffHz = 250) {
  const n = audio.left.length;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const alpha = (1 / audio.sampleRate) / (rc + 1 / audio.sampleRate);
  let lpL = 0, lpR = 0, lowE = 0, totalE = 0;
  for (let i = 0; i < n; i++) {
    lpL += alpha * (audio.left[i] - lpL);
    lpR += alpha * (audio.right[i] - lpR);
    lowE += (lpL * lpL + lpR * lpR) * 0.5;
    totalE += (audio.left[i] ** 2 + audio.right[i] ** 2) * 0.5;
  }
  return totalE > 0 ? lowE / totalE : 0;
}

/** 离线渲染「转动 + 开火」联合战斗演示：两台纯 DSP 合成器实时物理积分混合 */
function renderCombatDemo(weapon, powerPU) {
  const duration = mod.getCombatDuration(weapon);
  const n = Math.round(duration * SR);
  const fireSynth = new mod.WeaponFireSynth(weapon, SR, { autoReload: true });
  const turretSpec = mod.buildTurretLoadoutFromWeapon(weapon, { baseMass: 1.0 });
  const turretSynth = new mod.TurretTraverseSynth(turretSpec, { powerPU, sampleRate: SR });

  const wL = new Float32Array(n), wR = new Float32Array(n);
  const tL = new Float32Array(n), tR = new Float32Array(n);

  const block = 64;
  for (let off = 0; off < n; off += block) {
    const cnt = Math.min(block, n - off);
    const t = off / SR;
    const st = mod.getCombatSceneState(weapon, t);

    const tele = turretSynth.getTelemetry();
    const targetOmega = mod.computeTraverseTargetOmega(tele.angle, st.aimAngle, tele.maxSpeed, mod.turretMaxTurnAcceleration(powerPU, turretSpec));
    turretSynth.setTargetOmega(targetOmega);
    fireSynth.setTriggerHeld(st.triggerHeld);

    fireSynth.processBlock(wL, wR, off, cnt);
    turretSynth.processBlock(tL, tR, off, cnt);
  }

  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const fadeN = Math.round(0.3 * SR);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    // 轻微母线压缩感 + 软限幅，保证同时开火与转动不刺耳
    const l = Math.tanh((wL[i] * 1.0 + tL[i] * 0.85) * 0.95) * 0.88;
    const r = Math.tanh((wR[i] * 1.0 + tR[i] * 0.85) * 0.95) * 0.88;
    left[i] = l;
    right[i] = r;
  }
  for (let i = 0; i < n; i++) {
    if (i >= n - fadeN) {
      const g = (n - 1 - i) / fadeN;
      left[i] *= g;
      right[i] *= g;
    }
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 0) {
    const k = 0.86 / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, sampleRate: SR, duration };
}

try {
  const manifestChassis = {};
  const lowRatios = [];
  let traverseSeamOk = true;

  console.log('[bake-weapon-audio] 渲染武器开火与转动声音 →', OUT_DIR);

  const save = (fileName, audio, kind) => {
    const bytes = mod.encodeWeaponWav16 ? mod.encodeWeaponWav16(audio) : mod.encodeTurretWav16(audio);
    const expected = 44 + audio.left.length * 4;
    if (bytes.length !== expected) failures.push(`${fileName}: WAV 字节数不符`);
    for (let i = 0; i < audio.left.length; i++) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${fileName}: 含 NaN/Infinity`);
        break;
      }
    }
    const stats = mod.analyzeWeaponAudio(audio);
    if (stats.peak > 0.92) failures.push(`${fileName}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.008) failures.push(`${fileName}: 响度过低 rms=${stats.rms}`);
    if (stats.rms > 0.5) failures.push(`${fileName}: 响度过高 rms=${stats.rms}`);
    fs.writeFileSync(path.join(OUT_DIR, fileName), Buffer.from(bytes));
    console.log(`  [wav] ${fileName.padEnd(38)} ${(bytes.length / 1024).toFixed(0).padStart(4)} KB  ${audio.duration.toFixed(3)}s peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)}`);
    return { file: fileName, kind, duration: Number(audio.duration.toFixed(4)), stats };
  };

  for (const id of order) {
    const weapon = mod.getWeaponSpec(id);
    const turretSpec = mod.buildTurretLoadoutFromWeapon(weapon, { baseMass: 1.0 });
    const traverseEval = mod.evaluateTurret(POWER_PU, turretSpec);
    const refOmega = traverseEval.maxSpeed * 0.62;

    console.log(`\n[bake-weapon-audio] ${weapon.name} (${id}) · 口径 ${weapon.caliberMm}mm · 炮塔总重 ${turretSpec.mass}t`);

    const single = mod.renderWeaponSingleFire(weapon, SR);
    const reload = mod.renderWeaponReload(weapon, SR);
    const burst = mod.renderWeaponBurst(weapon, SR);
    const travLoop = mod.renderTurretTraverseLoop(turretSpec, { powerPU: POWER_PU, speedFraction: 0.62, sampleRate: SR });
    const travCycle = mod.renderTurretTraverseCycle(turretSpec, { powerPU: POWER_PU, sampleRate: SR });
    const combat = renderCombatDemo(weapon, POWER_PU);

    // 装填音时长必须与 reloadTime 严格一致（误差 ≤ 1 个采样）
    if (Math.abs(reload.duration - weapon.reloadTime) > 1 / SR + 1e-9) {
      failures.push(`${id} reload 时长与 reloadTime 不一致: ${reload.duration} vs ${weapon.reloadTime}`);
    }
    const seam = mod.analyzeTurretAudio(travLoop).seamJumpRatio;
    if (seam >= 2.5) {
      traverseSeamOk = false;
      failures.push(`${id} 转动循环接缝不连续 seam=${seam}`);
    }

    // 转向动作演示：转动段有能量，结尾静止段明显安静
    const cycMoveRms = rmsWindow(travCycle.left, SR, 0.7, 1.9);
    const cycTailRms = rmsWindow(travCycle.left, SR, travCycle.duration - 0.35, travCycle.duration - 0.02);
    if (cycMoveRms < 0.03 || cycTailRms > cycMoveRms * 0.5) {
      failures.push(`${id} 转向演示动静对比异常 moveRms=${cycMoveRms.toFixed(3)} tailRms=${cycTailRms.toFixed(4)}`);
    }

    const singleInfo = save(`${id}-fire-single.wav`, single, 'single');
    const reloadInfo = save(`${id}-reload.wav`, reload, 'reload');
    const burstInfo = save(`${id}-burst.wav`, burst, 'burst');
    const travLoopInfo = save(`${id}-traverse-loop.wav`, travLoop, 'traverseLoop');
    const travCycleInfo = save(`${id}-traverse-cycle.wav`, travCycle, 'traverseCycle');
    const combatInfo = save(`${id}-combat-demo.wav`, combat, 'combatDemo');

    lowRatios.push(lowRatio(single, 250));

    manifestChassis[id] = {
      name: weapon.name,
      caliberMm: weapon.caliberMm,
      mass: weapon.mass,
      inertiaFactor: weapon.inertiaFactor,
      recoilImpulse: weapon.recoilImpulse,
      acousticNote: mod.deriveWeaponAcoustics(weapon).timbre,
      reloadNote: mod.deriveWeaponAcoustics(weapon).reloadTimbreNote,
      timing: {
        fireInterval: weapon.fireInterval,
        magazineSize: weapon.magazineSize,
        reloadTime: weapon.reloadTime,
        cycleDuration: Number(mod.weaponCycleDuration(weapon).toFixed(4)),
        reloadRule: 'reload.wav 时长严格等于 reloadTime，装填开始时播放，结束时闭锁声响起代表装填完成',
      },
      turretLoadout: {
        spec: turretSpec,
        referencePowerPU: POWER_PU,
        maxSpeedRad: Number(traverseEval.maxSpeed.toFixed(4)),
        maxSpeedDeg: Number(traverseEval.maxSpeedDeg.toFixed(2)),
        maxTurnAcceleration: Number(traverseEval.maxTurnAcceleration.toFixed(4)),
        inertia: Number(traverseEval.inertia.toFixed(4)),
        traverseLoopRefOmega: Number(refOmega.toFixed(4)),
        traversePlaybackRateRule: 'traverse-loop.wav 为 0.62*maxSpeed 匀速参考，实时循环播放时 playbackRate ≈ max(0.2, |omega| / traverseLoopRefOmega)，gain 随角速度调节；更推荐用 TurretTraverseSynth 实时物理驱动',
      },
      files: {
        fireSingle: singleInfo,
        reload: { ...reloadInfo, readyAtSec: weapon.reloadTime },
        burst: burstInfo,
        traverseLoop: { ...travLoopInfo, refOmega: Number(refOmega.toFixed(4)), seamJumpRatio: seam },
        traverseCycle: travCycleInfo,
        combatDemo: combatInfo,
      },
    };
  }

  // 单发开火低频占比检查：机枪最清脆 → 轻炮 → 标准炮 → 重炮最低沉
  for (let i = 1; i < lowRatios.length; i++) {
    if (!(lowRatios[i] > lowRatios[i - 1] + 0.03)) {
      failures.push(`单发开火低频层次未拉开: ${lowRatios.map((v) => v.toFixed(3)).join(' / ')}`);
    }
  }

  const manifest = {
    meta: {
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      format: 'PCM WAV (little-endian)',
      weaponAudioModule: 'src/weapons/weaponAudio.ts（开火/装填纯合成内核）与 src/weapons/weaponAudioPlayer.ts（Web Audio 实时播放）',
      turretAudioModule: 'src/turret/turretAudio.ts（方向机转动纯合成内核）与 src/turret/turretAudioPlayer.ts（Web Audio 实时播放）',
      moduleBoundaryNote: '武器与炮台声音模块各自归属专属目录，互不跨目录引用；炮塔转动所需功率以纯数值 powerPU 传入',
      ballisticsRule: '子弹直线匀速飞行、撞墙即被阻挡销毁；音效仅描述击发/后坐/装填/方向机转动，不包含任何墙面弹射音效逻辑',
      referencePowerPU: POWER_PU,
      previewPage: '/weapon-audio.html',
    },
    weaponOrder: order,
    weapons: manifestChassis,
    diagnostics: {
      singleFireLowBandRatios: lowRatios.map((v) => Number(v.toFixed(4))),
      traverseLoopSeamAllOk: traverseSeamOk,
    },
  };

  fs.writeFileSync(path.join(OUT_DIR, 'weapon-audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log('\n[bake-weapon-audio] 单发开火 <250Hz 低频占比:', manifest.diagnostics.singleFireLowBandRatios.join(' → '));

  if (failures.length > 0) {
    console.error('\n[bake-weapon-audio] 质检未通过:');
    for (const f of failures) console.error('  - ' + f);
    process.exitCode = 1;
  } else {
    console.log('[bake-weapon-audio] 全部 24 个 WAV 与频谱/时长/接缝/物理能量质检通过！');
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // Windows 文件句柄延迟释放时留由系统临时目录清理
  }
}
