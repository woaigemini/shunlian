/**
 * 炮台蓄力美术建模与绘制自动化测试（Node 环境，无 DOM / Canvas 依赖）：
 * 1. 三种弹种视觉档案与色板：pellet / salvo / ap 的半径、扇形、粒子数严格区分；
 * 2. 炮口汇聚粒子 / 释放火花为确定性纯函数，同输入逐帧一致；
 * 3. HUD 冷却指针与弹丸数文本的边界行为；
 * 4. 用假 Canvas 上下文实际执行 4 个绘制 API，覆盖蓄力中 / 满蓄 / 冷却分支；
 * 5. 模块边界：建模层零 import / 零 DOM / 零随机源，贴图层只引用本目录模型；
 * 6. GameApp 接入：炮口光球、释放爆闪、弹体光环与蓄力 HUD 均使用本模块。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  CHARGE_ART_MODEL,
  CHARGE_ART_PALETTE,
  CHARGE_ART_PROFILES,
  chargeArtCooldownNeedle,
  chargeArtMotes,
  chargeArtProfile,
  chargeArtShotsLabel,
  chargeArtSparks,
} from '../src/chargeArt/chargeArtModel';
import {
  paintChargeMuzzleAura,
  paintChargeReleaseBurst,
  paintChargeShellAura,
  paintChargeWheel,
} from '../src/chargeArt/chargeArtTexture';

const root = process.cwd();
const HEX_RE = /^#[0-9A-F]{6}$/;

/** 极简 Canvas 2D 假上下文：记录调用并返回可 addColorStop 的渐变对象 */
function fakeCanvasContext(): { ctx: CanvasRenderingContext2D; calls: string[] } {
  const calls: string[] = [];
  const gradient = { addColorStop: () => undefined };
  const ctx = {
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowBlur: 0,
    shadowColor: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    font: '',
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    translate: () => calls.push('translate'),
    rotate: () => calls.push('rotate'),
    scale: () => calls.push('scale'),
    beginPath: () => calls.push('beginPath'),
    closePath: () => calls.push('closePath'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
    arc: () => calls.push('arc'),
    fill: () => calls.push('fill'),
    stroke: () => calls.push('stroke'),
    fillRect: () => calls.push('fillRect'),
    fillText: () => calls.push('fillText'),
    setLineDash: () => calls.push('setLineDash'),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('炮台蓄力美术建模与绘制', () => {
  it('三种弹种视觉档案齐全且重量感单调：pellet < salvo < ap', () => {
    for (const visual of ['pellet', 'salvo', 'ap'] as const) {
      const profile = chargeArtProfile(visual);
      assert.equal(profile.key, visual);
      assert(profile.label.length > 0);
      assert(profile.coreRadius > 0);
      assert(profile.ringRadius > profile.coreRadius);
      assert(profile.burstRadius > profile.ringRadius);
      assert(profile.sparkCount >= 6);
      assert(profile.moteCount >= 4);
      assert(profile.shellAuraRadius > 0);
    }
    const { pellet, salvo, ap } = CHARGE_ART_PROFILES;
    assert(pellet.sparkCount > salvo.sparkCount && salvo.sparkCount > ap.sparkCount, '越重弹种火花越少');
    assert(pellet.ringRadius < salvo.ringRadius && salvo.ringRadius < ap.ringRadius, '越重弹种蓄力环越大');
    assert(pellet.burstRadius < salvo.burstRadius && salvo.burstRadius < ap.burstRadius, '越重弹种爆闪越大');
    assert(pellet.shellAuraRadius < salvo.shellAuraRadius && salvo.shellAuraRadius < ap.shellAuraRadius);

    for (const color of [
      CHARGE_ART_PALETTE.structure,
      CHARGE_ART_PALETTE.mechanical,
      CHARGE_ART_PALETTE.ceramic,
      CHARGE_ART_PALETTE.brass,
      CHARGE_ART_PALETTE.hot,
      CHARGE_ART_PALETTE.gold,
      CHARGE_ART_PALETTE.smoke,
    ]) {
      assert.match(color, HEX_RE);
    }
    assert.equal(CHARGE_ART_MODEL.wheelTickCount, 12);
    assert(CHARGE_ART_MODEL.releaseLife > 0 && CHARGE_ART_MODEL.releaseLife < 1);
  });

  it('炮口汇聚粒子 / 释放火花为确定性纯函数，进度越高粒子越靠近核心', () => {
    const early = chargeArtMotes('salvo', 0.05, 1.2, 4);
    const late = chargeArtMotes('salvo', 0.95, 1.2, 4);
    assert.equal(early.length, chargeArtProfile('salvo').moteCount);
    assert.deepEqual(chargeArtMotes('salvo', 0.05, 1.2, 4), early);
    const earlyAvg = early.reduce((sum, m) => sum + m.radius, 0) / early.length;
    const lateAvg = late.reduce((sum, m) => sum + m.radius, 0) / late.length;
    assert(lateAvg < earlyAvg, '黄铜粒子应随蓄力进度向炮口汇聚');
    for (const mote of early) {
      assert(mote.size > 0 && mote.size < 4);
      assert(mote.alpha > 0 && mote.alpha <= 1);
    }

    const pelletSparks = chargeArtSparks('pellet', 20, 9);
    const apSparks = chargeArtSparks('ap', 3, 9);
    assert(pelletSparks.length > apSparks.length, '霰弹火花应比重弹更密');
    assert.deepEqual(chargeArtSparks('pellet', 20, 9), pelletSparks);
    for (const spark of pelletSparks) {
      assert(spark.distance > 0 && spark.width > 0);
      assert(spark.life > 0 && spark.life <= 1);
      assert(spark.tone === 'hot' || spark.tone === 'accent' || spark.tone === 'brass');
    }
  });

  it('HUD 冷却指针和弹丸文本边界正确', () => {
    const a = chargeArtCooldownNeedle(0);
    const b = chargeArtCooldownNeedle(0.5);
    const c = chargeArtCooldownNeedle(1);
    assert(a < b && b < c);
    assert(Math.abs(c - a - (240 * Math.PI) / 180) < 1e-9);
    assert.equal(chargeArtCooldownNeedle(-1), a);
    assert.equal(chargeArtCooldownNeedle(2), c);
    assert.equal(chargeArtShotsLabel(0), '0');
    assert.equal(chargeArtShotsLabel(24), '24');
    assert.equal(chargeArtShotsLabel(100), '99+');
    assert.equal(chargeArtShotsLabel(Number.NaN), '0');
  });

  it('4 个绘制 API 在假 Canvas 上完整走通蓄力 / 满蓄 / 冷却分支', () => {
    for (const visual of ['pellet', 'salvo', 'ap'] as const) {
      const { ctx, calls } = fakeCanvasContext();
      paintChargeMuzzleAura(ctx, {
        x: 120,
        y: 160,
        angle: 0.4,
        scale: 1,
        progress: 1,
        time: 2.4,
        seed: 3,
        accent: CHARGE_ART_PALETTE.gold,
        visual,
        ready: true,
      });
      assert(calls.includes('arc'), `${visual} 炮口蓄力应画压力环 / 光球`);
      assert(calls.includes('fill'), `${visual} 炮口蓄力应填充光晕 / 粒子`);
      assert(calls.filter((c) => c === 'stroke').length >= 3, `${visual} 炮口蓄力应画多层压力环`);
    }

    {
      const { ctx, calls } = fakeCanvasContext();
      paintChargeReleaseBurst(ctx, {
        x: 120,
        y: 160,
        angle: -0.2,
        scale: 1,
        progress: 0.45,
        shots: 20,
        visual: 'pellet',
        accent: CHARGE_ART_PALETTE.gold,
        seed: 2,
      });
      assert(calls.includes('arc'), '释放爆闪应画冲击环');
      assert(calls.filter((c) => c === 'lineTo').length >= 8, '释放爆闪应画扇形火光 / 火花');
      assert(calls.includes('fill'), '释放爆闪应填充火光');
    }

    {
      const { ctx, calls } = fakeCanvasContext();
      paintChargeShellAura(ctx, {
        x: 120,
        y: 160,
        angle: 0.1,
        scale: 0.52,
        time: 1.8,
        seed: 4,
        accent: CHARGE_ART_PALETTE.gold,
        visual: 'ap',
      });
      assert(calls.includes('arc'), '弹体光环应画径向光晕');
      assert(calls.filter((c) => c === 'stroke').length >= 2, '弹体光环应有拖尾');
    }

    {
      const { ctx, calls } = fakeCanvasContext();
      paintChargeWheel(ctx, {
        x: 120,
        y: 160,
        time: 3.2,
        active: true,
        ready: true,
        progress: 1,
        cooldownRemain: 0,
        cooldownProgress: 1,
        ammo: 1,
        ammoMax: 1,
        shots: 24,
        accent: CHARGE_ART_PALETTE.gold,
        visual: 'salvo',
      });
      assert(calls.includes('fillText'), '蓄力 HUD 应显示弹丸数');
      assert(calls.filter((c) => c === 'arc').length >= 5, '蓄力 HUD 应画底盘 / 进度弧 / 刻度');
    }

    {
      const { ctx, calls } = fakeCanvasContext();
      paintChargeWheel(ctx, {
        x: 120,
        y: 160,
        time: 3.2,
        active: false,
        ready: false,
        progress: 0,
        cooldownRemain: 1.8,
        cooldownProgress: 0.36,
        ammo: 0,
        ammoMax: 1,
        shots: 0,
        accent: CHARGE_ART_PALETTE.gold,
        visual: 'ap',
      });
      assert(calls.includes('fillText'), '冷却 HUD 应显示剩余秒数');
      assert(calls.includes('rotate'), '冷却 HUD 应画棘轮指针');
    }
  });

  it('模块边界与 GameApp 接入完整', () => {
    const modelSrc = fs.readFileSync(path.join(root, 'src/chargeArt/chargeArtModel.ts'), 'utf8');
    const textureSrc = fs.readFileSync(path.join(root, 'src/chargeArt/chargeArtTexture.ts'), 'utf8');
    const gameSrc = fs.readFileSync(path.join(root, 'src/game/GameApp.ts'), 'utf8');
    assert.ok(!/^\s*import\s+/m.test(modelSrc), '建模层不应 import 任何模块');
    assert.ok(!/document|window|Math\.random/.test(modelSrc), '建模层不应使用 DOM / 随机源');
    const imports = [...textureSrc.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual(imports, ['./chargeArtModel'], '贴图层应只引用本目录模型');
    assert.ok(!/Math\.random/.test(textureSrc), '贴图层不应使用随机源，保证视觉可复现');
    for (const symbol of [
      'paintChargeMuzzleAura',
      'paintChargeReleaseBurst',
      'paintChargeShellAura',
      'paintChargeWheel',
    ]) {
      assert(gameSrc.includes(symbol), `GameApp 应接入 ${symbol}`);
    }
  });
});