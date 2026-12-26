/**
 * 炮台换弹声音烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:turret-audio   （或 node scripts/bake-turret-reload-audio.mjs）
 *
 * 输出目录：public/assets/turret/audio/（44.1kHz / 16-bit / 立体声 WAV，共 6 个）
 * 三种供弹机构（single / magazine / belt）各 2 个换弹素材，参数全部取自项目既有配置（不新增/改动原始数值）：
 *   - <kind>-reload.wav   换弹机械声（时长严格等于 reloadTime，闭锁声落在结束前一刻）
 *   - <kind>-demo.wav     换弹 + 方向机转动联合演示（边换弹边转向、换弹结束后大角度回转刹停）
 * 以及 turret-audio-manifest.json（文件索引、参数来源、时长规则、质检指标）。
 *
 * 说明：方向机匀速循环与完整转向动作素材已由武器声音烘焙脚本输出在 public/assets/weapons/audio/
 *（<武器>-traverse-loop.wav / <武器>-traverse-cycle.wav），本脚本不改动也不重复烘焙它们。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'turret', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

// 用 esbuild 打包纯 TS 合成模块（兼容源码中的无扩展名相对导入），临时文件在结束时删除
const tmpBundle = path.join(os.tmpdir(), `turret-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `
      export * from './src/turret/turretAudio.ts';
      export * from './src/turret/turretReloadAudio.ts';
      export * from './src/turret/spec.ts';
      export * from './src/turret/traverse.ts';
      export * from './src/turret/fireControl.ts';
      export * from './src/weapons/catalog.ts';
      export * from './src/turretAudioLab/demoScene.ts';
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

const mod = await import(pathToFileURL(tmpBundle).href);

const SR = 44100;
const POWER_PU = 0.6; // 方向机功率参考值（与武器声音烘焙相同的参考值）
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

/** 结尾淡出 + 峰值归一化（不改变时长） */
function normalizeWithFade(left, right, targetPeak, fadeOutSec) {
  const n = left.length;
  const fadeN = Math.max(1, Math.round(fadeOutSec * SR));
  let peak = 0;
  for (let i = 0; i < n; i++) {
    if (i >= n - fadeN) {
      const g = Math.max(0, (n - 1 - i) / fadeN);
      left[i] *= g;
      right[i] *= g;
    }
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak > 1e-6) {
    const k = targetPeak / peak;
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, sampleRate: SR, duration: n / SR };
}

/**
 * 离线渲染「换弹 + 方向机转动」联合演示：
 * 与浏览器实时播放（TurretAudioPlayer）相同的合成器与叠加方式，共用 demoScene 时间线。
 */
function renderTurretDemo(spec, powerPU) {
  const reloadParams = mod.resolveTurretReloadParams(spec);
  const duration = mod.getTurretDemoDuration(reloadParams.reloadTime);
  const n = Math.round(duration * SR);
  const traverse = new mod.TurretTraverseSynth(spec, { powerPU, sampleRate: SR });
  const reload = new mod.TurretReloadSynth(spec, SR);
  const tL = new Float32Array(n);
  const tR = new Float32Array(n);
  const rL = new Float32Array(n);
  const rR = new Float32Array(n);

  reload.startReload();
  const maxAcc = mod.turretMaxTurnAcceleration(powerPU, spec);
  const block = 64;
  for (let off = 0; off < n; off += block) {
    const cnt = Math.min(block, n - off);
    const t = off / SR;
    const st = mod.getTurretDemoState(t, reloadParams.reloadTime);
    const tele = traverse.getTelemetry();
    const targetOmega = mod.computeTraverseTargetOmega(tele.angle, st.aimAngle, tele.maxSpeed, maxAcc);
    traverse.setTargetOmega(targetOmega);
    traverse.processBlock(tL, tR, off, cnt);
    reload.processBlock(rL, rR, off, cnt);
  }

  // 与 TurretAudioPlayer 相同：换弹声与方向机转动声线性叠加后软限幅
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] = Math.tanh((tL[i] + rL[i] * 0.95) * 0.95) * 0.88;
    right[i] = Math.tanh((tR[i] + rR[i] * 0.95) * 0.95) * 0.88;
  }
  return normalizeWithFade(left, right, 0.86, 0.3);
}

