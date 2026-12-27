/**
 * 四种底盘行动声音烘焙脚本（纯 Node 离线渲染，无需启动浏览器或 Vite）
 *
 * 用法：npm run bake:audio   （或 node scripts/bake-chassis-audio.mjs）
 *
 * 输出到 public/assets/chassis/audio/：
 * 每台底盘 9 个 44.1kHz / 16-bit / 立体声 WAV：
 *   - <id>-drive-loop.wav    完整行进无缝循环（动力 + 行进 + 峰值核心共鸣，参考速度 0.65）
 *   - <id>-engine-loop.wav   动力源独立无缝循环（供引擎音高/负载单独变速）
 *   - <id>-motion-loop.wav   行进机构独立无缝循环（供履带/车轮速度独立变速）
 *   - <id>-start.wav         启动点火（起动机拖动 → 点火爆发 → 回怠速）
 *   - <id>-stop.wav          停车熄火（断油续燃 → 转速滑落 → 外甲沉降）
 *   - <id>-pivot.wav         原地转向（左右履带/车轮差速反向 + 搓地摩擦）
 *   - <id>-bump.wav          越障冲击（低频车体冲击 + 装甲模态 + 裙甲拍击）
 *   - <id>-shift.wav         反向换挡（动力卸扭下沉 → 传动接合回弹）
 *   - <id>-maneuver-demo.wav 完整机动演示（5.8 秒编排：启动→加速→转向→越障→制动→熄火）
 * 以及 audio-manifest.json（资源索引、参数映射说明、声学参数与质检指标）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { corePower, CORE_POWER_PEAKS } from '../src/chassis/corePower.ts';
import {
  CHASSIS_AUDIO_SAMPLE_RATE,
  CHASSIS_SOUND_SPECS,
  analyzeAudio,
  coreResonanceAt,
  encodeWav16,
  lowBandEnergyRatio,
  renderChassisAction,
  renderChassisLoop,
  renderChassisManeuver,
  CHASSIS_ACTION_SOUNDS,
} from '../src/chassis/chassisAudio.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'chassis', 'audio');
const ORDER = ['armored-car', 'light-tank', 'medium-tank', 'heavy-tank'];
const REF_SPEED = 0.65;

fs.mkdirSync(OUT_DIR, { recursive: true });

const failures = [];
const manifestEntries = {};

function rmsRange(arrL, arrR, sr, t0, t1) {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(arrL.length, Math.floor(t1 * sr));
  let s = 0;
  for (let i = i0; i < i1; i++) s += arrL[i] * arrL[i] + arrR[i] * arrR[i];
  return i1 > i0 ? Math.sqrt(s / ((i1 - i0) * 2)) : 0;
}

function saveWav(fileName, audio, kind) {
  const bytes = encodeWav16(audio);
  const expectedBytes = 44 + audio.left.length * 4;
  if (bytes.length !== expectedBytes) {
    failures.push(`${fileName}: WAV 字节数不符 (${bytes.length} != ${expectedBytes})`);
  }
  for (let i = 0; i < audio.left.length; i++) {
    if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
      failures.push(`${fileName}: 包含 NaN/Infinity`);
      break;
    }
  }

  const stats = analyzeAudio(audio);
  if (stats.peak > 0.92) failures.push(`${fileName}: 峰值过高可能削波 peak=${stats.peak}`);
  if (stats.rms < 0.012) failures.push(`${fileName}: 响度过低接近静音 rms=${stats.rms}`);
  if (stats.rms > 0.5) failures.push(`${fileName}: 响度过高 rms=${stats.rms}`);
  if (kind === 'loop' && stats.seamJumpRatio >= 2.2) {
    failures.push(`${fileName}: 循环接缝不连续 seamJumpRatio=${stats.seamJumpRatio}`);
  }

  fs.writeFileSync(path.join(OUT_DIR, fileName), Buffer.from(bytes));
  console.log(
    `  [wav] ${fileName.padEnd(34)} ${(bytes.length / 1024).toFixed(0).padStart(4)} KB  dur=${audio.duration.toFixed(2)}s peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)}${kind === 'loop' ? ` seam=${stats.seamJumpRatio}` : ''}`,
  );
  return { file: fileName, duration: Number(audio.duration.toFixed(4)), kind, stats };
}

console.log('[bake-audio] 开始渲染四种底盘行动声音 →', OUT_DIR);

const engineLowRatios = [];
const resonanceChecks = [];

for (const id of ORDER) {
  const spec = CHASSIS_SOUND_SPECS[id];
  console.log(`\n[bake-audio] ${spec.name} (${id})`);

  // 1. 三种无缝循环（统一参考速度 0.65，运行时 playbackRate = speed / 0.65）
  const loopBase = {
    sampleRate: CHASSIS_AUDIO_SAMPLE_RATE,
    duration: 2.0,
    state: { speed: REF_SPEED, throttle: REF_SPEED, turn: 0, coreSpec: spec.peakCoreSpec, armorLevel: 0, running: true },
  };
  const driveLoop = renderChassisLoop(id, loopBase);
  const engineLoop = renderChassisLoop(id, { ...loopBase, layers: { engine: true, motion: false, core: false } });
  const motionLoop = renderChassisLoop(id, { ...loopBase, layers: { engine: false, motion: true, core: false } });

  const driveInfo = saveWav(`${id}-drive-loop.wav`, driveLoop, 'loop');
  const engineInfo = saveWav(`${id}-engine-loop.wav`, engineLoop, 'loop');
  const motionInfo = saveWav(`${id}-motion-loop.wav`, motionLoop, 'loop');

  // 2. 四个动作音效
  const actions = {};
  for (const action of CHASSIS_ACTION_SOUNDS) {
    const buf = renderChassisAction(id, action, CHASSIS_AUDIO_SAMPLE_RATE);
    actions[action] = saveWav(`${id}-${action}.wav`, buf, 'oneShot');
  }

  // 3. 完整机动演示
  const maneuver = renderChassisManeuver(id, CHASSIS_AUDIO_SAMPLE_RATE);
  const maneuverInfo = saveWav(`${id}-maneuver-demo.wav`, maneuver, 'demo');

  // 机动演示结构检查：启动段、巡航段有声音，结尾余振段安静
  const rmsStart = rmsRange(maneuver.left, maneuver.right, maneuver.sampleRate, 0.22, 0.75);
  const rmsCruise = rmsRange(maneuver.left, maneuver.right, maneuver.sampleRate, 2.1, 2.7);
  const rmsBump = rmsRange(maneuver.left, maneuver.right, maneuver.sampleRate, 3.35, 3.6);
  const rmsTail = rmsRange(maneuver.left, maneuver.right, maneuver.sampleRate, maneuver.duration - 0.2, maneuver.duration - 0.01);
  if (rmsStart < 0.03 || rmsCruise < 0.04 || rmsBump < 0.05 || rmsTail > 0.03) {
    failures.push(`${id} 机动演示分段能量异常: start=${rmsStart.toFixed(3)} cruise=${rmsCruise.toFixed(3)} bump=${rmsBump.toFixed(3)} tail=${rmsTail.toFixed(4)}`);
  }

  engineLowRatios.push(lowBandEnergyRatio(engineLoop, CHASSIS_AUDIO_SAMPLE_RATE, 200));

  // 核心共鸣峰值 vs 谷底对比（核心独奏层）
  const corePeak = renderChassisLoop(id, {
    ...loopBase,
    layers: { engine: false, motion: false, core: true },
    state: { ...loopBase.state, coreSpec: spec.peakCoreSpec },
  });
  const coreTrough = renderChassisLoop(id, {
    ...loopBase,
    layers: { engine: false, motion: false, core: true },
    state: { ...loopBase.state, coreSpec: 0.467 },
  });
  const peakRms = analyzeAudio(corePeak).rms;
  const troughRms = analyzeAudio(coreTrough).rms;
  resonanceChecks.push({ id, peakRms, troughRms, ratio: peakRms / troughRms });
  if (peakRms <= troughRms * 1.8) {
    failures.push(`${id} 核心共鸣峰谷对比不足: peak=${peakRms} trough=${troughRms}`);
  }

  manifestEntries[id] = {
    name: spec.name,
    nameEn: spec.nameEn,
    accent: spec.accent,
    keywords: spec.keywords,
    soundDesign: {
      overview: spec.description,
      engine: spec.engineNote,
      motion: spec.motionNote,
      core: spec.coreNote,
    },
    acousticParams: {
      coreBaseHz: spec.coreBaseHz,
      corePulseHz: spec.corePulseHz,
      rpmResponse: spec.rpmResponse,
      motionRateAtFullSpeed: spec.motionRateAtFullSpeed,
      referenceTopSpeedPx: spec.referenceTopSpeedPx,
      peakCoreSpec: spec.peakCoreSpec,
      peakPowerPU: Number(corePower(spec.peakCoreSpec).toFixed(4)),
      peakResonance: Number(coreResonanceAt(spec.peakCoreSpec).toFixed(4)),
      troughResonanceRef: Number(coreResonanceAt(0.467).toFixed(4)),
    },
    files: {
      driveLoop: { ...driveInfo, refSpeed: REF_SPEED },
      engineLoop: { ...engineInfo, refSpeed: REF_SPEED },
      motionLoop: { ...motionInfo, refSpeed: REF_SPEED },
      ...actions,
      maneuverDemo: maneuverInfo,
    },
  };
}

// 跨底盘频谱层次检查：动力源低频能量占比应按 装甲车 < 轻坦 < 中坦 < 重坦 严格递增
for (let i = 1; i < engineLowRatios.length; i++) {
  if (!(engineLowRatios[i] > engineLowRatios[i - 1] + 0.05)) {
    failures.push(`动力源低频占比层次未拉开: ${engineLowRatios.map((v) => v.toFixed(3)).join(' / ')}`);
  }
}

const manifest = {
  meta: {
    sampleRate: CHASSIS_AUDIO_SAMPLE_RATE,
    channels: 2,
    bitDepth: 16,
    format: 'PCM WAV (little-endian)',
    loopRefSpeed: REF_SPEED,
    playbackRateRule: 'loop 的 playbackRate ≈ max(0.25, abs(speed) / 0.65)，gain 随速度/油门平滑调节；动作音直接单次播放',
    liveSynthModule: 'src/chassis/chassisAudio.ts（ChassisDriveSynth 实时参数合成，与烘焙同源）',
    webAudioWrapper: 'src/chassis/chassisAudioPlayer.ts（ChassisAudioEngine）',
    corePeaks: CORE_POWER_PEAKS,
    coreResonanceRule: 'coreResonanceAt(x) 与底盘贴图四段光环使用同一高斯共振公式；峰上五度/八度纯净，谷底失谐拍频',
  },
  chassisOrder: ORDER,
  chassis: manifestEntries,
  diagnostics: {
    engineLowBandRatios: engineLowRatios.map((v) => Number(v.toFixed(4))),
    coreResonancePeakVsTrough: resonanceChecks.map((r) => ({
      id: r.id,
      peakRms: r.peakRms,
      troughRms: r.troughRms,
      ratio: Number(r.ratio.toFixed(2)),
    })),
  },
};

fs.writeFileSync(path.join(OUT_DIR, 'audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('\n[bake-audio] audio-manifest.json 已生成');
console.log('[bake-audio] 动力源 <200Hz 低频占比:', manifest.diagnostics.engineLowBandRatios.join(' → '));
console.log('[bake-audio] 核心峰/谷响度比:', manifest.diagnostics.coreResonancePeakVsTrough.map((r) => `${r.id}:${r.ratio}x`).join(', '));

if (failures.length > 0) {
  console.error('\n[bake-audio] 质检未通过:');
  for (const f of failures) console.error('  - ' + f);
  process.exit(1);
}
console.log('[bake-audio] 全部 36 个 WAV 与频谱/共振/接缝质检通过！');
