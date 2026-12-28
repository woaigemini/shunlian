/**
 * 终局音效自动化测试（游戏胜利号角 + 基地摧毁爆炸 + 终局演示）
 *
 * 覆盖：
 * 1. 素材索引与统一渲染入口：4 个素材、文件名唯一、时长规则（爆炸 6.0s / 胜利 5.2s / 平局 4.8s / 演示 = 1.25s + 5.2s）；
 * 2. 基地摧毁爆炸：开头冲击峰值、低频厚重、立体声宽度、能量随时间衰减、逐采样可复现；
 * 3. 游戏胜利号角：引子 → 落点 → 终止全奏 → 尾音的能量轮廓，D–A–D–F# / A–B–C# 旋律音高可辨，
 *    1175 / 1760 / 2349Hz 战术确认三连音存在，立体声宽度与可复现性；
 * 4. 平局中性号角：引子 → A–C–E–A 动机 → 开放式长音 → 尾音收束，立体声宽度与可复现性；
 * 5. 终局演示与游戏内分层：演示时长、胜利进入后的能量抬升、既有 base-destroyed 与新爆炸原始叠加不削波；
 * 6. 烘焙产物（public/assets/outcome/audio/）与 outcome-audio-manifest.json 一致性。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  OUTCOME_AUDIO_BRIEF,
  OUTCOME_AUDIO_SAMPLE_RATE,
  OUTCOME_CLIP_INFO,
  OUTCOME_CLIP_ORDER,
  OUTCOME_DEMO_DURATION,
  OUTCOME_DRAW_DELAY_SEC,
  OUTCOME_DRAW_DURATION,
  OUTCOME_EXPLOSION_DURATION,
  OUTCOME_GAME_MIX,
  OUTCOME_TIMELINES,
  OUTCOME_VICTORY_DELAY_SEC,
  OUTCOME_VICTORY_DURATION,
  analyzeOutcomeAudio,
  encodeOutcomeWav16,
  renderBaseExplosionClip,
  renderDrawClip,
  renderOutcomeClip,
  renderOutcomeDemoClip,
  renderVictoryClip,
  type OutcomeClipKind,
  type RenderedOutcomeAudio,
} from '../src/outcomeAudio/outcomeAudio';
import { renderBaseDestroyedClip } from '../src/baseAudio/baseAudio';

import { parseWav, peakRange, rmsRange } from './helpers/common';

const SR = OUTCOME_AUDIO_SAMPLE_RATE;
const rootDir = process.cwd();
const audioDir = path.join(rootDir, 'public', 'assets', 'outcome', 'audio');
const manifestPath = path.join(audioDir, 'outcome-audio-manifest.json');

/** 单频点幅度（Hann 窗 DFT，取左右声道均值） */
function toneAmp(audio: Pick<RenderedOutcomeAudio, 'left' | 'right'>, t0: number, dur: number, freq: number): number {
  const i0 = Math.round(t0 * SR);
  const n = Math.round(dur * SR);
  let re = 0;
  let im = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    const v = (audio.left[i0 + i] + audio.right[i0 + i]) * 0.5 * w;
    re += v * Math.cos((2 * Math.PI * freq * i) / SR);
    im -= v * Math.sin((2 * Math.PI * freq * i) / SR);
  }
  return (2 * Math.hypot(re, im)) / n;
}