/** 三种供弹机构的代表性配置，全部直接取自既有武器目录 / 炮塔预设（不修改原始参数） */
function loaderSpecs() {
  const fromWeapon = (weaponId) => {
    const w = mod.WEAPON_CATALOG[weaponId];
    const loadout = mod.buildTurretLoadoutFromWeapon(w, { baseMass: 1.0 });
    return {
      ...loadout,
      fireInterval: w.fireInterval,
      reloadTime: w.reloadTime,
      magazineSize: w.magazineSize,
      spreadDeg: w.spreadDeg,
    };
  };
  const std = mod.TURRET_PRESETS['standard-mb'];
  const stdResolved = mod.resolveTurretSpec(std);
  return [
    {
      id: 'single',
      name: '单发装填',
      source: '标准炮挂载炮塔（buildTurretLoadoutFromWeapon(标准炮, baseMass 1.0)，单发装填 1.7s）',
      spec: fromWeapon('standard-cannon'),
    },
    {
      id: 'magazine',
      name: '弹匣/自动装弹机',
      source: '中型标准炮塔预设 standard-mb（默认火力控制 10 发 / 1.5s）',
      spec: {
        ...std,
        fireInterval: stdResolved.fireInterval,
        reloadTime: stdResolved.reloadTime,
        magazineSize: stdResolved.magazineSize,
        spreadDeg: stdResolved.spreadDeg,
      },
    },
    {
      id: 'belt',
      name: '弹链供弹',
      source: '机枪挂载炮塔（buildTurretLoadoutFromWeapon(机枪, baseMass 1.0)，60 发弹链 2.5s）',
      spec: fromWeapon('machine-gun'),
    },
  ];
}

