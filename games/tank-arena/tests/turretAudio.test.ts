/**
 * 炮台方向机转动与换弹声音自动化测试
 *
 * 覆盖：
 * 1. 三种供弹机构判定与换弹参数规范化；
 * 2. 换弹 WAV 时长严格等于 reloadTime、闭锁声落在结束前一刻；
 * 3. 方向机转动无缝循环接缝、物理转向动作动静对比；
 * 4. 实时合成器（TurretTraverseSynth / TurretReloadSynth）物理积分与换弹状态机；
 * 5. 换弹 + 转动联合演示时间线边界；
 * 6. 烘焙素材（public/assets/turret/audio/）与 manifest 一致性。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { TURRET_PRESETS } from '../src/turret/spec';
import { evaluateTurret } from '../src/turret/traverse';
import {
  loaderKindForCapacity,
  resolveTurretReloadParams,
  renderTurretReloadClip,
  TurretReloadSynth,
} from '../src/turret/turretReloadAudio';
import {
  analyzeTurretAudio,
  renderTurretTraverseCycle,
  renderTurretTraverseLoop,
  TurretTraverseSynth,
} from '../src/turret/turretAudio';
import {
  TURRET_TRAVERSE_CYCLE_DURATION,
  getTurretDemoDuration,
  getTurretDemoState,
  getTurretTraverseCycleOmega,
} from '../src/turretAudioLab/demoScene';

import { rmsRange, peakRange } from './helpers/common';
const SR = 44100;

describe('炮台换弹参数与三种供弹机构', () => {
  it('弹药容量自动判定供弹机构：1 发单发装填、2~20 发弹匣、20 发以上弹链', () => {
    assert.equal(loaderKindForCapacity(1), 'single');
    assert.equal(loaderKindForCapacity(2), 'magazine');
    assert.equal(loaderKindForCapacity(20), 'magazine');
    assert.equal(loaderKindForCapacity(21), 'belt');
    assert.equal(loaderKindForCapacity(60), 'belt');

    const d = resolveTurretReloadParams();
    assert.equal(d.loaderType, 'magazine');
    assert.equal(d.reloadTime, 1.5);
    assert.equal(d.magazineSize, 10);
    assert.equal(d.duration, 1.5);

    // reloadTime 过小时兜底 0.15s 最小闭锁提示时长
    const tiny = resolveTurretReloadParams({ reloadTime: 0.02 });
    assert.equal(tiny.duration, 0.15);
    assert.equal(tiny.reloadTime, 0.02);
  });

  it('三种供弹机构换弹 WAV 时长严格等于 reloadTime，闭锁声落在结束前一刻', () => {
    const cases = [
      { kind: 'single', input: { id: 's', mass: 3.5, reloadTime: 1.7, magazineSize: 1 } },
      { kind: 'magazine', input: { id: 'm', mass: 3.5, reloadTime: 1.5, magazineSize: 10 } },
      { kind: 'belt', input: { id: 'b', mass: 1.6, reloadTime: 2.5, magazineSize: 60 } },
    ] as const;

    for (const { kind, input } of cases) {
      const params = resolveTurretReloadParams(input);
      assert.equal(params.loaderType, kind);
      const clip = renderTurretReloadClip(input, SR);
      assert(Math.abs(clip.duration - input.reloadTime) <= 1 / SR + 1e-9, `${kind} 时长应严格等于 reloadTime`);
      assert.equal(clip.left.length, Math.round(input.reloadTime * SR));

      const stats = analyzeTurretAudio(clip);
      assert(Math.abs(stats.peak - 0.84) < 1e-3, `${kind} 峰值应归一化到 0.84，实际 ${stats.peak}`);
      assert(stats.rms > 0.04 && stats.rms < 0.4, `${kind} 响度应在合理范围，实际 ${stats.rms}`);

      // 结尾 0.16s 内出现闭锁提示峰值
      const lockPeak = peakRange(clip.left, clip.duration - 0.16, clip.duration - 0.01);
      assert(lockPeak > 0.3, `${kind} 闭锁声过弱 lockPeak=${lockPeak}`);
    }

    // 不同供弹机构声学不同（单发 / 弹匣 / 弹链两两不可完全相同）
    const single = renderTurretReloadClip(cases[0].input, SR);
    const mag = renderTurretReloadClip(cases[1].input, SR);
    assert.notEqual(single.left[Math.floor(SR * 0.5)], mag.left[Math.floor(SR * 0.5)]);
  });
});

describe('炮台方向机转动声音', () => {
  it('匀速转动循环无缝衔接（纯周期音，无随机噪声层）', () => {
    const spec = TURRET_PRESETS['standard-mb'];
    const loop = renderTurretTraverseLoop(spec, { powerPU: 0.6, speedFraction: 0.62, sampleRate: SR });
    assert.equal(loop.left.length, Math.round(2.0 * SR));
    const stats = analyzeTurretAudio(loop);
    assert(stats.seamJumpRatio < 2.5, `循环接缝不连续 seam=${stats.seamJumpRatio}`);
    assert(stats.rms > 0.03, `循环响度过低 rms=${stats.rms}`);
    // 去掉噪声层后左右声道几乎同相（仅齿圈有极轻微相位差），不再有去相关噪声底衬
    assert(stats.stereoCorrelation >= 0.9 && stats.stereoCorrelation <= 1, `立体声相关异常 ${stats.stereoCorrelation}`);
  });

  it('转向动作演示：转动段有明显能量，结尾静止段安静', () => {
    const spec = TURRET_PRESETS['light-ap'];
    const cycle = renderTurretTraverseCycle(spec, { powerPU: 0.6, sampleRate: SR });
    assert(Math.abs(cycle.duration - TURRET_TRAVERSE_CYCLE_DURATION) < 0.01);
    const moveRms = rmsRange(cycle.left, 0.7, 1.9);
    const tailRms = rmsRange(cycle.left, cycle.duration - 0.35, cycle.duration - 0.02);
    assert(moveRms > 0.03, `转动段能量过低 ${moveRms}`);
    assert(tailRms < moveRms * 0.5, `结尾未安静下来 move=${moveRms} tail=${tailRms}`);
  });

  it('惯量越大转速越低；重型炮塔需更高方向机功率才可转动', () => {
    const speeds = [
      evaluateTurret(0.6, TURRET_PRESETS['light-ap']).maxSpeedDeg,
      evaluateTurret(0.6, TURRET_PRESETS['standard-mb']).maxSpeedDeg,
      evaluateTurret(1.0, TURRET_PRESETS['long-barrel']).maxSpeedDeg,
      evaluateTurret(1.6, TURRET_PRESETS['heavy-siege']).maxSpeedDeg,
    ];
    for (let i = 1; i < speeds.length; i++) {
      assert(speeds[i] > 0 && speeds[i] < speeds[i - 1], `转速应随炮塔惯量递减: ${speeds.map((v) => v.toFixed(1)).join(' / ')}`);
    }
    // 14t 重型炮塔在 0.6PU 下低于静摩擦阈值无法转动（物理公式的真实结果）
    assert.equal(evaluateTurret(0.6, TURRET_PRESETS['heavy-siege']).maxSpeedDeg, 0);
  });

  it('实时合成器：驱动到目标转速、断电惯量滑行停稳、反向可逆', () => {
    const spec = TURRET_PRESETS['standard-mb'];
    const synth = new TurretTraverseSynth(spec, { powerPU: 0.6, sampleRate: SR });
    const block = 512;
    const l = new Float32Array(block);
    const r = new Float32Array(block);

    const run = (seconds: number) => {
      const total = Math.round(seconds * SR);
      for (let done = 0; done < total; done += block) synth.processBlock(l, r, 0, Math.min(block, total - done));
    };

    const t0 = synth.getTelemetry();
    assert.equal(t0.omega, 0);
    assert.equal(t0.powered, false);

    const cap = t0.maxSpeed;
    synth.setTargetOmega(cap);
    run(1.5);
    const t1 = synth.getTelemetry();
    assert.equal(t1.powered, true);
    assert(t1.omega > cap * 0.85 && t1.omega <= cap + 1e-6, `应接近最大角速度，实际 ${t1.omega}/${cap}`);
    assert(t1.angle > 0.5, '持续右转应累计正转角');

    // 松开方向机：仅靠固有摩擦滑行，最终停稳
    synth.setTargetOmega(0);
    run(2.0);
    const t2 = synth.getTelemetry();
    assert.equal(t2.omega, 0);
    assert.equal(t2.powered, false);
    assert(t2.angle > t1.angle, '滑行期间仍继续转动一段距离');

    // 反向驱动
    synth.setTargetOmega(-cap);
    run(1.5);
    assert(synth.getTelemetry().omega < -cap * 0.85);

    synth.reset();
    assert.equal(synth.getTelemetry().omega, 0);
    assert.equal(synth.getTelemetry().angle, 0);
  });
});

describe('炮台换弹实时合成器状态机', () => {
  it('startReload 防重复触发、进度推进并在 reloadTime 到点回到就绪', () => {
    const synth = new TurretReloadSynth({ id: 't', mass: 3.5, reloadTime: 0.9, magazineSize: 10 }, SR);
    const block = 1024;
    const l = new Float32Array(block);
    const r = new Float32Array(block);

    const run = (seconds: number) => {
      const total = Math.round(seconds * SR);
      let energy = 0;
      for (let done = 0; done < total; done += block) {
        l.fill(0);
        r.fill(0);
        synth.processBlock(l, r, 0, Math.min(block, total - done));
        for (let i = 0; i < block; i++) energy += l[i] * l[i];
      }
      return Math.sqrt(energy / Math.max(1, total));
    };

    assert.equal(synth.getTelemetry().isReloading, false);
    assert.equal(synth.startReload(), true);
    assert.equal(synth.startReload(), false, '换弹中重复触发应被忽略');

    const rms = run(0.4);
    const mid = synth.getTelemetry();
    assert.equal(mid.isReloading, true);
    assert(mid.progress01 > 0.3 && mid.progress01 < 0.6, `进度异常 ${mid.progress01}`);
    assert(mid.reloadLeft > 0);
    assert(rms > 0.01, '换弹中应有明显机械声能量');

    run(0.55);
    const done = synth.getTelemetry();
    assert.equal(done.isReloading, false, 'reloadTime 到点后应自动回到就绪');
    assert.equal(done.progress01, 1);
    assert.equal(done.reloadLeft, 0);
  });

  it('支持本次覆盖换弹时长与提前终止', () => {
    const synth = new TurretReloadSynth({ id: 't', mass: 1.6, reloadTime: 2.5, magazineSize: 60 }, SR);
    const block = 1024;
    const l = new Float32Array(block);
    const r = new Float32Array(block);
    const run = (seconds: number) => {
      const total = Math.round(seconds * SR);
      for (let done = 0; done < total; done += block) synth.processBlock(l, r, 0, Math.min(block, total - done));
    };

    assert.equal(synth.startReload(0.6), true);
    assert.equal(synth.getTelemetry().reloadTime, 0.6);
    run(0.65);
    assert.equal(synth.getTelemetry().isReloading, false);

    assert.equal(synth.startReload(), true);
    run(0.2);
    assert.equal(synth.getTelemetry().isReloading, true);
    synth.stopReload();
    assert.equal(synth.getTelemetry().isReloading, false);
  });
});

describe('换弹 + 方向机转动联合演示时间线', () => {
  it('总时长覆盖完整换弹，任意换弹时长下时间线连续无 NaN', () => {
    assert.equal(getTurretDemoDuration(1.5), 4.6);
    assert.equal(getTurretDemoDuration(2.5), 4.9);
    assert.equal(getTurretDemoDuration(4), 6.4);
    assert.equal(getTurretDemoDuration(0.15), 4.6);

    for (const rt of [0.15, 1, 1.5, 2.5, 3.5, 4, 8]) {
      const total = getTurretDemoDuration(rt);
      assert(total > rt + 1, `总时长应长于换弹时长 rt=${rt}`);
      const start = getTurretDemoState(0, rt);
      assert(Math.abs(start.aimAngle) < 1e-6);
      assert(start.label.length > 0);
      let prev = start.aimAngle;
      for (let t = 0.05; t < total; t += 0.05) {
        const st = getTurretDemoState(t, rt);
        assert(Number.isFinite(st.aimAngle), `t=${t} 出现非有限角度`);
        assert(st.label.length > 0);
        assert(st.aimAngle >= -1.6 && st.aimAngle <= 1.6);
        // 相邻 50ms 采样点角度变化受方向机最大转速约束，不会瞬移
        assert(Math.abs(st.aimAngle - prev) < 0.5, `t=${t} 角度跳变过大`);
        prev = st.aimAngle;
      }
      const end = getTurretDemoState(total, rt);
      assert(Math.abs(end.aimAngle - 0.55) < 1e-6, '演示结束应回到前方偏右并停稳');
    }
  });

  it('纯转动演示目标角速度分段与物理动作一致', () => {
    const cap = 1.2;
    assert.equal(getTurretTraverseCycleOmega(0.1, cap), 0);
    assert.equal(getTurretTraverseCycleOmega(1.0, cap), cap);
    assert.equal(getTurretTraverseCycleOmega(2.7, cap), 0);
    assert(Math.abs(getTurretTraverseCycleOmega(3.8, cap) - -cap * 0.88) < 1e-12);
    assert.equal(getTurretTraverseCycleOmega(5.0, cap), 0);
  });
});

describe('炮台换弹声音烘焙素材（public/assets/turret/audio/）', () => {
  const dir = path.join(process.cwd(), 'public/assets/turret/audio');
  const manifestPath = path.join(dir, 'turret-audio-manifest.json');

  it('manifest 索引 3 种供弹机构，全部 WAV 文件头与时长一致', () => {
    assert(fs.existsSync(manifestPath), '缺少 turret-audio-manifest.json，请先运行 npm run bake:turret-audio');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

    assert.equal(manifest.meta.sampleRate, SR);
    assert.equal(manifest.meta.previewPage, '/turret-audio.html');
    assert.deepEqual(manifest.loaderOrder, ['single', 'magazine', 'belt']);
    assert.equal(manifest.diagnostics.reloadDurationMatchAllOk, true);

    const checkWav = (info: { file: string; duration: number }, label: string) => {
      const file = path.join(dir, info.file);
      assert(fs.existsSync(file), `${label} 缺少烘焙文件 ${info.file}`);
      const buf = fs.readFileSync(file);
      assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${info.file} 非 RIFF`);
      assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `${info.file} 非 WAVE`);
      assert.equal(buf.readUInt16LE(22), 2, `${info.file} 应为立体声`);
      assert.equal(buf.readUInt32LE(24), SR, `${info.file} 采样率不符`);
      assert.equal(buf.readUInt16LE(34), 16, `${info.file} 应为 16-bit`);
      const dataBytes = buf.readUInt32LE(40);
      assert.equal(dataBytes, buf.length - 44, `${info.file} data 块长度不符`);
      const duration = dataBytes / 4 / SR;
      assert(Math.abs(duration - info.duration) <= 1 / SR + 1e-6, `${info.file} 时长与 manifest 不一致`);
    };

    for (const kind of manifest.loaderOrder) {
      const entry = manifest.loaders[kind];
      assert(entry, `manifest 缺少供弹机构 ${kind}`);
      assert.equal(entry.loaderType, kind);
      checkWav(entry.files.reload, `${kind} reload`);
      checkWav(entry.files.demo, `${kind} demo`);
      // 换弹 WAV 时长严格等于 reloadTime
      assert(
        Math.abs(entry.files.reload.duration - entry.params.reloadTime) <= 1 / SR + 1e-6,
        `${kind} reload 时长应等于 reloadTime`,
      );
    }
  });
});