describe('1. 终局音效素材索引与统一渲染入口', () => {
  it('4 个素材索引齐全、文件名唯一，时长规则自洽', () => {
    assert.deepEqual([...OUTCOME_CLIP_ORDER], ['base-explosion', 'victory', 'draw', 'demo']);
    const files = new Set<string>();
    for (const kind of OUTCOME_CLIP_ORDER) {
      const info = OUTCOME_CLIP_INFO[kind];
      assert.equal(info.kind, kind);
      assert(info.label.length > 0 && info.drivenBy.length > 0 && info.note.length > 0);
      assert(info.file.endsWith('.wav'));
      assert(!files.has(info.file), `文件名重复：${info.file}`);
      files.add(info.file);
      assert.equal(info.loop, false, '终局音效均为一次性事件');
    }
    assert.equal(OUTCOME_EXPLOSION_DURATION, 6.0);
    assert.equal(OUTCOME_VICTORY_DURATION, 5.2);
    assert.equal(OUTCOME_DRAW_DURATION, 4.8);
    assert.equal(OUTCOME_VICTORY_DELAY_SEC, 1.25);
    assert.equal(OUTCOME_DRAW_DELAY_SEC, 0.8);
    assert.equal(OUTCOME_DEMO_DURATION, OUTCOME_VICTORY_DELAY_SEC + OUTCOME_VICTORY_DURATION);
    assert.equal(OUTCOME_AUDIO_BRIEF.victory.duration, OUTCOME_VICTORY_DURATION);
    assert.equal(OUTCOME_AUDIO_BRIEF.draw.duration, OUTCOME_DRAW_DURATION);
    assert.equal(OUTCOME_AUDIO_BRIEF.draw.delaySec, OUTCOME_DRAW_DELAY_SEC);
    assert.equal(OUTCOME_AUDIO_BRIEF.baseExplosion.duration, OUTCOME_EXPLOSION_DURATION);
    assert.equal(OUTCOME_AUDIO_BRIEF.demo.victoryDelaySec, OUTCOME_VICTORY_DELAY_SEC);
    assert.deepEqual(OUTCOME_AUDIO_BRIEF.victory.confirmTonesHz, [1174.66, 1760, 2349.32]);
    assert.deepEqual(OUTCOME_AUDIO_BRIEF.baseExplosion.primarySubSweepHz, [72, 20]);
    assert.equal(OUTCOME_AUDIO_BRIEF.baseExplosion.chainSecondaryTimes.length, 5);
    assert.deepEqual(OUTCOME_AUDIO_BRIEF.gameMix, OUTCOME_GAME_MIX);
    assert.equal(OUTCOME_GAME_MIX.masterVolume, 0.85);
    assert.equal(OUTCOME_GAME_MIX.baseDestroyedGain, 0.85);
    assert.equal(OUTCOME_GAME_MIX.explosionGain, 0.8);
    assert.equal(OUTCOME_GAME_MIX.victoryGain, 0.9);
    assert.equal(OUTCOME_GAME_MIX.drawGain, 0.85);
  });

  it('统一入口可渲染全部类型，未知类型抛错', () => {
    const explosion = renderOutcomeClip('base-explosion', { sampleRate: SR });
    assert.equal(explosion.left.length, Math.round(OUTCOME_EXPLOSION_DURATION * SR));
    assert.equal(explosion.right.length, explosion.left.length);
    const victory = renderOutcomeClip('victory', { sampleRate: SR });
    assert.equal(victory.left.length, Math.round(OUTCOME_VICTORY_DURATION * SR));
    const draw = renderOutcomeClip('draw', { sampleRate: SR });
    assert.equal(draw.left.length, Math.round(OUTCOME_DRAW_DURATION * SR));
    const demo = renderOutcomeClip('demo', { sampleRate: SR });
    assert.equal(demo.left.length, Math.round(OUTCOME_DEMO_DURATION * SR));
    assert.throws(() => renderOutcomeClip('unknown' as OutcomeClipKind), /未知的终局音效类型/);
  });

  it('时间线节点递增且落在素材时长内', () => {
    for (const kind of OUTCOME_CLIP_ORDER) {
      const events = OUTCOME_TIMELINES[kind];
      const duration =
        kind === 'base-explosion'
          ? OUTCOME_EXPLOSION_DURATION
          : kind === 'victory'
            ? OUTCOME_VICTORY_DURATION
            : kind === 'draw'
              ? OUTCOME_DRAW_DURATION
              : OUTCOME_DEMO_DURATION;
      assert(events.length >= 3, `${kind} 时间线节点不足`);
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        assert(ev.label.length > 0 && ev.detail.length > 0);
        assert(ev.t >= 0 && ev.t <= duration, `${kind} 节点 ${ev.label} 超出时长`);
        if (i > 0) assert(ev.t > events[i - 1].t, `${kind} 时间线节点必须严格递增`);
      }
    }
    assert(OUTCOME_TIMELINES['base-explosion'].some((e) => e.t === 0));
    assert(OUTCOME_TIMELINES.victory.some((e) => e.t === 0.5));
    assert(OUTCOME_TIMELINES.victory.some((e) => e.t === 3.0));
    assert(OUTCOME_TIMELINES.draw.some((e) => e.t === 0.6));
    assert(OUTCOME_TIMELINES.demo.some((e) => e.t === OUTCOME_VICTORY_DELAY_SEC));
  });
});

