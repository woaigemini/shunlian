/**
 * 地图环境音乐自动化测试
 *
 * 验证目标：
 * - 7 张地图各有一首环境曲，调式互不重复，循环时长符合 BPM×小节公式；
 * - 烘焙产物（public/assets/maps/audio/*-ambient.wav 与 map-music-manifest.json）存在且与合成内核同步；
 * - 每个 WAV 均为 44.1kHz 16-bit 立体声无缝循环：首尾采样连续、无静音断口、无 NaN、峰值与响度合规；
 * - 合成内核可离线复现烘焙结果（逐采样一致，误差 ≤ 1 LSB）；
 * - 旧版地图战斗曲（*-battle.wav 与 manifest battle 字段）已清理，不再残留在产物中。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  MAP_MUSIC_BIOME_ORDER,
  MAP_MUSIC_SAMPLE_RATE,
  MAP_MUSIC_STYLES,
  analyzeMapMusic,
  getMapMusicDuration,
  getMapMusicStyle,
  renderMapMusic,
} from '../src/maps/mapMusic';
import { BIOME_IDS } from '../src/mapTerrain';

import { parseWav } from './helpers/common';
import type { ParsedWav } from './helpers/common';
const rootDir = process.cwd();
const audioDir = path.join(rootDir, 'public', 'assets', 'maps', 'audio');
const manifestPath = path.join(audioDir, 'map-music-manifest.json');

describe('地图环境音乐风格设定（7 张地图）', () => {
  it('7 张地图顺序与地图目录一致，每张都有完整的环境曲设定', () => {
    assert.deepEqual([...MAP_MUSIC_BIOME_ORDER], [...BIOME_IDS]);
    for (const biome of MAP_MUSIC_BIOME_ORDER) {
      const style = getMapMusicStyle(biome);
      assert.equal(style.biome, biome);
      assert.ok(style.name.includes('·'), `${biome} 缺少地图名`);
      assert.ok(style.ambientTitle.length > 0);
      assert.ok(style.keyName.length > 0);
      assert.ok(style.ambientInstrumentation.length > 0);
      assert.ok(style.ambientNote.length > 0);
      assert.ok(style.bars >= 4 && style.bars % 4 === 0, `${biome} 小节数应为 4 的倍数`);
      assert.ok(style.ambientBpm >= 60 && style.ambientBpm <= 160);
      assert.equal('battleTitle' in style, false, `${biome} 不应再保留旧版战斗曲设定`);
    }
    assert.equal(Object.keys(MAP_MUSIC_STYLES).length, 7);
  });

  it('7 张地图调式互不重复，环境曲循环时长符合 BPM×小节公式', () => {
    const keys = new Set(MAP_MUSIC_BIOME_ORDER.map((b) => getMapMusicStyle(b).keyName));
    assert.equal(keys.size, 7, '7 张地图应各有独立环境调式');
    for (const biome of MAP_MUSIC_BIOME_ORDER) {
      const style = getMapMusicStyle(biome);
      const expectedAmbient = (style.bars * 4 * 60) / style.ambientBpm;
      assert.ok(Math.abs(getMapMusicDuration(biome) - expectedAmbient) < 0.002);
      assert.ok(getMapMusicDuration(biome) >= 14 && getMapMusicDuration(biome) <= 22);
    }
  });
});

describe('烘焙音频资产（7 首环境循环 WAV + manifest）', () => {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    meta: { sampleRate: number; channels: number; bitDepth: number; previewPage: string };
    mapOrder: string[];
    maps: Record<string, Record<string, { file: string; title: string; bpm: number; bars: number; duration: number; stats: Record<string, number> }>>;
  };

  it('manifest 与地图目录同步，7 个环境 WAV 文件齐全且头部格式正确', () => {
    assert.equal(manifest.meta.sampleRate, MAP_MUSIC_SAMPLE_RATE);
    assert.equal(manifest.meta.channels, 2);
    assert.equal(manifest.meta.bitDepth, 16);
    assert.equal(manifest.meta.previewPage, '/map-music.html');
    assert.deepEqual(manifest.mapOrder, [...MAP_MUSIC_BIOME_ORDER]);
    for (const biome of MAP_MUSIC_BIOME_ORDER) {
      const entry = manifest.maps[biome];
      assert.ok(entry, `manifest 缺少 ${biome}`);
      const style = getMapMusicStyle(biome);
      assert.deepEqual(Object.keys(entry).sort(), ['ambient', 'name', 'style']);
      const track = entry.ambient;
      assert.ok(track, `manifest 缺少 ${biome}-ambient`);
      assert.equal(track.file, `${biome}-ambient.wav`);
      assert.equal(track.bpm, style.ambientBpm);
      assert.equal(track.bars, style.bars);
      assert.equal(track.title, style.ambientTitle);
      const filePath = path.join(audioDir, track.file);
      assert.ok(fs.existsSync(filePath), `缺少烘焙文件 ${filePath}`);
      const wav = parseWav(filePath);
      assert.equal(wav.channels, 2, `${track.file} 应为立体声`);
      assert.equal(wav.sampleRate, 44100, `${track.file} 采样率应为 44.1kHz`);
      assert.equal(wav.bitDepth, 16, `${track.file} 应为 16-bit`);
      assert.equal(wav.frames, Math.round(getMapMusicDuration(biome) * 44100));
      assert.ok(Math.abs(wav.frames / 44100 - track.duration) < 0.002, `${track.file} 时长与 manifest 不符`);
    }
  });

  it('每首环境曲无缝循环：接缝连续、首尾无静音、峰值与响度在合理范围且与 manifest 一致', () => {
    for (const biome of MAP_MUSIC_BIOME_ORDER) {
      const track = manifest.maps[biome].ambient;
      const wav = parseWav(path.join(audioDir, track.file));
      assert.ok(wav.seamJumpRatio < 3, `${track.file} 循环接缝跳变过大 ${wav.seamJumpRatio}`);
      assert.ok(wav.seamPercentile < 0.995, `${track.file} 接缝跳变是全曲最突兀的采样跳变之一（分位 ${wav.seamPercentile}）`);
      assert.ok(wav.peak <= 0.94, `${track.file} 峰值过高 ${wav.peak}`);
      assert.ok(wav.rms >= 0.05 && wav.rms <= 0.4, `${track.file} 响度异常 ${wav.rms}`);
      assert.ok(Math.abs(wav.peak - (track.stats.peak as number)) < 0.01, `${track.file} 峰值与 manifest 不同步`);
      assert.ok(Math.abs(wav.rms - (track.stats.rms as number)) < 0.01, `${track.file} 响度与 manifest 不同步`);
      // 首尾 20ms 不得是静音（否则循环会出现断口）
      const headIdx = Math.round(0.02 * 44100);
      let headSq = 0;
      let tailSq = 0;
      for (let i = 0; i < headIdx; i += 1) {
        const h = wav.samplesL[i] / 32768;
        const t = wav.samplesL[wav.frames - 1 - i] / 32768;
        headSq += h * h;
        tailSq += t * t;
      }
      assert.ok(Math.sqrt(headSq / headIdx) > 0.002, `${track.file} 循环开头接近静音`);
      assert.ok(Math.sqrt(tailSq / headIdx) > 0.002, `${track.file} 循环结尾接近静音`);
    }
  });

  it('7 张环境曲风格可区分，旧版地图战斗曲产物已清理', () => {
    const ambientCentroids: number[] = [];
    for (const biome of MAP_MUSIC_BIOME_ORDER) {
      const ambient = manifest.maps[biome].ambient;
      ambientCentroids.push(ambient.stats.spectralCentroid);
      assert.equal(fs.existsSync(path.join(audioDir, `${biome}-battle.wav`)), false, `旧版战斗曲 ${biome}-battle.wav 仍残留`);
    }
    assert.ok(Math.max(...ambientCentroids) - Math.min(...ambientCentroids) >= 80, '7 张地图环境曲频谱质心过于接近');
    const audioFiles = fs.readdirSync(audioDir).filter((f) => f.endsWith('.wav')).sort();
    assert.deepEqual(audioFiles, MAP_MUSIC_BIOME_ORDER.map((b) => `${b}-ambient.wav`).sort());
  });

  it('合成内核可离线复现烘焙 WAV（逐采样一致，误差 ≤ 1 LSB）', () => {
    // 选一首时长适中的环境曲完整重渲染，与磁盘 WAV 逐采样对比，验证烘焙资产与内核同步
    const biome = 'desert' as const;
    const rendered = renderMapMusic(biome, MAP_MUSIC_SAMPLE_RATE);
    const wav = parseWav(path.join(audioDir, 'desert-ambient.wav'));
    assert.equal(rendered.left.length, wav.frames);
    let maxDiff = 0;
    for (let i = 0; i < wav.frames; i += 1) {
      const l = Math.round(rendered.left[i] * 32767);
      const r = Math.round(rendered.right[i] * 32767);
      maxDiff = Math.max(maxDiff, Math.abs(l - wav.samplesL[i]), Math.abs(r - wav.samplesR[i]));
    }
    assert.ok(maxDiff <= 1, `渲染结果与烘焙 WAV 不一致（最大误差 ${maxDiff} LSB），请重跑 npm run bake:map-music`);
    const stats = analyzeMapMusic(rendered);
    assert.equal(stats.peak, 0.78);
    assert.ok(stats.seamJumpRatio < 2.5);
    assert.ok(stats.stereoCorrelation < 0.95, '环境曲应具有立体声宽度');
  });
});
