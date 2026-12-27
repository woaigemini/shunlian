/**
 * 车库出战终端美术测试：
 * - 色板 / 确定性哈希 / 尘埃 / 扫描状态 / 锁定阶段均为确定性纯函数；
 * - 车库选择界面已接入背景、卡片、锁定三套 Canvas 美术层（源码接线检查）。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  GARAGE_ART_MODEL,
  GARAGE_ART_PALETTE,
  GARAGE_ART_SLOT_ACCENT,
  garageArtCardSeed,
  garageArtDustMotes,
  garageArtEaseOutCubic,
  garageArtHash,
  garageArtLockStages,
  garageArtRgba,
  garageArtScanState,
} from '../src/garageArt';

const PROJECT_ROOT = process.cwd();

describe('车库美术 · 确定性纯函数', () => {
  it('哈希与卡片种子稳定且在合法范围', () => {
    const first = garageArtHash(3.5, 7);
    assert.equal(first, garageArtHash(3.5, 7));
    assert.ok(first >= 0 && first < 1, `哈希越界：${first}`);

    const lightSeed = garageArtCardSeed('light-1');
    assert.equal(lightSeed, garageArtCardSeed('light-1'));
    assert.notEqual(lightSeed, garageArtCardSeed('heavy-1'));
    assert.ok(lightSeed >= 0 && lightSeed <= 0xffffffff);
  });

  it('颜色转换输出可被 Canvas 使用的 rgba', () => {
    assert.equal(garageArtRgba('#38BDF8', 0.5), 'rgba(56, 189, 248, 0.500)');
    assert.equal(garageArtRgba('#abc', 2), 'rgba(170, 187, 204, 1.000)');
    assert.equal(garageArtRgba('#000000', -1), 'rgba(0, 0, 0, 0.000)');
  });

  it('背景尘埃数量正确、坐标在画布范围内且随时间移动', () => {
    const first = garageArtDustMotes(800, 600, 0, 10);
    assert.equal(first.length, 10);
    for (const mote of first) {
      assert.ok(mote.x >= 0 && mote.x <= 800);
      assert.ok(mote.y >= 0 && mote.y <= 600);
      assert.ok(mote.size > 0);
      assert.ok(mote.alpha >= 0 && mote.alpha <= 1);
    }
    const later = garageArtDustMotes(800, 600, 2, 10);
    assert.notDeepEqual(
      first.map((mote) => mote.y),
      later.map((mote) => mote.y),
    );
  });

  it('扫描状态在周期内产生一次平滑扫过', () => {
    const start = garageArtScanState(0);
    assert.equal(start.progress, 0);
    assert.equal(start.alpha, 0);

    const middle = garageArtScanState(GARAGE_ART_MODEL.scanSweep / 2);
    assert.ok(middle.progress > 0 && middle.progress < 1);
    assert.ok(middle.alpha > 0.9);

    const later = garageArtScanState(GARAGE_ART_MODEL.scanPeriod);
    assert.equal(later.progress, 0);
  });

  it('锁定过场阶段：目标框收束、扫描推进、末段闪光', () => {
    const start = garageArtLockStages(0);
    assert.equal(start.boxScale, GARAGE_ART_MODEL.lockBoxStartScale);
    assert.equal(start.scanProgress, 0);

    const mid = garageArtLockStages(0.25);
    assert.ok(mid.boxScale < start.boxScale && mid.boxScale > 1);
    assert.ok(mid.scanProgress > 0 && mid.scanProgress < 1);

    const end = garageArtLockStages(0.9);
    assert.ok(end.flashAlpha > 0);
    assert.ok(garageArtLockStages(1).flashAlpha < 1e-9);
    assert.ok(garageArtEaseOutCubic(1) === 1);
  });

  it('三套美术层已接入车库选择界面且没有音效依赖', () => {
    const selectSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/game/garageSelect.ts'), 'utf8');
    assert.match(selectSource, /paintGarageBackdrop/);
    assert.match(selectSource, /paintGarageCardFx/);
    assert.match(selectSource, /paintGarageLockFx/);
    assert.doesNotMatch(selectSource, /\.mp3|\.wav|AudioContext|MenuAudio|playSfx/);

    const selectCss = fs.readFileSync(path.join(PROJECT_ROOT, 'src/game/garageSelect.css'), 'utf8');
    assert.match(selectCss, /\.garage-select-lockfx/);
    assert.match(selectCss, /\.garage-select-backdrop/);
    assert.match(selectCss, /\.garage-select-card-fx/);

    const betaCss = fs.readFileSync(path.join(PROJECT_ROOT, 'src/beta/beta.css'), 'utf8');
    assert.match(betaCss, /beta-garage-chip-in/);
  });

  it('色板包含三个车位识别色', () => {
    assert.equal(GARAGE_ART_SLOT_ACCENT.light, '#A3E635');
    assert.equal(GARAGE_ART_SLOT_ACCENT.medium, '#60A5FA');
    assert.equal(GARAGE_ART_SLOT_ACCENT.heavy, '#F97316');
    assert.ok(GARAGE_ART_PALETTE.cyan.length > 0);
  });
});