describe('2. 基地摧毁爆炸', () => {
  const clip = renderBaseExplosionClip({ sampleRate: SR });

  it('时长 6.0s，峰值归一化、低频厚重、具备立体声宽度', () => {
    assert.equal(clip.duration, OUTCOME_EXPLOSION_DURATION);
    assert.equal(clip.left.length, Math.round(6.0 * SR));
    const stats = analyzeOutcomeAudio(clip);
    assert(Math.abs(stats.peak - 0.92) < 1e-3, `峰值应归一化到 0.92，实际 ${stats.peak}`);
    assert(stats.rms > 0.04 && stats.rms < 0.3, `响度应在合理范围 rms=${stats.rms}`);
    assert(stats.lowRatio > 0.55, `爆炸应低频主导 lowRatio=${stats.lowRatio}`);
    assert(stats.stereoCorrelation < 0.96, `爆炸应具备立体声宽度 corr=${stats.stereoCorrelation}`);
    assert(stats.stereoCorrelation > 0.4, '左右声道不应完全无关');
    assert(stats.spectralCentroidHz > 200 && stats.spectralCentroidHz < 6000, `频谱质心异常 ${stats.spectralCentroidHz}`);
    assert(stats.seamJumpRatio < 2, '首尾静音收束应平滑');
  });

  it('开头冲击强、能量随时间衰减、尾音安静收束', () => {
    const blastPeak = peakRange(clip.left, 0, 0.15);
    assert(blastPeak > 0.5, `开头冲击峰值过弱 blastPeak=${blastPeak}`);
    const early = rmsRange(clip.left, 0, 1.2);
    const mid = rmsRange(clip.left, 2.4, 3.4);
    const tail = rmsRange(clip.left, 5.2, 5.95);
    assert(early > mid && mid > tail, `能量应随时间衰减 early=${early} mid=${mid} tail=${tail}`);
    assert(early > 0.1, `主爆轰段能量过低 early=${early}`);
    assert(tail < 0.02, `尾音未安静收束 tail=${tail}`);
    // 二次冲击（2.3s 余震）应在中段形成可辨的能量抬升
    const aftershock = rmsRange(clip.left, 2.2, 2.6);
    const before = rmsRange(clip.left, 1.75, 2.05);
    assert(aftershock > before, `2.3s 余震应形成能量抬升 before=${before} aftershock=${aftershock}`);
    // 开头与结尾都从静音淡入淡出
    assert(Math.abs(clip.left[0]) < 1e-3 && Math.abs(clip.left[clip.left.length - 1]) < 1e-3);
  });

  it('逐采样可复现（固定种子 PRNG）', () => {
    const again = renderBaseExplosionClip({ sampleRate: SR });
    for (let i = 0; i < clip.left.length; i += 97) {
      assert.equal(again.left[i], clip.left[i]);
      assert.equal(again.right[i], clip.right[i]);
    }
  });
});

