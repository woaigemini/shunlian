/**
 * 主菜单界面配乐与音效自动化测试
 *
 * 验证目标：
 * 1. 五个界面（主菜单 / 匹配对战 / 人机对战 / 坦克库 / 设置）各有一首独立配乐，设定完整、调式为小调或弗里几亚；
 * 2. 硬约束（防止出现明亮欢快气氛）：频谱质心 < 1500 Hz、低频（<250Hz）占比 ≥ 0.6、高频（>2.5kHz）占比 < 0.08；
 * 3. 烘焙产物 public/assets/menu/audio/*.wav 与 menu-audio-manifest.json 存在且与设定同步：
 *    配乐为 44.1kHz 16-bit 立体声无缝循环（帧数 = BPM × 小节公式、接缝连续、峰值与响度合规）；
 * 4. 21 个界面音效（含登录界面 5 个）文件齐全：首尾归零无爆音、峰值归一化到目标值、时长合理；
 * 5. 合成内核可离线复现烘焙结果（重新渲染与 manifest 统计一致）；内核零 DOM、零外部依赖。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  MENU_MUSIC_IDS,
  MENU_MUSIC_SAMPLE_RATE,
  MENU_MUSIC_TRACKS,
  getMenuMusicDuration,
  getMenuMusicMeta,
  renderMenuMusic,
} from '../src/menuUi/menuMusic';
import {
  MENU_SFX_IDS,
  MENU_SFX_META,
  MENU_SFX_SAMPLE_RATE,
  renderMenuSfx,
} from '../src/menuUi/menuSfx';
import { analyzeMapMusic } from '../src/maps/mapMusic';
import { parseWav } from './helpers/common';

const rootDir = process.cwd();
const audioDir = path.join(rootDir, 'public', 'assets', 'menu', 'audio');
const manifestPath = path.join(audioDir, 'menu-audio-manifest.json');
const SR = 44100;

interface ManifestTrack {
  id: string;
  screen: string;
  name: string;
  englishName: string;
  keyName: string;
  mode: string;
  bpm: number;
  bars: number;
  file: string;
  duration: number;
  frames: number;
  sampleRate: number;
  loop: boolean;
  stats: {
    peak: number;
    rms: number;
    stereoCorrelation: number;
    seamJumpRatio: number;
    lowBandRatio: number;
    highBandRatio: number;
    spectralCentroid: number;
    energyVariation: number;
    seamPercentile: number;
  };
}

interface ManifestSfx {
  id: string;
  name: string;
  usage: string;
  duration: number;
  targetPeak: number;
  file: string;
  frames: number;
  sampleRate: number;
  channels: number;
  peak: number;
  rms: number;
}

function readManifest(): { order: string[]; tracks: ManifestTrack[]; sfx: ManifestSfx[] } {
  assert(fs.existsSync(manifestPath), '缺少 menu-audio-manifest.json，请先运行 npm run bake:menu-audio');
  return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
}

describe('主菜单界面配乐与音效 · 设定', () => {
  it('五个界面各一首配乐：主菜单 / 匹配对战 / 人机对战 / 坦克库 / 设置', () => {
    assert.deepEqual([...MENU_MUSIC_IDS], ['home', 'match', 'bot', 'garage', 'settings']);
    assert.deepEqual(MENU_MUSIC_TRACKS.map((t) => t.id), [...MENU_MUSIC_IDS]);
    assert.deepEqual(
      MENU_MUSIC_TRACKS.map((t) => t.screen),
      ['主菜单', '匹配对战', '人机对战', '坦克库', '设置'],
    );
    for (const meta of MENU_MUSIC_TRACKS) {
      const found = getMenuMusicMeta(meta.id as (typeof MENU_MUSIC_IDS)[number]);
      assert.equal(found.id, meta.id);
      assert.ok(meta.name.length > 0 && meta.englishName.length > 0, `${meta.id} 缺少名称`);
      assert.ok(meta.instrumentation.length > 20, `${meta.id} 配器说明过短`);
      assert.ok(meta.description.length > 30, `${meta.id} 描述过短`);
      assert.ok(meta.mixNote.length > 8, `${meta.id} 混音说明过短`);
      assert.ok(meta.bpm >= 60 && meta.bpm <= 130, `${meta.id} BPM 超出菜单配乐合理范围`);
      assert.equal(meta.bars, 8, `${meta.id} 应为 8 小节循环`);
      // 硬约束：小调或弗里几亚调式，避免明亮欢快的大调编配
      assert.ok(meta.mode === 'minor' || meta.mode === 'phrygian', `${meta.id} 调式必须为小调 / 弗里几亚`);
      assert.match(meta.keyName, /小调|弗里几亚/, `${meta.id} 调式说明未注明小调 / 弗里几亚`);
      const dur = getMenuMusicDuration(meta.id as (typeof MENU_MUSIC_IDS)[number]);
      assert.ok(Math.abs(dur - (meta.bars * 4 * 60) / meta.bpm) < 0.001, `${meta.id} 循环时长应为 小节 × 4 拍 × 60 / BPM`);
    }
  });

  it('五首配乐调式、速度与频谱质心各有区分', () => {
    const keys = new Set(MENU_MUSIC_TRACKS.map((t) => t.keyName));
    const bpms = new Set(MENU_MUSIC_TRACKS.map((t) => t.bpm));
    assert.equal(keys.size, 5, '五首配乐应使用五种不同调式');
    assert.ok(bpms.size >= 4, `速度区分不足：${[...bpms].join(' / ')}`);
    const manifest = readManifest();
    const centroids = manifest.tracks.map((t) => t.stats.spectralCentroid);
    const spread = Math.max(...centroids) - Math.min(...centroids);
    assert.ok(spread >= 120, `频谱质心区分不足：${centroids.map((c) => c.toFixed(0)).join(' / ')}`);
  });

  it('21 个界面音效设定齐全（点击 / 开关 / 匹配 / 部署 / 改键 / 重置 / 登录等）', () => {
    assert.equal(MENU_SFX_IDS.length, 21);
    assert.equal(MENU_SFX_META.length, 21);
    const ids = new Set(MENU_SFX_META.map((m) => m.id));
    for (const required of [
      'hover',
      'click',
      'back',
      'toggle-on',
      'toggle-off',
      'tick',
      'select',
      'match-start',
      'match-cancel',
      'match-found',
      'countdown',
      'ready',
      'deploy',
      'key-capture',
      'key-bound',
      'reset',
      'login-focus',
      'login-type',
      'login-verify',
      'login-success',
      'login-fail',
    ]) {
      assert.ok(ids.has(required as (typeof MENU_SFX_IDS)[number]), `缺少音效 ${required}`);
    }
    for (const meta of MENU_SFX_META) {
      assert.ok(meta.name.length > 0 && meta.usage.length > 0, `${meta.id} 缺少名称或用途说明`);
      assert.ok(meta.duration >= 0.03 && meta.duration <= 2.0, `${meta.id} 时长 ${meta.duration}s 超出合理范围`);
      assert.ok(meta.targetPeak > 0.1 && meta.targetPeak <= 0.9, `${meta.id} 目标峰值 ${meta.targetPeak} 异常`);
    }
  });

  it('合成内核零 DOM、零外部依赖；播放器只引用本目录内核', () => {
    const musicCode = fs.readFileSync(path.join(rootDir, 'src', 'menuUi', 'menuMusic.ts'), 'utf8');
    const sfxCode = fs.readFileSync(path.join(rootDir, 'src', 'menuUi', 'menuSfx.ts'), 'utf8');
    for (const [name, code] of [
      ['menuMusic.ts', musicCode],
      ['menuSfx.ts', sfxCode],
    ] as const) {
      assert.equal(/from\s*['"][^'"]+['"]/.test(code), false, `${name} 不应 import 任何外部模块`);
      assert.equal(/\b(document|window)\./.test(code), false, `${name} 不应操作 DOM`);
      assert.equal(/AudioContext|requestAnimationFrame|getContext\(/.test(code), false, `${name} 不应依赖浏览器音频 / 画布 API`);
    }
    const playerCode = fs.readFileSync(path.join(rootDir, 'src', 'menuUi', 'menuAudio.ts'), 'utf8');
    const playerImports = [...playerCode.matchAll(/from\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.deepEqual([...playerImports].sort(), ['./menuMusic', './menuSfx']);
  });
});

describe('主菜单界面配乐与音效 · 烘焙产物', () => {
  it('manifest 与设定同步：5 首配乐 + 21 个音效', () => {
    const manifest = readManifest();
    assert.deepEqual(manifest.order, [...MENU_MUSIC_IDS]);
    assert.equal(manifest.tracks.length, 5);
    assert.equal(manifest.sfx.length, 21);
    for (const meta of MENU_MUSIC_TRACKS) {
      const entry = manifest.tracks.find((t) => t.id === meta.id);
      assert.ok(entry, `manifest 缺少曲目 ${meta.id}`);
      assert.equal(entry.file, `${meta.id}.wav`);
      assert.equal(entry.screen, meta.screen);
      assert.equal(entry.keyName, meta.keyName);
      assert.equal(entry.bpm, meta.bpm);
      assert.equal(entry.bars, meta.bars);
      assert.equal(entry.loop, true);
      assert.equal(entry.sampleRate, SR);
    }
    for (const meta of MENU_SFX_META) {
      const entry = manifest.sfx.find((s) => s.id === meta.id);
      assert.ok(entry, `manifest 缺少音效 ${meta.id}`);
      assert.equal(entry.file, `sfx-${meta.id}.wav`);
      assert.equal(entry.duration, meta.duration);
    }
  });

  it('配乐 WAV：44.1kHz 16-bit 立体声无缝循环，帧数与 BPM × 小节公式一致', () => {
    const manifest = readManifest();
    for (const meta of MENU_MUSIC_TRACKS) {
      const entry = manifest.tracks.find((t) => t.id === meta.id);
      assert.ok(entry);
      const file = path.join(audioDir, entry.file);
      assert.ok(fs.existsSync(file), `缺少 ${entry.file}，请先运行 npm run bake:menu-audio`);
      const wav = parseWav(file);
      assert.equal(wav.channels, 2, `${entry.file} 应为立体声`);
      assert.equal(wav.sampleRate, MENU_MUSIC_SAMPLE_RATE);
      assert.equal(wav.bitDepth, 16);
      const expectedFrames = Math.round(((meta.bars * 4 * 60) / meta.bpm) * SR);
      assert.equal(wav.frames, expectedFrames, `${entry.file} 帧数不符（BPM × 小节公式）`);
      assert.equal(entry.frames, expectedFrames);
      assert.ok(Math.abs(entry.duration - wav.frames / SR) < 0.001, `${entry.file} 时长元数据不符`);

      // 响度 / 峰值 / 接缝 / 立体声宽度
      assert.ok(wav.peak < 0.95, `${entry.file} 峰值过高 peak=${wav.peak}`);
      assert.ok(wav.rms >= 0.12 && wav.rms <= 0.42, `${entry.file} 响度超出范围 rms=${wav.rms}`);
      assert.ok(wav.seamJumpRatio < 3, `${entry.file} 循环接缝跳变比过大 seam=${wav.seamJumpRatio}`);
      assert.ok(wav.seamPercentile < 0.995, `${entry.file} 接缝跳变过于突兀 percentile=${wav.seamPercentile}`);
      assert.ok(entry.stats.stereoCorrelation < 0.995, `${entry.file} 立体声几乎无宽度`);
    }
  });

  it('硬约束：频谱质心 < 1500Hz、低频占比 ≥ 0.6、高频占比 < 0.08', () => {
    const manifest = readManifest();
    for (const entry of manifest.tracks) {
      const { spectralCentroid, lowBandRatio, highBandRatio } = entry.stats;
      assert.ok(spectralCentroid < 1500, `${entry.id}: 频谱质心过高 centroid=${spectralCentroid}Hz（需 < 1500）`);
      assert.ok(lowBandRatio >= 0.6, `${entry.id}: 低频占比不足 low=${lowBandRatio}（需 ≥ 0.6）`);
      assert.ok(highBandRatio < 0.08, `${entry.id}: 高频占比过高 high=${highBandRatio}（需 < 0.08）`);
    }
  });

  it('音效 WAV：文件齐全、首尾归零无爆音、峰值归一化到目标值', () => {
    const manifest = readManifest();
    for (const meta of MENU_SFX_META) {
      const entry = manifest.sfx.find((s) => s.id === meta.id);
      assert.ok(entry);
      const file = path.join(audioDir, entry.file);
      assert.ok(fs.existsSync(file), `缺少 ${entry.file}，请先运行 npm run bake:menu-audio`);
      const wav = parseWav(file);
      assert.equal(wav.channels, 2);
      assert.equal(wav.sampleRate, MENU_SFX_SAMPLE_RATE);
      assert.equal(wav.bitDepth, 16);
      assert.equal(wav.frames, Math.ceil(meta.duration * SR), `${entry.file} 帧数不符`);
      assert.ok(Math.abs(wav.peak - meta.targetPeak) <= 0.02, `${entry.file} 峰值未归一化到目标值 peak=${wav.peak} target=${meta.targetPeak}`);
      assert.ok(Math.abs(wav.samplesL[0]) / 32768 <= 0.02, `${entry.file} 起始采样未归零`);
      assert.ok(Math.abs(wav.samplesL[wav.frames - 1]) / 32768 <= 0.02, `${entry.file} 末尾采样未归零`);
      assert.ok(wav.rms >= 0.02, `${entry.file} 音量过低 rms=${wav.rms}`);
    }
  });

  it('合成内核可离线复现烘焙结果（重新渲染与 manifest 统计一致）', () => {
    const manifest = readManifest();
    for (const id of MENU_MUSIC_IDS) {
      const entry = manifest.tracks.find((t) => t.id === id);
      assert.ok(entry);
      const audio = renderMenuMusic(id, SR);
      assert.equal(audio.sampleRate, SR);
      assert.equal(audio.left.length, entry.frames);
      assert.equal(audio.left.length, audio.right.length);
      const stats = analyzeMapMusic(audio);
      assert.equal(stats.peak, entry.stats.peak, `${id} peak 不可复现`);
      assert.equal(stats.rms, entry.stats.rms, `${id} rms 不可复现`);
      assert.equal(stats.spectralCentroid, entry.stats.spectralCentroid, `${id} 质心不可复现`);
      assert.equal(stats.lowBandRatio, entry.stats.lowBandRatio, `${id} 低频占比不可复现`);
      assert.equal(stats.highBandRatio, entry.stats.highBandRatio, `${id} 高频占比不可复现`);
      assert.equal(stats.seamJumpRatio, entry.stats.seamJumpRatio, `${id} 接缝跳变比不可复现`);
    }
    for (const meta of MENU_SFX_META) {
      const sfx = renderMenuSfx(meta.id, SR);
      assert.equal(sfx.left.length, Math.ceil(meta.duration * SR));
      assert.equal(sfx.left.length, sfx.right.length);
      let peak = 0;
      for (let i = 0; i < sfx.left.length; i += 1) {
        assert.ok(Number.isFinite(sfx.left[i]) && Number.isFinite(sfx.right[i]), `${meta.id} 含非法采样`);
        peak = Math.max(peak, Math.abs(sfx.left[i]), Math.abs(sfx.right[i]));
      }
      assert.ok(Math.abs(peak - meta.targetPeak) <= 1e-6, `${meta.id} 渲染峰值应等于目标峰值`);
      assert.ok(Math.abs(sfx.left[0]) <= 0.02, `${meta.id} 渲染首采样应归零`);
      assert.ok(Math.abs(sfx.left[sfx.left.length - 1]) <= 0.02, `${meta.id} 渲染末采样应归零`);
    }
  });
});
