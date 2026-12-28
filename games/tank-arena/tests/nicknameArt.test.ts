/**
 * 昵称铭牌美术（src/player/nicknameArt.ts）自动化测试
 *
 * 覆盖：
 * 1. 三套阵营色板完整且玩家 / 敌方颜色可区分；
 * 2. 扫描相位 / 呼吸辉光 / 数值夹取的纯函数性质；
 * 3. 假 Canvas 上执行 paintNicknamePlate：左/右对齐、标签、副读数、闪光分支；
 * 4. 过窄铭牌会把昵称截断为省略号；
 * 5. 模块边界：零 import、零 DOM、零随机源。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  NICKNAME_ART_MODEL,
  NICKNAME_ART_PALETTE,
  clampNicknameArt,
  fitNicknameArtText,
  nicknameGlow,
  nicknameScanPhase,
  paintNicknamePlate,
} from '../src/player/nicknameArt';

const HEX_OR_RGBA = /^(#[0-9a-fA-F]{6}|rgba?\([^)]+\))$/;

/** 极简 Canvas 2D 假上下文：记录文本并返回可 addColorStop 的渐变对象 */
function fakeCanvasContext(): { ctx: CanvasRenderingContext2D; texts: string[]; calls: string[] } {
  const texts: string[] = [];
  const calls: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    beginPath: () => calls.push('beginPath'),
    closePath: () => calls.push('closePath'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
    rect: () => calls.push('rect'),
    clip: () => calls.push('clip'),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    fillRect: () => calls.push('fillRect'),
    fillText: (text: string) => {
      calls.push('fillText');
      texts.push(String(text));
    },
    measureText: (text: string) => ({ width: Array.from(text).length * 8 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, texts, calls };
}

describe('昵称铭牌美术', () => {
  it('阵营色板：三套齐全、关键颜色合法且玩家与敌方不同', () => {
    for (const side of ['player', 'enemy', 'neutral'] as const) {
      const palette = NICKNAME_ART_PALETTE[side];
      for (const value of Object.values(palette)) assert.match(value, HEX_OR_RGBA, `${side} 色值非法：${value}`);
      assert.notEqual(palette.plateTop, palette.plateBottom);
    }
    assert.notEqual(NICKNAME_ART_PALETTE.player.accent, NICKNAME_ART_PALETTE.enemy.accent);
    assert.equal(NICKNAME_ART_PALETTE.player.accent, '#38bdf8');
    assert.equal(NICKNAME_ART_PALETTE.enemy.accent, '#fb7185');
  });

  it('扫描相位循环、辉光范围与夹取', () => {
    assert.equal(nicknameScanPhase(0, 0), 0);
    assert.ok(nicknameScanPhase(1.15, 0) > 0 && nicknameScanPhase(1.15, 0) < 1);
    assert.ok(Math.abs(nicknameScanPhase(0, 7.3) - ((7.3 * 0.137) % 1)) < 1e-9);
    assert.equal(clampNicknameArt(-1), 0);
    assert.equal(clampNicknameArt(2), 1);
    assert.equal(clampNicknameArt(Number.NaN, 0.3, 0.9), 0.3);
    for (const value of [0, 0.7, 12.5, -2]) {
      const glow = nicknameGlow(value, 1.3);
      assert.ok(glow >= 0.55 && glow <= 1, `辉光越界：${glow}`);
    }
    assert.ok(NICKNAME_ART_MODEL.scanPeriod > 0);
    assert.ok(NICKNAME_ART_MODEL.flashLife > 0);
  });

  it('文字宽度截断：放得下保留原文，放不下变成省略号结尾', () => {
    const { ctx } = fakeCanvasContext();
    ctx.font = '700 11px sans-serif';
    assert.equal(fitNicknameArtText(ctx, '铁血指挥官', 999), '铁血指挥官');
    const fitted = fitNicknameArtText(ctx, '一二三四五六七八九十一二', 40);
    assert.ok(fitted.endsWith('…'));
    assert.ok(Array.from(fitted).length < 12);
  });

  it('paintNicknamePlate：左对齐带标签 / 右对齐紧凑模式都可完整执行', () => {
    const left = fakeCanvasContext();
    paintNicknamePlate(left.ctx, {
      x: 20,
      y: 30,
      width: 280,
      height: 64,
      nickname: '铁血指挥官',
      side: 'player',
      align: 'left',
      time: 1.25,
      seed: 0.4,
      tag: 'TACTICAL CALLSIGN',
      meta: 'LINK READY',
      flash: 0.6,
    });
    assert.ok(left.texts.includes('铁血指挥官'));
    assert.ok(left.texts.includes('TACTICAL CALLSIGN'));
    assert.ok(left.texts.includes('LINK READY'));
    assert.ok(left.calls.filter((c) => c === 'save').length >= 3);
    assert.ok(left.calls.includes('clip'));

    const right = fakeCanvasContext();
    paintNicknamePlate(right.ctx, {
      x: 320,
      y: 30,
      width: 142,
      height: 20,
      nickname: '夜枭',
      side: 'enemy',
      align: 'right',
      time: 2.3,
      seed: 2.1,
      meta: '3000/3000',
      compact: true,
    });
    assert.ok(right.texts.includes('夜枭'));
    assert.ok(right.texts.includes('3000/3000'));
    assert.ok(right.calls.includes('fillText'));
  });

  it('模块边界：零 import、零 DOM、零随机源', () => {
    const source = fs.readFileSync(path.join(process.cwd(), 'src/player/nicknameArt.ts'), 'utf8');
    assert.ok(!/^\s*import\s+/m.test(source), '昵称铭牌美术不应引入外部模块');
    assert.ok(!/document|window|Math\.random/.test(source), '昵称铭牌美术不应依赖 DOM 或随机源');
  });
});