/**
 * 战斗音乐重设计自动化测试（保留六首版）
 *
 * 验证目标：
 * - 只保留 V1 / V2 / V4（完整版）、V6（仅第一段循环，已删去末尾 Riser）、V7 / V9（仅前两段循环：
 *   保留原潜伏段 + 惊吓余波段，已删去第一段末尾惊吓前的渐强 Riser 与原第二段末尾的 Riser / 滚奏 / 加花收尾推进）；
 *   未保留的 V3 / V5 / V8 已从设定、注册表、manifest 与磁盘 WAV 中删除；
 * - 每首曲目在每个段落内部施加轻微音高调制（约 ±10 音分慢速漂移，不改调性、时长与循环接缝）；
 * - 烘焙产物（public/assets/maps/battle-redesign/*.wav 与 battle-music-manifest.json）存在且与设定同步；
 * - 每个 WAV 均为 44.1kHz 16-bit 立体声无缝循环：接缝连续、首尾有声音、峰值与响度合规；
 * - V7 / V9 的潜伏段可听且明显更安静，惊吓重击在第 5 小节第 1 拍出现明显跃升，余波段保持推进且末尾无突兀收尾；
 * - 保留六首在调式、速度、频谱质心上仍有区分度；合成内核可离线复现烘焙结果。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BATTLE_PITCH_MOD,
  BATTLE_VARIANTS,
  BATTLE_VARIANT_RENDERERS,
  getBattleVariantMeta,
  renderBattleVariant,
  type BattleVariantMeta,
} from '../src/battleMusicLab/index';
import { applySectionPitchModulation } from '../src/battleMusicLab/effects';
import { renderEndgameProtocol } from '../src/battleMusicLab/v6EndgameProtocol';
import { analyzeMapMusic } from '../src/maps/mapMusic';

import { parseWav } from './helpers/common';
import type { ParsedWav } from './helpers/common';
const rootDir = process.cwd();
const audioDir = path.join(rootDir, 'public', 'assets', 'maps', 'battle-redesign');
const manifestPath = path.join(audioDir, 'battle-music-manifest.json');
const SR = 44100;

const KEPT_IDS = ['iron-curtain', 'sandstorm-overdrive', 'cold-steel-in-seven', 'endgame-protocol', 'contact-shock', 'heartbeat-contact'];
const KEPT_CODES = ['V1', 'V2', 'V4', 'V6', 'V7', 'V9'];
const REMOVED_IDS = ['neon-manhunt', 'inferno-counterattack', 'ambush'];
const SHOCK_IDS = ['contact-shock', 'heartbeat-contact'];

function rmsRangeWav(wav: ParsedWav, t0: number, t1: number): number {
  const i0 = Math.max(0, Math.floor(t0 * SR));
  const i1 = Math.min(wav.frames, Math.floor(t1 * SR));
  let s = 0;
  for (let i = i0; i < i1; i += 1) {
    const l = wav.samplesL[i] / 32768;
    const r = wav.samplesR[i] / 32768;
    s += (l * l + r * r) * 0.5;
  }
  return i1 > i0 ? Math.sqrt(s / (i1 - i0)) : 0;
}

function peakRangeWav(wav: ParsedWav, t0: number, t1: number): number {
  const i0 = Math.max(0, Math.floor(t0 * SR));
  const i1 = Math.min(wav.frames, Math.floor(t1 * SR));
  let peak = 0;
  for (let i = i0; i < i1; i += 1) {
    peak = Math.max(peak, Math.abs(wav.samplesL[i]) / 32768, Math.abs(wav.samplesR[i]) / 32768);
  }
  return peak;
}

function durationOf(meta: BattleVariantMeta): number {
  return (meta.bars * meta.beatsPerBar * 60) / meta.bpm;
}

function barSecOf(meta: BattleVariantMeta): number {
  return (60 / meta.bpm) * meta.beatsPerBar;
}

/** 统计一段时间窗内平均基频（通过插值上升过零点） */
function avgFreqInWindow(buf: Float32Array, sr: number, t0: number, t1: number): number {
  const i0 = Math.max(0, Math.floor(t0 * sr));
  const i1 = Math.min(buf.length - 2, Math.floor(t1 * sr));
  const crossings: number[] = [];
  for (let i = i0; i < i1; i += 1) {
    if (buf[i] <= 0 && buf[i + 1] > 0) {
      crossings.push(i + -buf[i] / (buf[i + 1] - buf[i]));
    }
  }
  if (crossings.length < 2) return 0;
  const span = crossings[crossings.length - 1] - crossings[0];
  return ((crossings.length - 1) * sr) / span;
}