describe('3. 游戏胜利号角', () => {
  const clip = renderVictoryClip({ sampleRate: SR });

  it('时长 5.2s，峰值归一化、立体声宽度与可复现性', () => {
    assert.equal(clip.duration, OUTCOME_VICTORY_DURATION);
    assert.equal(clip.left.length, Math.round(5.2 * SR));
    const stats = analyzeOutcomeAudio(clip);
    assert(Math.abs(stats.peak - 0.9) < 1e-3, `峰值应归一化到 0.9，实际 ${stats.peak}`);
    assert(stats.rms > 0.06 && stats.rms < 0.32, `响度应在合理范围 rms=${stats.rms}`);
    assert(stats.stereoCorrelation < 0.97, `号角应具备立体声宽度 corr=${stats.stereoCorrelation}`);
    assert(stats.lowRatio > 0.25 && stats.lowRatio < 0.75, `低频占比应适中 lowRatio=${stats.lowRatio}`);
    const again = renderVictoryClip({ sampleRate: SR });
    for (let i = 0; i < clip.left.length; i += 97) {
      assert.equal(again.left[i], clip.left[i]);
      assert.equal(again.right[i], clip.right[i]);
    }
  });

  it('引子 → 落点 → 终止全奏 → 尾音收束的能量轮廓', () => {
    const intro = rmsRange(clip.left, 0, 0.5);
    const downbeat = rmsRange(clip.left, 0.5, 1.2);
    const phrase2 = rmsRange(clip.left, 2.0, 3.0);
    const final = rmsRange(clip.left, 3.0, 4.2);
    const tail = rmsRange(clip.left, 4.85, 5.15);
    assert(downbeat > intro * 1.5, `0.5s 主和弦落点应明显强于引子 intro=${intro} downbeat=${downbeat}`);
    assert(final > intro, `终止全奏应强于引子 intro=${intro} final=${final}`);
    assert(phrase2 > 0.05, `第二乐句能量过低 phrase2=${phrase2}`);
    assert(tail < final * 0.4, `尾音应收束 final=${final} tail=${tail}`);
    assert(tail < 0.03, `尾音应安静 tail=${tail}`);
    assert(Math.abs(clip.left[0]) < 1e-3 && Math.abs(clip.left[clip.left.length - 1]) < 1e-3);
  });

  it('D–A–D–F# 与 A–B–C# 旋律音高可辨，且不被和弦谐波淹没', () => {
    // 第一乐句：A4 (440) 与 D5 (587.33) 应强于同窗和弦分音
    const a4 = toneAmp(clip, 0.8, 0.15, 440);
    const d4Chord = toneAmp(clip, 0.8, 0.15, 293.66);
    const a3Chord = toneAmp(clip, 0.8, 0.15, 220);
    assert(a4 > 0.05, `A4 旋律过弱 amp=${a4}`);
    assert(a4 > d4Chord && a4 > a3Chord, `A4 应强于和弦分音 a4=${a4} d4=${d4Chord} a3=${a3Chord}`);
    const d5 = toneAmp(clip, 1.05, 0.15, 587.33);
    const a3 = toneAmp(clip, 1.05, 0.15, 220);
    assert(d5 > 0.05, `D5 旋律过弱 amp=${d5}`);
    assert(d5 > a3, `D5 应强于和弦分音 d5=${d5} a3=${a3}`);
    const fs5 = toneAmp(clip, 1.35, 0.3, 739.99);
    assert(fs5 > 0.03, `F#5 长音过弱 amp=${fs5}`);
    // 第二乐句：A4 → B4 → C#5 上行推进
    const p2a = toneAmp(clip, 2.05, 0.2, 440);
    const p2b = toneAmp(clip, 2.55, 0.14, 493.88);
    const p2c = toneAmp(clip, 2.8, 0.14, 554.37);
    assert(p2a > 0.02, `第二乐句 A4 过弱 amp=${p2a}`);
    assert(p2b > 0.02, `第二乐句 B4 过弱 amp=${p2b}`);
    assert(p2c > 0.04, `第二乐句 C#5 过弱 amp=${p2c}`);
    // 终止全奏：D5 长音
    const finalD5 = toneAmp(clip, 3.1, 0.3, 587.33);
    assert(finalD5 > 0.02, `终止全奏 D5 过弱 amp=${finalD5}`);
  });

  it('3.06–3.42s 存在 1175 / 1760 / 2349Hz 战术确认三连音', () => {
    const d6 = toneAmp(clip, 3.06, 0.09, 1174.66);
    const a6 = toneAmp(clip, 3.18, 0.09, 1760);
    const d7 = toneAmp(clip, 3.3, 0.12, 2349.32);
    assert(d6 > 0.015, `1175Hz 确认音过弱 amp=${d6}`);
    assert(a6 > 0.015, `1760Hz 确认音过弱 amp=${a6}`);
    assert(d7 > 0.015, `2349Hz 确认音过弱 amp=${d7}`);
    // 确认音之前（1.35–1.9s 长音段）不应有同等高频确认音
    const before = toneAmp(clip, 1.35, 0.12, 2349.32);
    assert(d7 > before * 1.5, `确认三连音应明显高于长音段 d7=${d7} before=${before}`);
  });
});

