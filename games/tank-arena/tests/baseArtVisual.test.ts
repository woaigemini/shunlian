/**
 * 基地美术建模与贴图自动化测试
 *
 * 全部在 Node 环境运行（无 DOM / Canvas 依赖）：
 * 1. 建模尺寸与 src/base 规格同口径：平台 2.4 格 / 核心 1.5 格 / 停机坪 2.6 格 / 炮口 1.6 格；
 * 2. 三层结构自洽：平台不越界、核心装甲瓣 / 领环 / 反应堆环槽 / 插口层层嵌套、炮塔回转不扫出核心外沿；
 * 3. 炮塔复用标准炮美术，缩放后炮口恰好落在 1.6 格，后坐行程与武器模型一致；
 * 4. 五档受损状态由 HP 比例换算，HP 区间连续覆盖 0–6000 且与 baseDamageLevel 边界一致；
 * 5. 阵营识别色与整合版玩家 / 敌方标记色一致，双方模型有区分；
 * 6. 建模层零 DOM / 零外部资产依赖；已烘焙 PNG 与 base-atlas.json 元数据一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { BASE_SPEC, BASE_TURRET_SPEC } from '../src/base';
import { WEAPON_MODELS } from '../src/weapons/weaponModel';
import {
  BASE_ART_ANCHOR,
  BASE_ART_APRON_DISTANCE,
  BASE_ART_CORE_RADIUS,
  BASE_ART_DAMAGE_STATES,
  BASE_ART_FACTIONS,
  BASE_ART_FOOTPRINT_RADIUS,
  BASE_ART_MASTER_SIZE,
  BASE_ART_MODEL,
  BASE_ART_MUZZLE_OFFSET,
  BASE_ART_PX_PER_CELL,
  BASE_ART_TEXTURE_SCALE,
  BASE_ART_TEXTURE_SIZE,
  BASE_ART_TURRET_RECOIL_TRAVEL,
  BASE_ART_TURRET_WEAPON_SCALE,
  baseDamageLevel,
  baseDamageState,
  baseTurretHousingPoints,
  baseTurretMuzzleLocal,
  localToBaseArtTexture,
} from '../src/baseArt/baseArtModel';
import { BASE_ART_TEXTURE_META } from '../src/baseArt/baseArtTexture';

import { near, readPngHeader } from './helpers/common';
const root = process.cwd();

describe('基地美术建模与贴图', () => {
  it('母版比例与 src/base 规格同口径：256 母版、锚点 (128,128)、1 格 = 40 px', () => {
    assert.equal(BASE_ART_MASTER_SIZE, 256);
    assert.deepEqual([...BASE_ART_ANCHOR], [128, 128]);
    assert.equal(BASE_ART_PX_PER_CELL, 40);
    assert.equal(BASE_ART_TEXTURE_SIZE, 512);
    assert.equal(BASE_ART_TEXTURE_SCALE, 2);

    assert.equal(BASE_ART_MODEL.masterSize, 256);
    assert.deepEqual([...BASE_ART_MODEL.anchor], [128, 128]);
    assert.equal(BASE_ART_MODEL.pxPerCell, 40);

    // 全部几何尺寸直接由基地规格换算
    assert.equal(BASE_ART_FOOTPRINT_RADIUS, BASE_SPEC.footprintRadius * 40);
    assert.equal(BASE_ART_CORE_RADIUS, BASE_SPEC.coreRadius * 40);
    assert.equal(BASE_ART_APRON_DISTANCE, BASE_SPEC.spawnApronDistance * 40);
    assert.equal(BASE_ART_MUZZLE_OFFSET, BASE_TURRET_SPEC.muzzleOffset * 40);
    assert.equal(BASE_ART_FOOTPRINT_RADIUS, 96);
    assert.equal(BASE_ART_CORE_RADIUS, 60);
    assert.equal(BASE_ART_APRON_DISTANCE, 104);
    assert.equal(BASE_ART_MUZZLE_OFFSET, 64);

    assert.equal(BASE_ART_MODEL.platform.radius, BASE_ART_FOOTPRINT_RADIUS);
    assert.equal(BASE_ART_MODEL.core.radius, BASE_ART_CORE_RADIUS);
    assert.equal(BASE_ART_MODEL.platform.apron.distance, BASE_ART_APRON_DISTANCE);
    assert.equal(BASE_ART_MODEL.turret.muzzleOffset, BASE_ART_MUZZLE_OFFSET);

    // 贴图元数据
    assert.equal(BASE_ART_TEXTURE_META.masterSize, 256);
    assert.deepEqual(BASE_ART_TEXTURE_META.anchor, { x: 128, y: 128 });
    assert.equal(BASE_ART_TEXTURE_META.pixels, 512);
    assert.equal(BASE_ART_TEXTURE_META.scale, 2);
    assert.equal(BASE_ART_TEXTURE_META.footprintRadiusPx, 96);
    assert.equal(BASE_ART_TEXTURE_META.coreRadiusPx, 60);
    assert.equal(BASE_ART_TEXTURE_META.apronDistancePx, 104);
    assert.equal(BASE_ART_TEXTURE_META.muzzleOffsetPx, 64);

    // 母版局部坐标 → 贴图像素坐标
    assert.deepEqual(localToBaseArtTexture([0, 0], 512), { x: 256, y: 256 });
    assert.deepEqual(localToBaseArtTexture([BASE_ART_MUZZLE_OFFSET, 0], 512), { x: 384, y: 256 });
    assert.deepEqual(localToBaseArtTexture([BASE_ART_APRON_DISTANCE, 0], 512), { x: 464, y: 256 });
    assert.deepEqual(localToBaseArtTexture([0, 0], 256), { x: 128, y: 128 });
  });

  it('平台层：八角基座 / 警戒环 / 轴承环 / 锚固块 / 停机坪标记层层嵌套且全部落在母版内', () => {
    const p = BASE_ART_MODEL.platform;
    assert.equal(p.sides, 8);
    assert.equal(p.vertexOffsetDeg, 22.5);
    assert.equal(p.radialSeams, 8);
    assert.equal(p.anchorCount, 8);
    assert.equal(p.bearingTicks, 24);
    assert.equal(p.rimLights, 8);

    // 由外到内：外缘 ≥ 甲板 = 警戒环外沿 > 警戒环内沿 > 轴承环外沿 > 轴承环内沿 ≥ 核心半径
    assert.ok(p.radius >= p.deckRadius, '甲板不应超出平台外缘');
    assert.equal(p.hazardOuter, p.deckRadius);
    assert.ok(p.hazardOuter > p.hazardInner);
    assert.ok(p.hazardInner > p.bearingOuter);
    assert.ok(p.bearingOuter > p.bearingInner);
    assert.ok(p.bearingInner >= BASE_ART_CORE_RADIUS, '轴承环应位于核心外侧');

    // 锚固块压在警戒环上，不超出平台外缘
    assert.ok(p.anchorOrbit + p.anchorSize / 2 <= p.radius + 0.01);
    assert.ok(p.anchorOrbit - p.anchorSize / 2 >= p.hazardInner - 1.5, '锚固块应压在警戒环上');
    assert.ok(p.anchorOrbit - p.anchorSize / 2 < p.hazardOuter);

    // 方位灯落在平台外沿环带内
    assert.ok(p.rimLightOrbit + p.rimLightWidth / 2 <= p.radius);
    assert.ok(p.rimLightOrbit - p.rimLightWidth / 2 >= p.hazardOuter);

    // 甲板功能件都落在轴承环与警戒环之间的环带（70–82）
    for (const part of [p.frontMarker, p.rearPowerUnit, p.sideJunction, p.cornerHatch]) {
      assert.ok(part.fromR >= p.bearingOuter + 1, '功能件不应压到轴承环');
      assert.ok(part.toR <= p.hazardInner - 0.5, '功能件不应压到警戒环');
      assert.ok(part.halfWidth > 0);
    }

    // 停机坪标记在平台外侧 2.6 格处，且完整落在 256 母版内（留 ≥ 8 px 安全边）
    assert.equal(p.apron.distance, BASE_SPEC.spawnApronDistance * BASE_ART_PX_PER_CELL);
    assert.ok(p.apron.distance > p.radius, '停机坪出生点应在平台之外');
    assert.ok(p.apron.dashFrom >= p.radius);
    assert.ok(p.apron.dashTo <= BASE_ART_MASTER_SIZE / 2 - 8, '停机坪引导线不应贴到母版边缘');
    assert.ok(p.apron.bracketHalfHeight > 0 && p.apron.bracketHalfHeight < BASE_ART_MASTER_SIZE / 2);
    assert.ok(p.apron.reticleArm > p.apron.reticleRadius);
  });

  it('核心堡垒层：装甲瓣 / 领环 / 反应堆环槽 / 插口由外到内嵌套，四段光环与四角卡箍互不重叠', () => {
    const c = BASE_ART_MODEL.core;
    assert.equal(c.petals, 8);
    assert.equal(c.reactorArcs, 4);
    assert.equal(c.reactorClamps, 4);
    assert.deepEqual([...c.conduitAnglesDeg], [0, 90, 180, 270]);

    assert.ok(c.outerShellRadius <= c.radius);
    assert.ok(c.petalOuter <= c.outerShellRadius);
    assert.ok(c.petalInner > c.collarOuter, '装甲瓣与领环之间应留出沟槽');
    assert.ok(c.collarOuter > c.collarInner);
    assert.equal(c.collarInner, c.reactorOuter);
    assert.ok(c.reactorOuter > c.reactorInner);
    assert.equal(c.reactorInner, c.socketRadius);
    assert.ok(c.socketRadius > c.hubRadius);

    // 8 片装甲瓣张角 39° → 片间留 6° 缝隙，拼成一整圈不重叠
    assert.ok(c.petalSpanDeg * c.petals < 360, '装甲瓣之间必须留缝');
    assert.ok(c.petalSpanDeg > 30 && c.petalSpanDeg < 45);
    near(c.boltOrbit, (c.petalInner + c.petalOuter) / 2, 4, '装甲瓣铆钉应落在瓣面中段');

    // 四段光环张角 62°，间隙 28°（中心在 45° / 135° / 225° / 315°），卡箍放在间隙正中
    const arcGapDeg = 360 / c.reactorArcs - c.reactorArcSpanDeg;
    assert.equal(arcGapDeg, 28);
    const clampHalfAngleDeg = (Math.atan2(4.8, c.reactorRingRadius) * 180) / Math.PI;
    assert.ok(clampHalfAngleDeg * 2 < arcGapDeg, '卡箍必须完整落在光环间隙内');
    assert.ok(c.reactorRingRadius > c.reactorInner && c.reactorRingRadius < c.reactorOuter);
    assert.ok(c.reactorRingWidth < c.reactorOuter - c.reactorInner);
    assert.equal(c.collarGrooves, 8);
    assert.ok(c.collarBoltOrbit > c.collarInner && c.collarBoltOrbit < c.collarOuter);
  });

  it('防御炮塔层：复用标准炮美术，缩放后炮口恰好在 1.6 格；不含炮管的回转半径不扫出核心外沿', () => {
    const t = BASE_ART_MODEL.turret;
    const weapon = WEAPON_MODELS[BASE_TURRET_SPEC.weapon.id];
    assert.equal(t.weaponId, BASE_TURRET_SPEC.weapon.id);
    assert.equal(t.weaponId, 'standard-cannon');
    assert.equal(t.weaponName, BASE_TURRET_SPEC.name);
    assert.equal(t.muzzleOffset, BASE_TURRET_SPEC.muzzleOffset * BASE_ART_PX_PER_CELL);

    // 武器缩放让标准炮炮口落在 64 母版 px
    assert.equal(BASE_ART_TURRET_WEAPON_SCALE, t.weaponScale);
    near(weapon.muzzle[0] * t.weaponScale, BASE_ART_MUZZLE_OFFSET, 1e-9, '缩放后炮口应落在 1.6 格');
    near(t.recoilTravel, weapon.recoilTravel * t.weaponScale, 1e-9, '后坐行程应与武器模型同比例');
    assert.equal(BASE_ART_TURRET_RECOIL_TRAVEL, t.recoilTravel);
    near(t.weaponScale, 64 / 65, 1e-9);
    near(t.recoilTravel, 4.2 * (64 / 65), 1e-9);

    // 炮口位置函数：后坐 0 → 64，后坐 1 → 64 - 后坐行程；越界输入截断
    const m0 = baseTurretMuzzleLocal(0);
    const m1 = baseTurretMuzzleLocal(1);
    assert.equal(m0.x, 64);
    assert.equal(m0.y, 0);
    near(m1.x, 64 - t.recoilTravel, 1e-9);
    assert.equal(baseTurretMuzzleLocal(-1).x, m0.x);
    assert.equal(baseTurretMuzzleLocal(2).x, m1.x);
    assert.ok(m0.x > BASE_ART_CORE_RADIUS, '炮口应在核心外缘之外');

    // 炮房八角轮廓对称且落在回转半径内
    const pts = baseTurretHousingPoints(t.housing);
    assert.equal(pts.length, 8);
    for (const [x, y] of pts) {
      assert.ok(x >= t.housing.rearX - 1e-9 && x <= t.housing.frontX + 1e-9);
      assert.ok(Math.abs(y) <= t.housing.halfWidth + 1e-9);
      assert.ok(Math.hypot(x, y) <= t.sweptRadius + 0.05);
    }
    assert.ok(t.housing.rearX < 0 && t.housing.frontX > 0);
    assert.ok(t.counterweight.rearX < t.housing.rearX, '尾部配重应伸出炮房后方');

    // 实体（炮房 / 配重 / 侧鼓 / 侧颊 / 前肩吊舱）最大回转半径 = sweptRadius，且小于装甲瓣内径
    const c = BASE_ART_MODEL.core;
    let maxR = 0;
    const consider = (x: number, y: number): void => {
      maxR = Math.max(maxR, Math.hypot(x, y));
    };
    for (const [x, y] of pts) consider(x, y);
    consider(t.counterweight.rearX, t.counterweight.halfWidth);
    consider(t.counterweight.rearX, -t.counterweight.halfWidth);
    consider(t.housing.frontX, t.housing.halfWidth);
    for (const d of t.drums) {
      consider(d.x, d.y + Math.sign(d.y) * d.radius);
      consider(d.x, d.y - Math.sign(d.y) * d.radius);
    }
    consider(t.cheek.toX, t.cheek.y + t.cheek.halfHeight);
    consider(t.ventPod.toX, Math.abs(t.optics.y) + t.ventPod.halfWidth);
    near(maxR, t.sweptRadius, 0.06, 'sweptRadius 应等于各实体最远角点');
    assert.ok(t.sweptRadius < c.petalInner, '炮塔（不含炮管）回转不应扫出外圈装甲瓣内径');
    assert.ok(t.sweptRadius < c.radius);

    // 炮管长度与炮口：炮管明显伸出炮房，且只比核心外缘多出 4 px（1.6 - 1.5 格）
    assert.ok(t.muzzleOffset - t.housing.frontX > 30);
    assert.equal(t.muzzleOffset - BASE_ART_CORE_RADIUS, 4);
    assert.ok(t.optics.radius > 0 && t.drums.length === 2);
    assert.equal(t.drums[0].y, -t.drums[1].y, '侧挂鼓应左右对称');
  });

  it('阵营识别：我方天蓝双箭头 / 敌方玫红裂菱，与整合版标记色一致', () => {
    const player = BASE_ART_FACTIONS.player;
    const enemy = BASE_ART_FACTIONS.enemy;
    assert.equal(player.side, 'player');
    assert.equal(enemy.side, 'enemy');
    assert.equal(player.accent, '#38BDF8');
    assert.equal(enemy.accent, '#FB7185');
    assert.notEqual(player.accent, enemy.accent);
    assert.equal(player.emblem, 'double-chevron');
    assert.equal(enemy.emblem, 'split-diamond');
    for (const f of [player, enemy]) {
      assert.ok(f.name.length >= 3);
      assert.ok(f.nameEn.length >= 3);
      assert.ok(f.designNote.length > 10);
      assert.match(f.accent, /^#[0-9A-F]{6}$/);
      assert.match(f.accentLight, /^#[0-9A-F]{6}$/);
      assert.match(f.accentDeep, /^#[0-9A-F]{6}$/);
    }
  });

  it('五档受损状态：HP 区间连续覆盖 0–3000，baseDamageLevel 边界与状态表严格一致', () => {
    assert.equal(BASE_ART_DAMAGE_STATES.length, 5);
    assert.deepEqual(
      BASE_ART_DAMAGE_STATES.map((s) => s.level),
      [0, 1, 2, 3, 4],
    );
    assert.deepEqual(
      BASE_ART_DAMAGE_STATES.map((s) => s.label),
      ['完好', '受损', '重创', '濒毁', '已毁'],
    );
    assert.deepEqual(
      BASE_ART_DAMAGE_STATES.map((s) => s.hpRange),
      [
        [2101, 3000],
        [1201, 2100],
        [451, 1200],
        [1, 450],
        [0, 0],
      ],
    );

    // 区间连续：上一档下限 = 下一档上限 + 1
    for (let i = 0; i < 4; i += 1) {
      assert.equal(BASE_ART_DAMAGE_STATES[i].hpRange[0], BASE_ART_DAMAGE_STATES[i + 1].hpRange[1] + 1);
    }
    assert.equal(BASE_ART_DAMAGE_STATES[0].hpRange[1], BASE_SPEC.maxHp);

    // 边界 HP → 档位
    const cases: Array<[number, number]> = [
      [3000, 0],
      [2101, 0],
      [2100, 1],
      [1201, 1],
      [1200, 2],
      [451, 2],
      [450, 3],
      [1, 3],
      [0, 4],
    ];
    for (const [hp, expected] of cases) {
      assert.equal(baseDamageLevel(hp, BASE_SPEC.maxHp), expected, `HP ${hp} 应落在 ${expected} 档`);
      assert.equal(baseDamageLevel(hp, BASE_SPEC.maxHp, true), expected);
    }
    // 已毁标记 / 非法输入一律按残骸处理
    assert.equal(baseDamageLevel(3000, BASE_SPEC.maxHp, false), 4);
    assert.equal(baseDamageLevel(Number.NaN, BASE_SPEC.maxHp), 4);
    assert.equal(baseDamageLevel(100, 0), 4);

    // 档位越界读取被钳制
    assert.equal(baseDamageState(0).key, 'intact');
    assert.equal(baseDamageState(4).key, 'destroyed');
    assert.equal(baseDamageState(-3).level, 0);
    assert.equal(baseDamageState(99).level, 4);

    // 受损越重：裂纹 / 焦痕 / 缺口 / 余烬单调不减，辉光单调不增，缺口数不超过 8 片装甲瓣
    for (let i = 1; i < BASE_ART_DAMAGE_STATES.length; i += 1) {
      const prev = BASE_ART_DAMAGE_STATES[i - 1];
      const cur = BASE_ART_DAMAGE_STATES[i];
      assert.ok(cur.cracks >= prev.cracks, `${cur.label} 裂纹数应不少于上一档`);
      assert.ok(cur.scorch >= prev.scorch);
      assert.ok(cur.missingChunks >= prev.missingChunks);
      assert.ok(cur.embers >= prev.embers);
      assert.ok(cur.smoke >= prev.smoke);
      assert.ok(cur.glow <= prev.glow);
    }
    for (const s of BASE_ART_DAMAGE_STATES) {
      assert.ok(s.missingChunks >= 0 && s.missingChunks <= BASE_ART_MODEL.core.petals);
      assert.ok(s.glow >= 0 && s.glow <= 1);
      assert.ok(s.smoke >= 0 && s.smoke <= 1);
      assert.ok(s.note.length > 12);
    }
    assert.equal(BASE_ART_DAMAGE_STATES[0].glow, 1);
    assert.equal(BASE_ART_DAMAGE_STATES[4].glow, 0);
    assert.equal(BASE_ART_DAMAGE_STATES[4].smoke, 1);
  });

  it('基地美术模块保持零 DOM 建模层与受限依赖（不触碰整合版 / 渲染 / 音频）', () => {
    const dir = path.join(root, 'src', 'baseArt');
    const modelCode = fs.readFileSync(path.join(dir, 'baseArtModel.ts'), 'utf8');
    for (const match of modelCode.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
      assert.ok(
        match[1] === '../base' || match[1] === '../weapons/weaponModel',
        `baseArtModel.ts 不应依赖 ${match[1]}`,
      );
    }
    assert.equal(/\b(document|window)\./.test(modelCode), false, '建模层不应操作 DOM');
    assert.equal(/getContext\(|new\s+AudioContext|requestAnimationFrame/.test(modelCode), false);

    const textureCode = fs.readFileSync(path.join(dir, 'baseArtTexture.ts'), 'utf8');
    for (const match of textureCode.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
      assert.ok(
        ['./baseArtModel', '../base', '../weapons/fireFeedback', '../weapons/weaponFireTexture', '../weapons/weaponTexture'].includes(
          match[1],
        ),
        `baseArtTexture.ts 不应依赖 ${match[1]}`,
      );
    }
    assert.equal(/from\s*['"]\.\.\/(game|chassis|unit|mapRenderer)/.test(textureCode), false);
  });

  it('烘焙导出的 PNG 与 base-atlas.json 元数据一致', () => {
    const dir = path.join(root, 'public', 'assets', 'base');
    const jsonPath = path.join(dir, 'base-atlas.json');
    assert(fs.existsSync(jsonPath), '缺少 base-atlas.json，请先运行 npm run bake:base');
    const json = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));

    assert.equal(json.meta.image, 'base-atlas.png');
    assert.equal(json.meta.format, 'RGBA');
    assert.deepEqual(json.meta.size, { w: 1024, h: 1536 });
    assert.equal(json.meta.masterSize, 256);
    assert.equal(json.meta.frameSize, 512);
    assert.equal(json.meta.scale, 2);
    assert.deepEqual(json.meta.anchor, { x: 256, y: 256 });
    assert.deepEqual(json.meta.anchorMaster, { x: 128, y: 128 });
    assert.equal(json.meta.pxPerCell, 40);
    assert.equal(json.meta.pxPerCellAtScale, 80);

    // 规格同口径
    assert.equal(json.meta.spec.maxHp, 3000);
    assert.equal(json.meta.spec.defense, 300);
    assert.equal(json.meta.spec.coreRadius, 1.5);
    assert.equal(json.meta.spec.footprintRadius, 2.4);
    assert.equal(json.meta.spec.spawnApronDistance, 2.6);
    assert.equal(json.meta.spec.coreRadiusPx, 60);
    assert.equal(json.meta.spec.footprintRadiusPx, 96);
    assert.equal(json.meta.spec.apronDistancePx, 104);
    assert.equal(json.meta.spec.muzzleOffsetPx, 64);

    // 炮塔元数据
    assert.equal(json.meta.turret.weaponId, 'standard-cannon');
    assert.equal(json.meta.turret.reloadTime, BASE_TURRET_SPEC.weapon.reloadTime);
    assert.equal(json.meta.turret.engagementRange, BASE_TURRET_SPEC.engagementRange);
    assert.equal(json.meta.turret.muzzleOffset, BASE_TURRET_SPEC.muzzleOffset);
    near(json.meta.turret.weaponScale, 64 / 65, 1e-9);
    assert.deepEqual(json.meta.turret.muzzleLocal, { x: 64, y: 0 });
    assert.deepEqual(json.meta.turret.muzzleLocalAtScale, { x: 128, y: 0 });
    near(json.meta.turret.recoilTravelPx, BASE_ART_TURRET_RECOIL_TRAVEL * 2, 1e-9);
    assert.equal(json.meta.turret.shadowIncluded, false);

    // 阵营与受损档位
    assert.equal(json.meta.factions.player.accent, '#38BDF8');
    assert.equal(json.meta.factions.enemy.accent, '#FB7185');
    assert.equal(json.meta.damageStates.length, 5);
    assert.deepEqual(
      json.meta.damageStates.map((s: { hpRange: number[] }) => s.hpRange),
      [
        [2101, 3000],
        [1201, 2100],
        [451, 1200],
        [1, 450],
        [0, 0],
      ],
    );

    // 图集与单帧 PNG
    const atlasHeader = readPngHeader(path.join(dir, 'base-atlas.png'));
    assert.equal(atlasHeader.width, 1024);
    assert.equal(atlasHeader.height, 1536);
    assert.equal(atlasHeader.colorType, 6, '图集应为 RGBA PNG');

    const expectedFrames = ['player-deck', 'player-turret', 'enemy-deck', 'enemy-turret', 'player-wreck', 'enemy-wreck'];
    assert.deepEqual(Object.keys(json.frames).sort(), [...expectedFrames].sort());

    expectedFrames.forEach((key, i) => {
      const frame = json.frames[key];
      const file = path.join(dir, `base-${key}.png`);
      assert(fs.existsSync(file), `缺少 base-${key}.png`);
      const header = readPngHeader(file);
      assert.equal(header.width, 512);
      assert.equal(header.height, 512);
      assert.equal(header.colorType, 6, `base-${key}.png 应为 RGBA`);
      assert.deepEqual(frame.frame, { x: (i % 2) * 512, y: Math.floor(i / 2) * 512, w: 512, h: 512 });
      assert.deepEqual(frame.anchor, { x: 256, y: 256 });
      assert.equal(frame.facing, '+X (right, rotation = 0)');
      if (key.endsWith('turret')) {
        assert.equal(frame.layer, 'turret');
        assert.equal(frame.shadowIncluded, false);
        assert.deepEqual(frame.muzzle, {
          x: 384,
          y: 256,
          localX: 64,
          localY: 0,
          offsetX: 128,
          offsetY: 0,
          fullRecoilLocalX: baseTurretMuzzleLocal(1).x,
        });
        near(frame.recoilTravelPx, BASE_ART_TURRET_RECOIL_TRAVEL * 2, 1e-9);
      } else {
        assert.equal(frame.shadowIncluded, true);
        assert.deepEqual(frame.apron, {
          x: 464,
          y: 256,
          offsetX: 208,
          offsetY: 0,
          distancePx: 208,
        });
        assert.equal(frame.footprintRadiusPx, 192);
        assert.equal(frame.coreRadiusPx, 120);
      }
    });

    // 展示总图
    const sheetHeader = readPngHeader(path.join(dir, 'base-sheet.png'));
    assert.equal(sheetHeader.width, 1840);
    assert.equal(sheetHeader.height, 1060);
    assert.equal(sheetHeader.colorType, 6);
  });
});