describe('战斗音乐重设计 · 保留曲目设定', () => {
  it('只保留 V1/V2/V4/V6/V7/V9 六首，未提到的 V3/V5/V8 已删除', () => {
    assert.deepEqual(BATTLE_VARIANTS.map((v) => v.id), KEPT_IDS);
    assert.deepEqual(BATTLE_VARIANTS.map((v) => v.code), KEPT_CODES);
    assert.deepEqual(Object.keys(BATTLE_VARIANT_RENDERERS).sort(), [...KEPT_IDS].sort());
    for (const removed of REMOVED_IDS) {
      assert.throws(() => getBattleVariantMeta(removed), /未知战斗音乐重设计曲目/, `${removed} 应已删除`);
      assert.equal(BATTLE_VARIANT_RENDERERS[removed], undefined, `${removed} 渲染器应已删除`);
    }
    assert.equal(BATTLE_PITCH_MOD.depthCents, 10);
    assert.ok(BATTLE_PITCH_MOD.rateHz > 0 && BATTLE_PITCH_MOD.rateHz < 1, '音高调制速率应为慢速漂移');
  });

  it('六首曲目设定完整、段落连续覆盖全曲', () => {
    for (const meta of BATTLE_VARIANTS) {
      assert.equal(getBattleVariantMeta(meta.id).id, meta.id);
      assert.ok(meta.name.length > 0 && meta.englishName.length > 0, `${meta.id} 缺少名称`);
      assert.ok(meta.genre.length > 0 && meta.tagline.length > 0, `${meta.id} 缺少风格/标语`);
      assert.ok(meta.description.length > 40, `${meta.id} 描述过短`);
      assert.ok(meta.groove.length > 0 && meta.harmony.length > 0, `${meta.id} 缺少律动/和声说明`);
      assert.ok(meta.instrumentation.length > 0 && meta.mixNote.length > 0, `${meta.id} 缺少配器/混音说明`);
      assert.ok(meta.keyName.length > 0, `${meta.id} 缺少调式`);
      assert.ok(meta.tags.length >= 3, `${meta.id} 标签不足`);
      assert.ok(meta.suggestedBiomes.length >= 1, `${meta.id} 缺少适合地图`);
      assert.match(meta.accent, /^#[0-9a-fA-F]{6}$/, `${meta.id} accent 颜色非法`);
      assert.match(meta.accent2, /^#[0-9a-fA-F]{6}$/, `${meta.id} accent2 颜色非法`);
      assert.ok(meta.bpm >= 80 && meta.bpm <= 180, `${meta.id} BPM 超出合理范围`);
      assert.ok(meta.beatsPerBar >= 3 && meta.beatsPerBar <= 5, `${meta.id} 每小节拍数异常`);
      const dur = durationOf(meta);
      assert.ok(dur >= 7 && dur <= 48, `${meta.id} 循环时长 ${dur.toFixed(1)}s 超出合理范围`);
      assert.ok(meta.mixNote.includes('音高调制'), `${meta.id} 混音说明应注明每段音高调制`);

      assert.ok(meta.structure.length >= 1, `${meta.id} 缺少段落`);
      assert.equal(meta.structure[0].startBar, 0, `${meta.id} 首段应从第 0 小节开始`);
      for (let k = 0; k < meta.structure.length; k += 1) {
        const s = meta.structure[k];
        assert.ok(s.endBar > s.startBar, `${meta.id} 段落 ${s.name} 区间非法`);
        assert.ok(s.label.length > 0 && s.name.length > 0 && s.note.length > 0, `${meta.id} 段落 ${k} 文案不完整`);
        if (k > 0) assert.equal(s.startBar, meta.structure[k - 1].endBar, `${meta.id} 段落 ${s.name} 与前段不连续`);
      }
      assert.equal(meta.structure[meta.structure.length - 1].endBar, meta.bars, `${meta.id} 段落未覆盖到曲尾`);
    }
  });

  it('V6 只取第一段并循环；V7/V9 保留原潜伏段与前两段循环，并已删去末尾突兀的收尾推进', () => {
    // V6：仅第一段「序章」4 小节循环
    const v6 = getBattleVariantMeta('endgame-protocol');
    assert.equal(v6.bars, 4, 'V6 应只保留第一段 4 小节');
    assert.equal(v6.structure.length, 1, 'V6 应只有一个段落');
    assert.equal(v6.structure[0].label, '序章');
    assert.equal(v6.structure[0].startBar, 0);
    assert.equal(v6.structure[0].endBar, 4);
    assert.equal(v6.contactShockBar, undefined);
    assert.ok(v6.tags.includes('仅取第一段循环'), 'V6 应标注仅取第一段循环');
    assert.ok(!v6.instrumentation.includes('Riser'), 'V6 配器不应再包含已删去的 Riser');
    assert.ok(v6.description.includes('已删去') && v6.description.includes('Riser'), 'V6 描述应注明已删去末尾 Riser');
    assert.ok(v6.structure[0].note.includes('已删去'), 'V6 段落说明应注明已删去原 Riser 收尾');

    // V7/V9：仅前两段（4 小节潜伏 + 4 小节惊吓余波），原潜伏段保留
    for (const id of SHOCK_IDS) {
      const meta = getBattleVariantMeta(id);
      assert.equal(meta.bars, 8, `${id} 应只保留前两段共 8 小节`);
      assert.equal(meta.contactShockBar, 4, `${id} 惊吓点应在第 5 小节第 1 拍（0 基第 4 小节）`);
      assert.equal(meta.structure.length, 2, `${id} 只应保留两个段落`);
      assert.equal(meta.structure[0].startBar, 0);
      assert.equal(meta.structure[0].endBar, 4);
      assert.ok(!meta.structure[0].name.includes('静音'), `${id} 第一段应恢复为可听的潜伏段，不再是纯静音`);
      assert.ok(!meta.structure[0].note.includes('不渲染'), `${id} 第一段不应再写不渲染任何声音`);
      assert.ok(meta.structure[0].note.includes('心跳'), `${id} 第一段潜伏说明应保留心跳底鼓`);
      assert.equal(meta.structure[1].startBar, 4);
      assert.equal(meta.structure[1].endBar, 8);
      assert.ok(meta.structure[1].name.includes('惊') || meta.structure[1].name.includes('接'), `${id} 第二段应为惊吓/接触段`);
      assert.ok(meta.structure[1].note.includes('已删去'), `${id} 第二段说明应注明已删去末尾收尾推进`);
      assert.ok(meta.tags.includes('接触惊吓'), `${id} 应带接触惊吓标签`);
      assert.ok(meta.tags.includes('只保留前两段'), `${id} 应标注只保留前两段`);
      assert.ok(meta.description.includes('只保留') && meta.description.includes('已删去'), `${id} 描述应说明只保留前两段并删去末尾收尾推进`);
      assert.ok(!meta.description.includes('纯静音'), `${id} 不应再描述为纯静音`);
      assert.ok(!meta.description.includes('完全不渲染'), `${id} 不应再描述为完全不渲染`);
      assert.ok(meta.instrumentation.includes('心跳底鼓'), `${id} 配器应保留潜伏段的心跳底鼓`);
      assert.ok(!meta.instrumentation.includes('军鼓滚奏'), `${id} 配器不应再包含已删去的军鼓滚奏`);
      assert.ok(!meta.instrumentation.includes('Riser'), `${id} 配器不应再包含已删去的 Riser`);
      assert.ok(!meta.description.includes('末拍 Riser'), `${id} 不应再保留末尾 Riser 描述`);
      assert.ok(meta.structure[0].note.includes('已删去'), `${id} 第一段说明应注明已删去原末尾惊吓前的渐强 Riser`);
      assert.ok(meta.description.includes('惊吓音出来之前') && meta.description.includes('已删去'), `${id} 描述应注明已删去惊吓前与末尾的 Riser 推进`);
    }
    // V1/V2/V4 完整版不带惊吓点
    for (const meta of BATTLE_VARIANTS.filter((v) => !SHOCK_IDS.includes(v.id) && v.id !== 'endgame-protocol')) {
      assert.equal(meta.contactShockBar, undefined, `${meta.id} 不应设置 contactShockBar`);
      assert.equal(meta.bars, 16, `${meta.id} 应保留完整 16 小节`);
      assert.ok(meta.structure.length >= 3, `${meta.id} 应保留完整段落结构`);
    }
  });
});

describe('段落级轻微音高调制（变调）', () => {
  it('不改变时长/调性/循环接缝，但段内出现约 ±10 音分的缓慢频率漂移', () => {
    const sr = SR;
    const secLen = 2;
    const n = sr * secLen;
    const freq = 440;
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      const v = 0.5 * Math.sin((2 * Math.PI * freq * i) / sr);
      left[i] = v;
      right[i] = v;
    }
    const input = { left, right, sampleRate: sr, duration: secLen };
    const depth = 20;
    const out = applySectionPitchModulation(input, [{ startSec: 0, endSec: secLen }], { depthCents: depth, rateHz: 0.5 });

    assert.equal(out.left.length, n, '输出长度应保持不变');
    assert.equal(out.right.length, n);
    assert.equal(out.sampleRate, sr);
    assert.equal(out.duration, secLen);

    // 调性不变：整段平均频率仍接近 440Hz（±0.5%）
    const wholeFreq = avgFreqInWindow(out.left, sr, 0.05, secLen - 0.05);
    assert.ok(Math.abs(wholeFreq - freq) / freq < 0.005, `平均频率应保持约 440Hz，实际 ${wholeFreq.toFixed(2)}Hz`);

    // 段落内出现缓慢漂移：rateHz=0.5、2 秒段 → 1 个周期，0.5s 处为 +depth 音分，1.5s 处为 -depth 音分
    const fHigh = avgFreqInWindow(out.left, sr, 0.4, 0.6);
    const fLow = avgFreqInWindow(out.left, sr, 1.4, 1.6);
    const expectedRatio = Math.pow(2, (2 * depth) / 1200);
    assert.ok(fHigh > fLow * 1.01, `正半周频率应高于负半周：${fHigh.toFixed(2)} vs ${fLow.toFixed(2)}`);
    const ratio = fHigh / fLow;
    assert.ok(Math.abs(ratio - expectedRatio) < 0.012, `频率漂移幅度应接近 ±${depth} 音分（比值 ${ratio.toFixed(4)}，期望 ${expectedRatio.toFixed(4)}）`);

    // 峰值保持（避免插值过冲改变响度）
    let peakIn = 0;
    let peakOut = 0;
    let diffSq = 0;
    for (let i = 0; i < n; i += 1) {
      peakIn = Math.max(peakIn, Math.abs(left[i]));
      peakOut = Math.max(peakOut, Math.abs(out.left[i]));
      const d = out.left[i] - left[i];
      diffSq += d * d;
    }
    assert.ok(Math.abs(peakOut - peakIn) < 0.002, `峰值应保持不变：${peakOut} vs ${peakIn}`);
    assert.ok(Math.sqrt(diffSq / n) > 0.001, '调制后波形应与原始波形有可测差异');

    // 循环接缝连续：整数周期正弦首尾一致，调制后接缝跳变应与普通相邻采样差同量级
    const seam = Math.abs(out.left[0] - out.left[n - 1]);
    let stepSum = 0;
    for (let i = 1; i < n; i += 1) stepSum += Math.abs(out.left[i] - out.left[i - 1]);
    const meanStep = stepSum / (n - 1);
    assert.ok(seam / meanStep < 2.5, `调制后循环接缝应连续，接缝/平均步长=${(seam / meanStep).toFixed(2)}`);
    assert.ok(Math.abs(out.left[0] - left[0]) < 1e-6, '段落起点音高偏移应为 0');
  });

  it('每个保留曲目都经过音高调制包装（与未调制渲染结果不同但时长/峰值一致）', () => {
    const raw = renderEndgameProtocol(SR);
    const modulated = renderBattleVariant('endgame-protocol', SR);
    assert.equal(modulated.left.length, raw.left.length);
    assert.ok(Math.abs(modulated.duration - raw.duration) < 1e-6);
    let maxDiff = 0;
    let peakRaw = 0;
    let peakMod = 0;
    for (let i = 0; i < raw.left.length; i += 1) {
      maxDiff = Math.max(maxDiff, Math.abs(modulated.left[i] - raw.left[i]));
      peakRaw = Math.max(peakRaw, Math.abs(raw.left[i]), Math.abs(raw.right[i]));
      peakMod = Math.max(peakMod, Math.abs(modulated.left[i]), Math.abs(modulated.right[i]));
    }
    assert.ok(maxDiff > 1e-4, '注册表渲染结果应包含音高调制（与原始渲染不同）');
    assert.ok(Math.abs(peakMod - peakRaw) < 0.002, '调制后峰值应与原始渲染一致');
  });
});

describe('烘焙音频资产（6 首无缝循环 WAV + manifest）', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    meta: { sampleRate: number; channels: number; bitDepth: number; previewPage: string };
    order: string[];
    variants: Array<{
      id: string;
      code: string;
      name: string;
      bpm: number;
      bars: number;
      beatsPerBar: number;
      file: string;
      duration: number;
      frames: number;
      sampleRate: number;
      loop: boolean;
      contactShockBar?: number;
      structure: Array<{ label: string; name: string; startBar: number; endBar: number; note: string }>;
      stats: Record<string, number>;
      arc?: {
        shockBar: number;
        shockTimeSec: number;
        introRms: number;
        preRms: number;
        shockRms: number;
        shockPeak: number;
        aftermathRms: number;
        tailRms: number;
        shockSpike: number;
        introVsAftermath: number;
        tailRatio: number;
      };
    }>;
  };

  it('manifest 与保留设定同步，目录内只有 6 个 WAV 且头部格式正确，已删除曲目不再存在', () => {
    assert.equal(manifest.meta.sampleRate, SR);
    assert.equal(manifest.meta.channels, 2);
    assert.equal(manifest.meta.bitDepth, 16);
    assert.equal(manifest.meta.previewPage, '/battle-music.html');
    assert.deepEqual(manifest.order, KEPT_IDS);
    assert.equal(manifest.variants.length, 6);

    // 磁盘上只应存在 6 个 WAV，且与保留曲目一一对应
    const wavFiles = fs.readdirSync(audioDir).filter((f) => f.toLowerCase().endsWith('.wav')).sort();
    assert.deepEqual(wavFiles, KEPT_IDS.map((id) => `${id}.wav`).sort(), '烘焙目录应只保留 6 个 WAV');
    for (const removed of REMOVED_IDS) {
      assert.equal(fs.existsSync(path.join(audioDir, `${removed}.wav`)), false, `${removed}.wav 应已删除`);
      assert.equal(manifest.variants.some((v) => v.id === removed), false, `manifest 不应再包含 ${removed}`);
    }

    for (const meta of BATTLE_VARIANTS) {
      const entry = manifest.variants.find((v) => v.id === meta.id);
      assert.ok(entry, `manifest 缺少 ${meta.id}`);
      assert.equal(entry.code, meta.code);
      assert.equal(entry.name, meta.name);
      assert.equal(entry.bpm, meta.bpm);
      assert.equal(entry.bars, meta.bars);
      assert.equal(entry.beatsPerBar, meta.beatsPerBar);
      assert.equal(entry.file, `${meta.id}.wav`);
      assert.equal(entry.loop, true);
      assert.equal(entry.sampleRate, SR);
      assert.equal(entry.contactShockBar, meta.contactShockBar);
      assert.deepEqual(entry.structure, meta.structure, `${meta.id} manifest 段落结构与设定不同步`);
      const expectedFrames = Math.round(durationOf(meta) * SR);
      assert.equal(entry.frames, expectedFrames, `${meta.id} manifest 帧数与 BPM×小节不符`);
      assert.ok(Math.abs(entry.duration - durationOf(meta)) < 0.002, `${meta.id} manifest 时长不符`);

      const filePath = path.join(audioDir, entry.file);
      assert.ok(fs.existsSync(filePath), `缺少烘焙文件 ${filePath}`);
      const wav = parseWav(filePath);
      assert.equal(wav.channels, 2, `${entry.file} 应为立体声`);
      assert.equal(wav.sampleRate, SR, `${entry.file} 采样率应为 44.1kHz`);
      assert.equal(wav.bitDepth, 16, `${entry.file} 应为 16-bit`);
      assert.equal(wav.frames, expectedFrames, `${entry.file} 帧数不符`);
    }
  });

  it('每首曲子无缝循环：接缝连续、峰值与响度合规且与 manifest 一致', () => {
    for (const meta of BATTLE_VARIANTS) {
      const entry = manifest.variants.find((v) => v.id === meta.id);
      assert.ok(entry, `manifest 缺少 ${meta.id}`);
      const wav = parseWav(path.join(audioDir, entry.file));
      assert.ok(wav.seamJumpRatio < 3, `${entry.file} 循环接缝跳变比过大 ${wav.seamJumpRatio}`);
      assert.ok(wav.seamPercentile < 0.995, `${entry.file} 接缝跳变过于突兀（分位 ${wav.seamPercentile}）`);
      assert.ok(wav.peak <= 0.95, `${entry.file} 峰值过高 ${wav.peak}`);
      assert.ok(wav.rms >= 0.15 && wav.rms <= 0.42, `${entry.file} 响度异常 ${wav.rms}`);
      assert.ok(Math.abs(wav.peak - entry.stats.peak) < 0.01, `${entry.file} 峰值与 manifest 不同步`);
      assert.ok(Math.abs(wav.rms - entry.stats.rms) < 0.01, `${entry.file} 响度与 manifest 不同步`);
      assert.ok(entry.stats.stereoCorrelation < 0.99, `${entry.file} 立体声几乎无宽度`);
      assert.ok(entry.stats.seamJumpRatio < 3, `${entry.file} manifest 接缝指标异常`);

      // 所有曲目首尾 20ms 都应有声音（V7/V9 潜伏段已恢复，不再有静音断口）
      const headRms = rmsRangeWav(wav, 0, 0.02);
      const tailRms = rmsRangeWav(wav, wav.frames / SR - 0.02, wav.frames / SR);
      assert.ok(headRms > 0.002, `${entry.file} 循环开头接近静音`);
      assert.ok(tailRms > 0.002, `${entry.file} 循环结尾接近静音`);
    }
  });

  it('V7/V9 弧线成立：原潜伏段可听且更安静、惊吓点明显跃升、末尾无突兀收尾推进', () => {
    for (const id of SHOCK_IDS) {
      const meta = getBattleVariantMeta(id);
      const entry = manifest.variants.find((v) => v.id === id);
      assert.ok(entry?.arc, `${id} manifest 缺少潜伏→惊吓弧线指标 arc`);
      const arc = entry.arc;
      const wav = parseWav(path.join(audioDir, entry.file));
      const barSec = barSecOf(meta);
      const shockBar = meta.contactShockBar as number;
      const shockT = shockBar * barSec;
      const shockSample = Math.round(shockT * SR);
      const dur = wav.frames / SR;
      assert.equal(arc.shockBar, shockBar);
      assert.ok(Math.abs(arc.shockTimeSec - shockT) < 0.002, `${id} arc.shockTimeSec 与设定不同步`);

      // 原潜伏段已保留：惊吓点之前必须有大量非静音采样（不再是纯静音）
      let nonZeroBefore = 0;
      for (let i = 0; i < shockSample; i += 1) {
        if (wav.samplesL[i] !== 0 || wav.samplesR[i] !== 0) nonZeroBefore += 1;
      }
      assert.ok(nonZeroBefore > shockSample * 0.5, `${id} 原潜伏段应恢复为可听内容（非静音采样仅 ${nonZeroBefore}/${shockSample}）`);

      // 与 manifest 中记录的弧线指标一致（允许 WAV 量化误差）
      const introRms = rmsRangeWav(wav, 0, shockT - 0.08);
      const preRms = rmsRangeWav(wav, shockT - 0.4, shockT - 0.02);
      const shockRms = rmsRangeWav(wav, shockT, shockT + 0.35);
      const shockPeak = peakRangeWav(wav, shockT, shockT + 0.35);
      const aftermathRms = rmsRangeWav(wav, shockT + 0.35, dur);
      const tailRms = rmsRangeWav(wav, dur - 0.3, dur);
      const shockSpike = shockRms / Math.max(1e-6, preRms);
      const introVsAftermath = introRms / Math.max(1e-6, aftermathRms);
      const tailRatio = tailRms / Math.max(1e-6, aftermathRms);

      assert.ok(Math.abs(introRms - arc.introRms) < 0.01, `${id} arc.introRms 与 WAV 不同步`);
      assert.ok(Math.abs(shockRms - arc.shockRms) < 0.01, `${id} arc.shockRms 与 WAV 不同步`);
      assert.ok(Math.abs(shockPeak - arc.shockPeak) < 0.01, `${id} arc.shockPeak 与 WAV 不同步`);
      assert.ok(Math.abs(aftermathRms - arc.aftermathRms) < 0.01, `${id} arc.aftermathRms 与 WAV 不同步`);
      assert.ok(Math.abs(shockSpike - arc.shockSpike) < 0.05, `${id} arc.shockSpike 与 WAV 不同步`);
      assert.ok(Math.abs(introVsAftermath - arc.introVsAftermath) < 0.01, `${id} arc.introVsAftermath 与 WAV 不同步`);
      assert.ok(Math.abs(tailRatio - arc.tailRatio) < 0.05, `${id} arc.tailRatio 与 WAV 不同步`);

      // 潜伏段可听但明显更安静；惊吓点出现跃升与足够冲击；余波段保持推进
      assert.ok(introRms >= 0.02, `${id} 潜伏段应有可听内容 introRms=${introRms.toFixed(3)}`);
      assert.ok(introVsAftermath < 0.7, `${id} 潜伏段不够安静（intro/aftermath=${introVsAftermath.toFixed(2)}）`);
      assert.ok(shockSpike >= 2.0, `${id} 惊吓点跃升不足（${shockSpike.toFixed(2)}×）`);
      assert.ok(shockRms >= 0.25, `${id} 惊吓点冲击不足 shockRms=${shockRms.toFixed(3)}`);
      assert.ok(shockPeak >= 0.8, `${id} 惊吓点峰值不足 shockPeak=${shockPeak.toFixed(3)}`);
      assert.ok(aftermathRms >= 0.1, `${id} 余波段能量不足 aftermathRms=${aftermathRms.toFixed(3)}`);
      // 末尾不得再出现突兀的收尾推进（Riser / 滚奏 / 通鼓过门已删）：最后 0.3 秒能量不应明显高于余波段平均
      assert.ok(tailRatio < 1.6, `${id} 末尾存在突兀的收尾推进（tail/aftermath=${tailRatio.toFixed(2)}）`);
      // 末尾 0.3 秒也不应出现骤降（避免突然断掉）
      assert.ok(tailRms > aftermathRms * 0.4, `${id} 末尾能量骤降（tail/aftermath=${tailRatio.toFixed(2)}）`);
    }
    // 常规曲目不应带 arc
    for (const meta of BATTLE_VARIANTS.filter((v) => !SHOCK_IDS.includes(v.id))) {
      const entry = manifest.variants.find((v) => v.id === meta.id);
      assert.equal(entry?.arc, undefined, `${meta.id} 不应带惊吓弧线`);
    }
  });

  it('保留六首风格可区分：调式、速度、频谱质心拉开区分度', () => {
    const keys = new Set(BATTLE_VARIANTS.map((v) => v.keyName));
    const bpms = new Set(BATTLE_VARIANTS.map((v) => v.bpm));
    assert.ok(keys.size >= 5, `调式区分不足，仅 ${keys.size} 种`);
    assert.ok(bpms.size >= 4, `速度区分不足，仅 ${bpms.size} 种 BPM`);
    const centroids = manifest.variants.map((v) => v.stats.spectralCentroid);
    const spread = Math.max(...centroids) - Math.min(...centroids);
    assert.ok(spread >= 300, `保留六首频谱质心过于接近（${centroids.map((c) => c.toFixed(0)).join(' / ')}）`);
    assert.equal(Math.max(...BATTLE_VARIANTS.map((v) => v.bpm)), 126);
    assert.equal(Math.min(...BATTLE_VARIANTS.map((v) => v.bpm)), 96);
    assert.equal(getBattleVariantMeta('heartbeat-contact').bpm, 96);
    // V6 短循环与 V7/V9 前两段循环时长符合 BPM×小节公式
    assert.ok(Math.abs(durationOf(getBattleVariantMeta('endgame-protocol')) - 8) < 1e-6);
    assert.ok(Math.abs(durationOf(getBattleVariantMeta('contact-shock')) - 17.7778) < 0.001);
    assert.ok(Math.abs(durationOf(getBattleVariantMeta('heartbeat-contact')) - 20) < 1e-6);
    // V7/V9 风格互不重复
    const shockGenres = new Set(SHOCK_IDS.map((id) => getBattleVariantMeta(id).genre));
    assert.equal(shockGenres.size, 2, 'V7/V9 风格类型应互不相同');
  });

  it('合成内核可离线复现烘焙 WAV（V6 与 V7 逐采样一致，误差 ≤ 1 LSB）', () => {
    assert.deepEqual(
      Object.keys(BATTLE_VARIANT_RENDERERS).sort(),
      BATTLE_VARIANTS.map((v) => v.id).sort(),
      '渲染器注册表与设定 id 不一致',
    );
    for (const meta of BATTLE_VARIANTS) {
      assert.equal(typeof BATTLE_VARIANT_RENDERERS[meta.id], 'function', `${meta.id} 缺少渲染器`);
    }
    assert.throws(() => renderBattleVariant('not-exist', SR), /未知战斗音乐重设计曲目/);
    assert.throws(() => renderBattleVariant('neon-manhunt', SR), /未知战斗音乐重设计曲目/);

    for (const id of ['endgame-protocol', 'contact-shock']) {
      const rendered = renderBattleVariant(id, SR);
      const wav = parseWav(path.join(audioDir, `${id}.wav`));
      assert.equal(rendered.sampleRate, SR);
      assert.equal(rendered.left.length, wav.frames);
      let maxDiff = 0;
      for (let i = 0; i < wav.frames; i += 1) {
        const l = Math.round(Math.max(-1, Math.min(1, rendered.left[i])) * 32767);
        const r = Math.round(Math.max(-1, Math.min(1, rendered.right[i])) * 32767);
        maxDiff = Math.max(maxDiff, Math.abs(l - wav.samplesL[i]), Math.abs(r - wav.samplesR[i]));
      }
      assert.ok(maxDiff <= 1, `${id} 渲染结果与烘焙 WAV 不一致（最大误差 ${maxDiff} LSB），请重跑 npm run bake:battle-music`);
      const stats = analyzeMapMusic(rendered);
      const entry = manifest.variants.find((v) => v.id === id);
      assert.ok(entry);
      assert.ok(Math.abs(stats.peak - entry.stats.peak) < 0.01);
      assert.ok(Math.abs(stats.rms - entry.stats.rms) < 0.01);
    }
  });
});
