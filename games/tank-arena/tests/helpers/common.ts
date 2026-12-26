/**
 * 测试公共辅助（数值断言、PNG 头读取、WAV 解析、波形区间统计、常用测试蓝图）
 * 仅供 tests/*.test.ts 引用；不参与生产构建。
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';

import { createDefaultUnitBlueprint, createSlotAssembly, type UnitBlueprint } from '../../src/unit';

/** 断言数值在期望值 ± eps 内 */
export function near(actual: number, expected: number, eps: number, message?: string): void {
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${message ?? '数值偏差过大'}：实际 ${actual}，期望 ${expected} ± ${eps}`,
  );
}

/** 读取 PNG IHDR 头（无需第三方库）：返回宽高、位深、颜色类型 */
export function readPngHeader(filePath: string): { width: number; height: number; bitDepth: number; colorType: number } {
  const buf = fs.readFileSync(filePath);
  assert(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), `${filePath} 不是有效 PNG`);
  assert.equal(buf.toString('ascii', 12, 16), 'IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf[24],
    colorType: buf[25],
  };
}

export interface ParsedWav {
  channels: number;
  sampleRate: number;
  bitDepth: number;
  frames: number;
  peak: number;
  rms: number;
  seamJumpRatio: number;
  /** 接缝跳变在全部相邻采样差中的分位（0..1；< 0.995 表示接缝并不比曲内普通采样跳变更突兀） */
  seamPercentile: number;
  samplesL: Int16Array;
  samplesR: Int16Array;
}

/** 解析 16-bit 立体声 PCM WAV 并统计峰值 / 响度 / 循环接缝 */
export function parseWav(filePath: string): ParsedWav {
  const buf = fs.readFileSync(filePath);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF', `${filePath} 不是 RIFF`);
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE', `${filePath} 不是 WAVE`);
  assert.equal(buf.toString('ascii', 36, 40), 'data', `${filePath} 缺少 data 块`);
  const channels = buf.readUInt16LE(22);
  const sampleRate = buf.readUInt32LE(24);
  const bitDepth = buf.readUInt16LE(34);
  const dataBytes = buf.readUInt32LE(40);
  assert.equal(buf.length, 44 + dataBytes, `${filePath} 文件长度与 data 块不符`);
  const frames = dataBytes / 4;
  const samplesL = new Int16Array(frames);
  const samplesR = new Int16Array(frames);
  for (let i = 0; i < frames; i += 1) {
    samplesL[i] = buf.readInt16LE(44 + i * 4);
    samplesR[i] = buf.readInt16LE(46 + i * 4);
  }
  const seamJump =
    (Math.abs(samplesL[0] / 32768 - samplesL[frames - 1] / 32768) +
      Math.abs(samplesR[0] / 32768 - samplesR[frames - 1] / 32768)) *
    0.5;
  let peak = 0;
  let sumSq = 0;
  let diffSum = 0;
  let smallerThanSeam = 0;
  for (let i = 0; i < frames; i += 1) {
    const l = samplesL[i] / 32768;
    const r = samplesR[i] / 32768;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
    sumSq += (l * l + r * r) * 0.5;
    const prevIdx = i === 0 ? frames - 1 : i - 1;
    const prevL = samplesL[prevIdx] / 32768;
    const prevR = samplesR[prevIdx] / 32768;
    const step = (Math.abs(l - prevL) + Math.abs(r - prevR)) * 0.5;
    diffSum += step;
    if (step < seamJump) smallerThanSeam += 1;
  }
  const meanAbsDiff = diffSum / frames;
  return {
    channels,
    sampleRate,
    bitDepth,
    frames,
    peak: Number(peak.toFixed(4)),
    rms: Number(Math.sqrt(sumSq / frames).toFixed(4)),
    seamJumpRatio: meanAbsDiff > 1e-9 ? Number((seamJump / meanAbsDiff).toFixed(3)) : 0,
    seamPercentile: Number((smallerThanSeam / frames).toFixed(4)),
    samplesL,
    samplesR,
  };
}

/** 单声道浮点波形在 [t0, t1) 秒窗口内的 RMS */
export function rmsRange(buf: Float32Array, t0: number, t1: number, sr = 44100): number {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(buf.length, Math.floor(t1 * sr));
  let s = 0;
  for (let i = i0; i < i1; i++) s += buf[i] * buf[i];
  return i1 > i0 ? Math.sqrt(s / (i1 - i0)) : 0;
}

/** 单声道浮点波形在 [t0, t1) 秒窗口内的峰值 */
export function peakRange(buf: Float32Array, t0: number, t1: number, sr = 44100): number {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(buf.length, Math.floor(t1 * sr));
  let p = 0;
  for (let i = i0; i < i1; i++) p = Math.max(p, Math.abs(buf[i]));
  return p;
}

/** 测试用中坦蓝图：标准炮 + 机枪 */
export function playerMedium(): UnitBlueprint {
  const bp = createDefaultUnitBlueprint('medium-tank', '测试中坦');
  bp.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('machine-gun')];
  return bp;
}

/** 测试用轻坦蓝图（默认无炮塔） */
export function enemyLight(): UnitBlueprint {
  return createDefaultUnitBlueprint('light-tank', '测试轻坦');
}

/** 兼容旧命名：测试用轻坦蓝图 */
export const lightTestBlueprint = enemyLight;
