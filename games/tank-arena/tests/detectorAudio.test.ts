/**
 * 探测器音效合成与播放接入测试（Node 环境，无 DOM / Canvas 依赖）：
 * 1. 14 个声效素材齐全，时长 / 标签 / 驱动来源与探测器状态机对应；
 * 2. 全部素材确定性渲染：同采样率重复渲染逐采样一致、双声道等长、
 *    峰值受控且非静音；
 * 3. 不同探测器种类的音色轮廓不同（红外 / 雷达启动与接触素材峰值 / 波形不混同）；
 * 4. 模块边界：合成内核零 DOM / 零随机源，播放封装只依赖探测器类型与合成内核；
 * 5. GameApp 接入：启动 / 停止 / 接触 / 扫描 / 锁定 / 探测视野 / 受击 / 击毁
 *    均调用探测器音频。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  DETECTOR_AUDIO_CLIP_DURATIONS,
  DETECTOR_AUDIO_CLIP_INFO,
  DETECTOR_AUDIO_CLIP_ORDER,
  DETECTOR_AUDIO_SAMPLE_RATE,
  detectorAudioPeak,
  renderDetectorClip,
  type DetectorAudioClipKind,
} from '../src/turret/detectorAudio';

const root = process.cwd();

describe('探测器音效合成', () => {
  it('14 个声效素材齐全，时长 / 标签 / 驱动来源与探测器状态机对应', () => {
    assert.equal(DETECTOR_AUDIO_CLIP_ORDER.length, 14);
    assert.equal(new Set(DETECTOR_AUDIO_CLIP_ORDER).size, 14);
    for (const kind of DETECTOR_AUDIO_CLIP_ORDER) {
      const info = DETECTOR_AUDIO_CLIP_INFO[kind];
      assert.equal(info.kind, kind);
      assert.ok(info.label.length > 2);
      assert.ok(info.drivenBy.length > 2);
      assert.ok(info.note.length > 2);
      assert.equal(info.loop, false);
      const duration = DETECTOR_AUDIO_CLIP_DURATIONS[kind];
      assert.ok(duration > 0.05 && duration < 2, `${kind} 时长应在合理范围内`);
    }
    // 红外 / 雷达 / 视野 / 击毁四类语义都有独立素材
    for (const kind of [
      'detector-ir-start',
      'detector-radar-start',
      'detector-ir-contact',
      'detector-radar-contact',
      'detector-vision-enter',
      'detector-vision-exit',
      'detector-hit',
      'detector-destroyed',
    ] as const) {
      assert.ok(DETECTOR_AUDIO_CLIP_ORDER.includes(kind), `缺少素材 ${kind}`);
    }
  });

  it('全部素材确定性渲染：双声道等长、采样有限、峰值受控且非静音', () => {
    for (const kind of DETECTOR_AUDIO_CLIP_ORDER) {
      const a = renderDetectorClip(kind, DETECTOR_AUDIO_SAMPLE_RATE);
      const b = renderDetectorClip(kind, DETECTOR_AUDIO_SAMPLE_RATE);
      const expectedFrames = Math.max(1, Math.round(DETECTOR_AUDIO_CLIP_DURATIONS[kind] * DETECTOR_AUDIO_SAMPLE_RATE));
      assert.equal(a.left.length, expectedFrames, `${kind} 左声道帧数`);
      assert.equal(a.right.length, expectedFrames, `${kind} 右声道帧数`);
      assert.equal(a.left.length, b.left.length);
      assert.deepEqual(a.left, b.left, `${kind} 左声道应确定性一致`);
      assert.deepEqual(a.right, b.right, `${kind} 右声道应确定性一致`);
      const peak = detectorAudioPeak(a);
      assert.ok(peak > 0.05 && peak <= 1, `${kind} 峰值应在 0.05–1 之间，实际 ${peak}`);
      for (let i = 0; i < a.left.length; i += 97) {
        assert.ok(Number.isFinite(a.left[i]) && Number.isFinite(a.right[i]), `${kind} 第 ${i} 帧应为有限数`);
      }
    }
  });

  it('红外 / 雷达的启动与接触音色轮廓不同，不混同', () => {
    const irStart = renderDetectorClip('detector-ir-start');
    const radarStart = renderDetectorClip('detector-radar-start');
    const irContact = renderDetectorClip('detector-ir-contact');
    const radarContact = renderDetectorClip('detector-radar-contact');
    assert.notDeepEqual(irStart.left, radarStart.left);
    assert.notDeepEqual(irContact.left, radarContact.left);
    assert.notDeepEqual(irStart.left, irContact.left);
    assert.notDeepEqual(radarStart.left, radarContact.left);
    assert.notEqual(irStart.left.length, radarStart.left.length);
    assert.notEqual(irContact.left.length, radarContact.left.length);
  });

  it('合成内核无 DOM / 无 AudioContext / 无随机源；播放封装依赖最小化', () => {
    const synth = fs.readFileSync(path.join(root, 'src', 'turret', 'detectorAudio.ts'), 'utf8');
    assert.equal(/\b(window|document|AudioContext)\b/.test(synth), false);
    assert.equal(/Math\.random/.test(synth), false);
    const player = fs.readFileSync(path.join(root, 'src', 'turret', 'detectorAudioPlayer.ts'), 'utf8');
    const imports = [...player.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(imports)].sort(), ['./detector', './detectorAudio'].sort());
    assert.equal(/Math\.random/.test(player), false);
  });

  it('GameApp 接入：启动 / 停止 / 接触 / 扫描 / 锁定 / 视野 / 受击 / 击毁均已接线', () => {
    const code = fs.readFileSync(path.join(root, 'src', 'game', 'GameApp.ts'), 'utf8');
    for (const symbol of [
      'DetectorAudioPlayer',
      'detectorAudioState',
      'updateDetectorAudio',
      'audio.playStart',
      'audio.playStop',
      'audio.playContact',
      'audio.playScan',
      'audio.playLock',
      'audio.playReady',
      'this.audio.detector.playVisionEnter',
      'this.audio.detector.playVisionExit',
      'this.audio.detector.playHit',
      'this.audio.detector.playDestroyed',
      'audio.detector.unlock',
      'audio.detector.stopAll',
      'audio.detector.setMasterVolume',
    ]) {
      assert.ok(code.includes(symbol), `GameApp 应接入 ${symbol}`);
    }
  });
});