describe('4. 平局 · 中性终局号角', () => {
  const clip = renderDrawClip({ sampleRate: SR });

  it('时长 4.8s，峰值归一化、立体声宽度与可复现性', () => {
    assert.equal(clip.duration, OUTCOME_DRAW_DURATION);
    assert.equal(clip.left.length, Math.round(4.8 * SR));
    const stats = analyzeOutcomeAudio(clip);
    assert(Math.abs(stats.peak - 0.9) < 1e-3, `峰值应归一化到 0.9，实际 ${stats.peak}`);
    assert(stats.rms > 0.06 && stats.rms < 0.32, `响度应在合理范围 rms=${stats.rms}`);
    assert(stats.stereoCorrelation < 0.97, `平局号角应具备立体声宽度 corr=${stats.stereoCorrelation}`);
    assert(stats.lowRatio > 0.25 && stats.lowRatio < 0.75, `低频占比应适中 lowRatio=${stats.lowRatio}`);
    const again = renderDrawClip({ sampleRate: SR });
    for (let i = 0; i < clip.left.length; i += 97) {
      assert.equal(again.left[i], clip.left[i]);
      assert.equal(again.right[i], clip.right[i]);
    }
  });

  it('引子 → A–C–E–A 动机 → 开放式长音 → 尾音收束的能量轮廓', () => {
    const intro = rmsRange(clip.left, 0, 0.6);
    const motive = rmsRange(clip.left, 0.6, 1.8);
    const open = rmsRange(clip.left, 3.0, 3.9);
    const tail = rmsRange(clip.left, 4.3, 4.75);
    assert(motive > intro * 1.1, `0.6s 动机应强于引子 intro=${intro} motive=${motive}`);
    assert(open > intro, `开放长音应强于引子 intro=${intro} open=${open}`);
    assert(tail < open * 0.5, `尾音应收束 open=${open} tail=${tail}`);
    assert(Math.abs(clip.left[0]) < 1e-3 && Math.abs(clip.left[clip.left.length - 1]) < 1e-3);
  });
});

describe('5. 终局演示与游戏内分层', () => {
  it('演示时长 = 延迟 + 胜利号角，1.25s 进入后能量抬升', () => {
    const demo = renderOutcomeDemoClip({ sampleRate: SR });
    assert.equal(demo.duration, OUTCOME_DEMO_DURATION);
    assert.equal(demo.left.length, Math.round(6.45 * SR));
    const stats = analyzeOutcomeAudio(demo);
    assert(Math.abs(stats.peak - 0.92) < 1e-3, `演示峰值应归一化到 0.92，实际 ${stats.peak}`);
    assert(stats.rms > 0.06 && stats.rms < 0.32);
    const preVictory = rmsRange(demo.left, 0.85, OUTCOME_VICTORY_DELAY_SEC);
    const victoryIn = rmsRange(demo.left, OUTCOME_VICTORY_DELAY_SEC + 0.5, OUTCOME_VICTORY_DELAY_SEC + 1.2);
    assert(victoryIn > preVictory, `胜利号角进入后能量应抬升 pre=${preVictory} in=${victoryIn}`);
    assert(victoryIn > 0.12, `胜利落点能量过低 in=${victoryIn}`);
    // 开头是基地爆炸（强能量）
    assert(rmsRange(demo.left, 0, 0.5) > 0.15, '演示开头应为基地爆炸');
  });

  it('既有 base-destroyed 与新爆炸按游戏混音参数原始叠加不削波（峰值 < 1.0）', () => {
    const base = renderBaseDestroyedClip({ sampleRate: SR });
    const exp = renderBaseExplosionClip({ sampleRate: SR });
    const gainBase = OUTCOME_GAME_MIX.masterVolume * OUTCOME_GAME_MIX.baseDestroyedGain;
    const gainExp = OUTCOME_GAME_MIX.masterVolume * OUTCOME_GAME_MIX.explosionGain;
    const n = Math.max(base.left.length, exp.left.length);
    let layerPeak = 0;
    for (let i = 0; i < n; i++) {
      const l = (base.left[i] ?? 0) * gainBase + (exp.left[i] ?? 0) * gainExp;
      const r = (base.right[i] ?? 0) * gainBase + (exp.right[i] ?? 0) * gainExp;
      layerPeak = Math.max(layerPeak, Math.abs(l), Math.abs(r));
    }
    assert(layerPeak < 1.0, `游戏内分层原始叠加峰值过高 layerPeak=${layerPeak}`);
    assert(layerPeak > 0.6, `分层叠加应有足够响度 layerPeak=${layerPeak}`);
  });
});