try {
  const manifestLoaders = {};
  let reloadDurationOk = true;

  console.log('[bake-turret-audio] 渲染炮台换弹声音 →', OUT_DIR);

  const save = (fileName, audio, kind) => {
    const bytes = mod.encodeTurretWav16(audio);
    const expected = 44 + audio.left.length * 4;
    if (bytes.length !== expected) failures.push(`${fileName}: WAV 字节数不符`);
    for (let i = 0; i < audio.left.length; i++) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${fileName}: 含 NaN/Infinity`);
        break;
      }
    }
    const stats = mod.analyzeTurretAudio(audio);
    if (stats.peak > 0.92) failures.push(`${fileName}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.008) failures.push(`${fileName}: 响度过低 rms=${stats.rms}`);
    if (stats.rms > 0.5) failures.push(`${fileName}: 响度过高 rms=${stats.rms}`);
    fs.writeFileSync(path.join(OUT_DIR, fileName), Buffer.from(bytes));
    console.log(`  [wav] ${fileName.padEnd(24)} ${(bytes.length / 1024).toFixed(0).padStart(4)} KB  ${audio.duration.toFixed(3)}s peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)}`);
    return { file: fileName, kind, duration: Number(audio.duration.toFixed(4)), stats };
  };

  for (const loader of loaderSpecs()) {
    const params = mod.resolveTurretReloadParams(loader.spec);
    console.log(`\n[bake-turret-audio] ${loader.name} (${loader.id}) · 供弹机构 ${params.loaderType} · 容量 ${params.magazineSize} 发 · 换弹 ${params.reloadTime}s · 炮塔 ${params.mass}t`);

    if (params.loaderType !== loader.id) {
      failures.push(`${loader.id} 供弹机构判定不符: ${params.loaderType}`);
    }

    const reload = mod.renderTurretReloadClip(loader.spec, SR);
    const demo = renderTurretDemo(loader.spec, POWER_PU);

    // 换弹音时长必须与 reloadTime 严格一致（误差 ≤ 1 个采样）
    if (Math.abs(reload.duration - params.reloadTime) > 1 / SR + 1e-9) {
      reloadDurationOk = false;
      failures.push(`${loader.id} reload 时长与 reloadTime 不一致: ${reload.duration} vs ${params.reloadTime}`);
    }
    // 闭锁提示音必须落在结束前一刻（最后 0.16s 内出现明显峰值）
    const lockPeak = peakWindow(reload.left, SR, reload.duration - 0.16, reload.duration - 0.01);
    if (lockPeak < 0.3) {
      failures.push(`${loader.id} 换弹结尾闭锁声过弱 lockPeak=${lockPeak.toFixed(3)}`);
    }
    // 联合演示：换弹窗口与换弹结束后的回转窗口都应有明显能量
    const demoReloadRms = rmsWindow(demo.left, SR, 0.1, Math.min(params.reloadTime, demo.duration) - 0.1);
    const demoSwingRms = rmsWindow(demo.left, SR, params.reloadTime + 0.1, Math.min(demo.duration - 0.2, params.reloadTime + 0.7));
    if (demoReloadRms < 0.02 || demoSwingRms < 0.02) {
      failures.push(`${loader.id} 联合演示分段能量异常 reloadRms=${demoReloadRms.toFixed(3)} swingRms=${demoSwingRms.toFixed(3)}`);
    }

    const reloadInfo = save(`${loader.id}-reload.wav`, reload, 'reload');
    const demoInfo = save(`${loader.id}-demo.wav`, demo, 'demo');

    manifestLoaders[loader.id] = {
      name: loader.name,
      loaderType: params.loaderType,
      source: loader.source,
      params: {
        mass: params.mass,
        inertiaFactor: params.inertiaFactor,
        fireInterval: params.fireInterval,
        reloadTime: params.reloadTime,
        magazineSize: params.magazineSize,
        duration: params.duration,
      },
      spec: loader.spec,
      files: {
        reload: { ...reloadInfo, readyAtSec: params.reloadTime },
        demo: { ...demoInfo, reloadStartSec: 0, reloadReadySec: params.reloadTime },
      },
    };
  }

  const manifest = {
    meta: {
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      format: 'PCM WAV (little-endian)',
      turretReloadAudioModule: 'src/turret/turretReloadAudio.ts（装弹机/供弹系统换弹纯合成内核）',
      turretAudioPlayerModule: 'src/turret/turretAudioPlayer.ts（Web Audio 实时播放：方向机转动与换弹叠加）',
      moduleBoundaryNote: '炮台声音模块只归属 src/turret/，不引用底盘/武器/桥接目录；方向机所需功率以纯数值 powerPU 传入；方向机转动素材沿用 public/assets/weapons/audio/ 下已烘焙的 <武器>-traverse-loop/cycle.wav',
      reloadRule: 'reload wav 时长严格等于 reloadTime，装填开始时播放，闭锁声落在结束前一刻，声尽即装填就绪',
      referencePowerPU: POWER_PU,
      previewPage: '/turret-audio.html',
    },
    loaderOrder: ['single', 'magazine', 'belt'],
    loaders: manifestLoaders,
    diagnostics: {
      reloadDurationMatchAllOk: reloadDurationOk,
    },
  };

  fs.writeFileSync(path.join(OUT_DIR, 'turret-audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  if (failures.length > 0) {
    console.error('\n[bake-turret-audio] 质检未通过:');
    for (const f of failures) console.error('  - ' + f);
    process.exitCode = 1;
  } else {
    console.log('\n[bake-turret-audio] 全部 6 个 WAV 与时长/闭锁落点/能量质检通过！');
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // Windows 文件句柄延迟释放时留由系统临时目录清理
  }
}
