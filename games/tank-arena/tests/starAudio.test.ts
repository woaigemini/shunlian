/**
 * 星阶音效合成测试（Node 环境，无 DOM / Web Audio 依赖）：
 * - 素材索引、时长与拾取音高规则；
 * - 七个音效的峰值 / 响度 / 立体声与频段轮廓；
 * - 1→2→3 星拾取音逐级扩展，星刷新更轻、超载更低频、掉落为下行；
 * - WAV 16-bit 编码与模块边界。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  STAR_AUDIO_BRIEF,
  STAR_AUDIO_CLIP_INFO,
  STAR_AUDIO_CLIP_ORDER,
  STAR_AUDIO_NOTES_HZ,
  STAR_AUDIO_SAMPLE_RATE,
  STAR_DROP_DURATION,
  STAR_OVERDRIVE_DURATION,
  STAR_OVERFLOW_DURATION,
  STAR_PICKUP_DURATIONS,
  STAR_SPAWN_DURATION,
  analyzeStarAudio,
  encodeStarWav16,
  renderStarClip,
  renderStarDropClip,
  renderStarOverdriveClip,
  renderStarPickupClip,
  renderStarSpawnClip,
  starPickupDuration,
  starPickupNotes,
} from '../src/starAudio/starAudio';

const SR = STAR_AUDIO_SAMPLE_RATE;

function assertFinite(clip: { left: Float32Array; right: Float32Array }, label: string): void {
  for (let i = 0; i < clip.left.length; i += 1) {
    assert(Number.isFinite(clip.left[i]) && Number.isFinite(clip.right[i]), `${label} 第 ${i} 采样含非有限值`);
  }
}

describe('1. 星音效素材与音高规则', () => {
  it('7 个素材齐全、文件名唯一、时长与常量一致', () => {
    assert.equal(STAR_AUDIO_CLIP_ORDER.length, 7);
    const files = new Set<string>();
    for (const kind of STAR_AUDIO_CLIP_ORDER) {
      const info = STAR_AUDIO_CLIP_INFO[kind];
      assert.equal(info.kind, kind);
      assert.ok(info.file.endsWith('.wav'));
      assert.ok(!files.has(info.file), `重复文件名 ${info.file}`);
      files.add(info.file);
      assert.equal(info.loop, false);
    }
    assert.equal(STAR_SPAWN_DURATION, 1.6);
    assert.equal(STAR_OVERFLOW_DURATION, 0.95);
    assert.equal(STAR_OVERDRIVE_DURATION, 1.35);
    assert.equal(STAR_DROP_DURATION, 0.95);
    assert.equal(starPickupDuration(1), STAR_PICKUP_DURATIONS[1]);
    assert.equal(starPickupDuration(2), STAR_PICKUP_DURATIONS[2]);
    assert.equal(starPickupDuration(3), STAR_PICKUP_DURATIONS[3]);
    assert.equal(starPickupDuration(-2), STAR_PICKUP_DURATIONS[1]);
    assert.equal(starPickupDuration(99), STAR_PICKUP_DURATIONS[3]);
    assert.equal(STAR_AUDIO_BRIEF.pickupDurations[3], STAR_PICKUP_DURATIONS[3]);
  });

  it('拾取音高逐级扩展：1 星 3 音 / 2 星 4 音 / 3 星 6 音，高音沿用基地火控音高族', () => {
    assert.deepEqual([...starPickupNotes(1)], [STAR_AUDIO_NOTES_HZ.D5, STAR_AUDIO_NOTES_HZ.A5, STAR_AUDIO_NOTES_HZ.D6]);
    assert.equal(starPickupNotes(2).length, 4);
    assert.equal(starPickupNotes(3).length, 6);
    assert.deepEqual([...starPickupNotes(3)].slice(-3), [
      STAR_AUDIO_NOTES_HZ.Fs6,
      STAR_AUDIO_NOTES_HZ.A6,
      STAR_AUDIO_NOTES_HZ.D7,
    ]);
    // 与既有基地火控确认音高族 1175 / 1760 / 2349 对齐（±1Hz）
    assert(Math.abs(STAR_AUDIO_NOTES_HZ.D6 - 1175) < 1);
    assert(Math.abs(STAR_AUDIO_NOTES_HZ.A6 - 1760) < 1);
    assert(Math.abs(STAR_AUDIO_NOTES_HZ.D7 - 2349) < 1);
  });
});

describe('2. 星音效合成轮廓', () => {
  it('七个素材均无 NaN / Infinity，时长与采样长度严格一致，峰值落在干净区间', () => {
    const expectedDurations: Record<string, number> = {
      'star-spawn': STAR_SPAWN_DURATION,
      'star-pickup-1': STAR_PICKUP_DURATIONS[1],
      'star-pickup-2': STAR_PICKUP_DURATIONS[2],
      'star-pickup-3': STAR_PICKUP_DURATIONS[3],
      'star-overflow': STAR_OVERFLOW_DURATION,
      'star-overdrive': STAR_OVERDRIVE_DURATION,
      'star-drop': STAR_DROP_DURATION,
    };
    for (const kind of STAR_AUDIO_CLIP_ORDER) {
      const clip = renderStarClip(kind, { sampleRate: SR });
      assertFinite(clip, kind);
      assert.equal(clip.left.length, Math.round(expectedDurations[kind] * SR), `${kind} 采样长度不符`);
      const stats = analyzeStarAudio(clip);
      assert.ok(stats.peak > 0.55 && stats.peak < 0.95, `${kind} 峰值异常 ${stats.peak}`);
      assert.ok(stats.rms > 0.005 && stats.rms < 0.5, `${kind} 响度异常 ${stats.rms}`);
      assert.ok(stats.stereoCorrelation < 0.999, `${kind} 立体声过窄 ${stats.stereoCorrelation}`);
    }
  });

  it('拾取 1 → 2 → 3 星：峰值 / 时长 / 高频逐级增强，3 星最完整', () => {
    const one = renderStarPickupClip(1, SR);
    const two = renderStarPickupClip(2, SR);
    const three = renderStarPickupClip(3, SR);
    const s1 = analyzeStarAudio(one);
    const s2 = analyzeStarAudio(two);
    const s3 = analyzeStarAudio(three);
    assert(three.duration > two.duration && two.duration > one.duration, '拾取音时长应逐级增加');
    assert(s3.peak > s2.peak && s2.peak > s1.peak, '拾取音峰值应逐级增强');
    assert(s3.highRatio > s1.highRatio, '3 星高频星尘应多于 1 星');
  });

  it('星刷新比拾取更轻；超载低频更强；掉落使用下行音并保持干净', () => {
    const spawn = renderStarSpawnClip(SR);
    const pickup = renderStarPickupClip(1, SR);
    const overdrive = renderStarOverdriveClip(SR);
    const drop = renderStarDropClip(3, SR);
    const spawnStats = analyzeStarAudio(spawn);
    const pickupStats = analyzeStarAudio(pickup);
    const overdriveStats = analyzeStarAudio(overdrive);
    const dropStats = analyzeStarAudio(drop);

    assert(spawnStats.rms < pickupStats.rms, '星刷新应比拾取更轻');
    assert(overdriveStats.lowRatio > pickupStats.lowRatio, '超载低频占比应高于拾取');
    assert(dropStats.peak > 0.6, '掉落应有明确存在感');
    assert(dropStats.rms > 0.005, '掉落不应无声');
    // 高频 / 低频两端都有内容，避免糊成纯噪声
    assert(overdriveStats.highRatio > 0.001 && overdriveStats.lowRatio > 0.001);
  });
});

describe('3. WAV 编码与模块边界', () => {
  it('16-bit 立体声 WAV 头与数据长度正确', () => {
    const clip = renderStarPickupClip(2, SR);
    const bytes = encodeStarWav16(clip);
    assert.equal(bytes.length, 44 + clip.left.length * 4);
    assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
    assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
    const view = new DataView(bytes.buffer);
    assert.equal(view.getUint16(22, true), 2, '应为双声道');
    assert.equal(view.getUint32(24, true), SR);
    assert.equal(view.getUint16(34, true), 16, '应为 16-bit');
  });

  it('合成内核不依赖 DOM / Web Audio；播放器只引用本目录合成内核', () => {
    const root = process.cwd();
    const synthSrc = fs.readFileSync(path.join(root, 'src/starAudio/starAudio.ts'), 'utf8');
    const playerSrc = fs.readFileSync(path.join(root, 'src/starAudio/starAudioPlayer.ts'), 'utf8');
    assert.ok(!/AudioContext|window\.|document\./.test(synthSrc), '合成内核不应使用 DOM / Web Audio');
    const imports = [...playerSrc.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(imports, ['./starAudio'], '播放器应只引用本目录合成内核');
  });

  it('烘焙素材与 manifest 一致：7 个 WAV 全部存在且时长与合成结果一致', () => {
    const root = process.cwd();
    const dir = path.join(root, 'public', 'assets', 'star', 'audio');
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'star-audio-manifest.json'), 'utf8'));
    assert.deepEqual(manifest.order, [...STAR_AUDIO_CLIP_ORDER]);
    for (const kind of STAR_AUDIO_CLIP_ORDER) {
      const entry = manifest.clips[kind];
      assert.ok(entry, `manifest 缺少 ${kind}`);
      const file = path.join(dir, entry.file);
      assert.ok(fs.existsSync(file), `缺少烘焙文件 ${entry.file}`);
      const bytes = fs.readFileSync(file);
      assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), 'RIFF');
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const dataBytes = view.getUint32(40, true);
      assert.equal(bytes.length, 44 + dataBytes);
      const expected = renderStarClip(kind, { sampleRate: STAR_AUDIO_SAMPLE_RATE });
      assert.equal(dataBytes / 4, expected.left.length, `${kind} 烘焙长度与合成不一致`);
    }
  });
});