describe('6. 烘焙产物与 manifest 一致性', () => {
  it('manifest 存在且元信息、顺序、摘要与源码同步', () => {
    assert(fs.existsSync(manifestPath), '缺少 outcome-audio-manifest.json，请先运行 npm run bake:outcome-audio');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      meta: Record<string, unknown>;
      brief: unknown;
      order: string[];
      clips: Record<string, { kind: string; label: string; file: string; drivenBy: string; duration: number; stats: Record<string, number> }>;
      diagnostics: { failures: string[] };
    };
    assert.equal(manifest.meta.sampleRate, SR);
    assert.equal(manifest.meta.channels, 2);
    assert.equal(manifest.meta.bitDepth, 16);
    assert.equal(manifest.meta.previewPage, '/outcome-audio.html');
    assert.deepEqual(manifest.order, [...OUTCOME_CLIP_ORDER]);
    assert.deepEqual(manifest.brief, JSON.parse(JSON.stringify(OUTCOME_AUDIO_BRIEF)));
    assert.deepEqual(manifest.diagnostics.failures, []);
    for (const kind of OUTCOME_CLIP_ORDER) {
      const entry = manifest.clips[kind];
      const info = OUTCOME_CLIP_INFO[kind];
      assert(entry, `manifest 缺少 ${kind}`);
      assert.equal(entry.kind, kind);
      assert.equal(entry.label, info.label);
      assert.equal(entry.file, info.file);
      assert.equal(entry.drivenBy, info.drivenBy);
      const rendered = renderOutcomeClip(kind, { sampleRate: SR });
      const stats = analyzeOutcomeAudio(rendered);
      assert(Math.abs(entry.duration - rendered.duration) < 1e-5, `${kind} manifest 时长与渲染不一致`);
      assert(Math.abs(entry.stats.peak - stats.peak) < 1e-3, `${kind} peak 与渲染不一致`);
      assert(Math.abs(entry.stats.rms - stats.rms) < 1e-3, `${kind} rms 与渲染不一致`);
      assert(Math.abs(entry.stats.lowRatio - stats.lowRatio) < 1e-3, `${kind} lowRatio 与渲染不一致`);
    }
  });

  it('4 个 WAV 存在且为 44.1kHz / 16-bit 立体声，时长与统计与 manifest 一致', () => {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      clips: Record<string, { file: string; duration: number; stats: Record<string, number> }>;
    };
    for (const kind of OUTCOME_CLIP_ORDER) {
      const file = path.join(audioDir, OUTCOME_CLIP_INFO[kind].file);
      assert(fs.existsSync(file), `缺少烘焙素材 ${file}`);
      const wav = parseWav(file);
      assert.equal(wav.channels, 2);
      assert.equal(wav.sampleRate, SR);
      assert.equal(wav.bitDepth, 16);
      const entry = manifest.clips[kind];
      assert(Math.abs(wav.frames / SR - entry.duration) < 1e-4, `${kind} WAV 时长与 manifest 不一致`);
      assert(Math.abs(wav.peak - entry.stats.peak) < 2e-3, `${kind} WAV peak 与 manifest 不一致`);
      assert(Math.abs(wav.rms - entry.stats.rms) < 2e-3, `${kind} WAV rms 与 manifest 不一致`);
      assert(wav.frames > SR, `${kind} 素材时长异常`);
    }
  });

  it('WAV 编码器输出标准 16-bit PCM 立体声头', () => {
    const tiny: RenderedOutcomeAudio = {
      left: new Float32Array([0, 0.5, -0.5, 0]),
      right: new Float32Array([0, -0.5, 0.5, 0]),
      sampleRate: SR,
      duration: 4 / SR,
    };
    const bytes = encodeOutcomeWav16(tiny);
    assert.equal(bytes.length, 44 + 16);
    const view = new DataView(bytes.buffer);
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
    assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
    assert.equal(view.getUint16(22, true), 2);
    assert.equal(view.getUint32(24, true), SR);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(view.getUint32(40, true), 16);
    assert.equal(view.getInt16(44 + 4, true), Math.round(0.5 * 32767));
    assert.equal(view.getInt16(46 + 4, true), Math.round(-0.5 * 32767));
  });
});
