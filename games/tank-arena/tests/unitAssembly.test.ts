/**
 * 完整单位组装自动化测试
 *
 * 验证目标：将炮台（含武器）与底盘合起来组成完整的单位，且“如何组装取决于玩家本人”。
 * 全部在 Node 环境直接运行（无 DOM / Canvas / 美术依赖），仅测试纯数据与物理公式。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  assembleUnit,
  createDefaultUnitBlueprint,
  createSlotAssembly,
  createStarterBlueprints,
  normalizeUnitBlueprint,
  parseUnitBlueprint,
  validateBlueprintRules,
  UnitLibrary,
  type StorageLike,
  type UnitBlueprint,
} from '../src/unit/index';
import { getChassisSlotCount } from '../src/chassis/mount';
import {
  launchAcceleration,
  maxSpeed,
  maxTurnSpeed,
  type ChassisProfileId,
} from '../src/chassis/mobility';
import { CORE_POWER_PEAKS } from '../src/chassis/corePower';
import { WEAPON_CATALOG, WEAPON_ORDER } from '../src/weapons/catalog';
import { evaluateHit, maxFlightDistance } from '../src/weapons/formulas';

const ALL_PROFILES: readonly ChassisProfileId[] = [
  'armored-car',
  'light-tank',
  'medium-tank',
  'heavy-tank',
];

function makeMemoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? (data.get(k) as string) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('1. 完整单位基础组装与炮位规则', () => {
  it('四类底盘都能与炮塔/武器组合成完整单位，数值全部有限且无 NaN', () => {
    for (const profile of ALL_PROFILES) {
      const bp = createDefaultUnitBlueprint(profile);
      const unit = assembleUnit(bp);

      assert.equal(unit.summary.slotCount, getChassisSlotCount(profile));
      assert.equal(unit.slots.length, getChassisSlotCount(profile));
      assert.equal(unit.compatible, true, `${profile} 默认组装应合规`);
      assert.equal(unit.summary.mountedCount, unit.summary.slotCount);

      const s = unit.summary;
      const nums = [
        s.totalCombatWeight, s.hullWeight, s.armorWeight, s.totalTurretMass, s.corePower,
        s.powerToWeight, s.maxSpeed, s.launchAcceleration, s.maxTurnAcceleration,
        s.maxTurnSpeed, s.maxTurnSpeedDeg, s.frontDefense, s.totalSustainedDps, s.totalAlphaDamage,
      ];
      for (const n of nums) assert(Number.isFinite(n) && n >= 0, `${profile} 出现非法数值 ${n}`);
      assert(s.totalCombatWeight > s.hullWeight, '总重必须包含炮塔质量');
    }
  });

  it('炮位数量由底盘决定：装甲车/轻坦 1 位，中坦/重坦 2 位；空炮位不计质量、可保持合规', () => {
    const carOneSlot = createDefaultUnitBlueprint('armored-car');
    assert.equal(carOneSlot.slots.length, 1);

    const mt = createDefaultUnitBlueprint('medium-tank');
    assert.equal(mt.slots.length, 2);

    // 副炮位留空
    mt.slots[1].installed = false;
    const unitOneTur = assembleUnit(mt);
    assert.equal(unitOneTur.compatible, true);
    assert.equal(unitOneTur.summary.mountedCount, 1);
    assert.equal(unitOneTur.slots[1].installed, false);
    assert.equal(unitOneTur.slots[1].turretMass, 0);
    assert.equal(unitOneTur.slots[1].firepower, null);

    // 两个炮位都空置时，整车总重等于裸底盘 + 装甲重
    mt.slots[0].installed = false;
    const unitZeroTur = assembleUnit(mt);
    assert.equal(unitZeroTur.summary.mountedCount, 0);
    assert.equal(unitZeroTur.summary.totalTurretMass, 0);
    assert.ok(Math.abs(unitZeroTur.summary.totalCombatWeight - unitZeroTur.summary.hullWeight) < 1e-9);

    // 空载底盘指标与直接调用底盘公式完全一致（不多算也不少算质量）
    const directMaxSpeed = maxSpeed(mt.coreSpec, unitZeroTur.summary.hullWeight, { profile: mt.profile });
    assert(Math.abs(unitZeroTur.summary.maxSpeed - directMaxSpeed) < 1e-12);
  });
});

describe('2. 组装取决于玩家本人：自由搭配与违规预览', () => {
  it('允许跨级/跨类型自由搭配（小车扛标准炮、重坦装纯机枪），沙盒滑条改动仍可预览但不再合规', () => {
    const bp = createDefaultUnitBlueprint('light-tank', '我的小车大炮');
    bp.coreSpec = CORE_POWER_PEAKS[0].x; // 故意选装甲车峰核心
    bp.slots = [createSlotAssembly('standard-cannon')];

    const unit = assembleUnit(bp);
    assert.equal(unit.compatible, true, '轻坦 7t 上限装标准炮塔应兼容（所有武器与底盘自由搭配）');
    assert.equal(unit.blueprint.name, '我的小车大炮');
    assert.equal(unit.blueprint.coreSpec, CORE_POWER_PEAKS[0].x);
    assert.equal(unit.slots[0].turretMass, 1 + WEAPON_CATALOG['standard-cannon'].mass);
    assert(unit.slots[0].firepower, '必须带标准炮火力');

    // 沙盒自由滑条（倾角 30° / 额外配重 / 方向机倍率）保留预览与试驾，但会明确标为违规、不能进入对战
    bp.armorSlopeDeg = 30;
    bp.slots = [createSlotAssembly('standard-cannon', { extraMass: 1.5, traverseFactor: 1.3 })];
    const sandbox = assembleUnit(bp);
    assert.equal(sandbox.compatible, false);
    const sandboxCodes = new Set(sandbox.issues.map((i) => i.code));
    assert(sandboxCodes.has('ARMOR_LIMIT_EXCEEDED'), '倾角超过 25° 应报装甲超限');
    assert(sandboxCodes.has('SLOT_TUNING_OVERRIDE'), '配重 / 方向机倍率改动应报炮塔微调违规');
    assert.equal(sandbox.slots[0].turretMass, 1 + WEAPON_CATALOG['standard-cannon'].mass + 1.5, '违规时仍保留玩家配重预览');
  });

  it('违规搭配（超重 / 座圈不符 / 超位强塞）不抛错、不删配置，返回完整预览与明确错误码', () => {
    // 装甲车 1 炮位、上限 3.5t：硬塞 2 个重炮塔
    const bp = createDefaultUnitBlueprint('armored-car');
    bp.slots = [
      createSlotAssembly('heavy-cannon'),
      createSlotAssembly('standard-cannon'),
      createSlotAssembly('machine-gun'),
    ];
    const unit = assembleUnit(bp);

    assert.equal(unit.compatible, false);
    assert.equal(unit.blueprint.slots.length, 3, '玩家多塞的选择必须保留在蓝图里，不能被偷偷删掉');
    const codes = new Set(unit.issues.map((i) => i.code));
    assert(codes.has('TOO_MANY_TURRETS'), '应报超位错误');
    assert(codes.has('TURRET_MASS_EXCEEDED'), '重炮塔 6.5t 超 3.5t 上限应报超重');

    // 违规时仍完整计算预览指标（所有炮塔质量都压上去）
    const expectedMassSum = unit.slots.reduce((s, x) => s + x.turretMass, 0);
    assert(Math.abs(unit.summary.totalTurretMass - expectedMassSum) < 1e-9);
    assert(Number.isFinite(unit.summary.maxSpeed) && unit.summary.maxSpeed >= 0);
    assert(unit.slots.length === 3);

    // 座圈不匹配：指定底盘为 light-ring，炮塔为 heavy-ring
    bp.slots = [createSlotAssembly('machine-gun', { mountType: 'heavy-ring' })];
    bp.mountType = 'light-ring';
    const seatUnit = assembleUnit(bp);
    assert.equal(seatUnit.compatible, false);
    assert.equal(seatUnit.mountable, false);
    assert(seatUnit.issues.some((i) => i.code === 'MOUNT_TYPE_MISMATCH'));
  });

  it('玩家可以把违规配置存进机库再读回，选择原样保留', () => {
    const store = new UnitLibrary({ storage: makeMemoryStorage(), seedStarters: false });
    const weird = createDefaultUnitBlueprint('armored-car', '超位实验车');
    weird.slots = [
      createSlotAssembly('heavy-cannon'),
      createSlotAssembly('heavy-cannon'),
    ];
    const saved = store.save(weird);
    const loaded = store.get(saved.id);
    assert(loaded);
    assert.equal(loaded.slots.length, 2);
    assert.equal(loaded.slots[1].weaponId, 'heavy-cannon');
    const unit = assembleUnit(loaded);
    assert.equal(unit.compatible, false);
    assert(unit.slots[1].overflow, '重读组装后仍能识别出第 2 个槽是超位');
  });
});

describe('3. 桥接物理耦合一致性（质量、压重、功率分配、防御倾角）', () => {
  it('底盘机动与直接在“底盘总重 = 裸重 + 装甲重 + 全部炮塔重”下调用底盘公式完全一致', () => {
    for (const profile of ALL_PROFILES) {
      const bp = createDefaultUnitBlueprint(profile);
      const unit = assembleUnit(bp);
      const opts = { profile };
      const m = unit.summary.totalCombatWeight;
      assert(Math.abs(unit.summary.maxSpeed - maxSpeed(bp.coreSpec, m, opts)) < 1e-12);
      assert(Math.abs(unit.summary.launchAcceleration - launchAcceleration(bp.coreSpec, m, opts)) < 1e-12);
      assert(Math.abs(unit.summary.maxTurnSpeed - maxTurnSpeed(bp.coreSpec, m, opts)) < 1e-12);
    }
  });

  it('炮塔越重整车越慢：1 个炮塔比空车慢，2 个炮塔比 1 个炮塔更慢（单调压重）', () => {
    const emptyBp = createDefaultUnitBlueprint('medium-tank');
    emptyBp.slots.forEach((s) => { s.installed = false; });
    const oneBp: UnitBlueprint = JSON.parse(JSON.stringify(emptyBp));
    oneBp.slots[0] = createSlotAssembly('standard-cannon');
    const twoBp: UnitBlueprint = JSON.parse(JSON.stringify(emptyBp));
    twoBp.slots[0] = createSlotAssembly('standard-cannon');
    twoBp.slots[1] = createSlotAssembly('standard-cannon');

    const u0 = assembleUnit(emptyBp).summary;
    const u1 = assembleUnit(oneBp).summary;
    const u2 = assembleUnit(twoBp).summary;

    assert(u0.maxSpeed > u1.maxSpeed && u1.maxSpeed > u2.maxSpeed);
    assert(u0.launchAcceleration > u1.launchAcceleration && u1.launchAcceleration > u2.launchAcceleration);
    assert(u0.maxTurnSpeed > u1.maxTurnSpeed && u1.maxTurnSpeed > u2.maxTurnSpeed);
    assert(Math.abs((u2.totalCombatWeight - u0.totalCombatWeight) - 2 * (u1.totalCombatWeight - u0.totalCombatWeight)) < 1e-9);
  });

  it('炮塔功率分配只改炮塔转速，不碰底盘速度；配重质量影响底盘也影响炮塔惯量', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    const low = assembleUnit({ ...bp, turretPowerShare: 0.4 });
    const high = assembleUnit({ ...bp, turretPowerShare: 1.2 });

    assert(Math.abs(low.summary.maxSpeed - high.summary.maxSpeed) < 1e-12, '功率分配比例不应改变底盘极速');
    assert(Math.abs(low.summary.launchAcceleration - high.summary.launchAcceleration) < 1e-12);
    assert(high.slots[0].maxTurnSpeed > low.slots[0].maxTurnSpeed, '分配更多功率炮塔转得更快');

    // 同底盘核心下，惯量倍率变大只降低炮塔转向速度，不降低底盘速度
    const heavyInertiaBp = JSON.parse(JSON.stringify(bp)) as UnitBlueprint;
    heavyInertiaBp.slots[0].inertiaScale = 3;
    const heavyInertia = assembleUnit(heavyInertiaBp);
    assert(Math.abs(heavyInertia.summary.maxSpeed - assembleUnit(bp).summary.maxSpeed) < 1e-12);
    assert(heavyInertia.slots[0].maxTurnSpeed < assembleUnit(bp).slots[0].maxTurnSpeed);
  });

  it('装甲倾角只提升正面等效防御，不增加装甲重量与整车重量', () => {
    const bp0 = createDefaultUnitBlueprint('heavy-tank');
    bp0.armorSlopeDeg = 0;
    const bp60: UnitBlueprint = { ...bp0, armorSlopeDeg: 60 };
    const u0 = assembleUnit(bp0);
    const u60 = assembleUnit(bp60);
    assert(Math.abs(u60.summary.armorWeight - u0.summary.armorWeight) < 1e-12);
    assert(Math.abs(u60.summary.totalCombatWeight - u0.summary.totalCombatWeight) < 1e-12);
    assert(Math.abs(u60.summary.frontDefense - 2 * u0.summary.frontDefense) < 1e-9, '60°倾角等效厚度翻倍');
  });
});

describe('4. 武器挂载与直线无反弹弹道验证', () => {
  it('四种武器装进炮塔位后火力指标与武器目录一致，汇总 DPS 与齐射伤害精确相加', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    bp.slots = [createSlotAssembly('heavy-cannon'), createSlotAssembly('machine-gun')];
    const unit = assembleUnit(bp);

    const heavy = WEAPON_CATALOG['heavy-cannon'];
    const mg = WEAPON_CATALOG['machine-gun'];
    assert(unit.slots[0].firepower && unit.slots[1].firepower);
    assert.equal(unit.slots[0].firepower?.damagePerShot, heavy.damage);
    assert.equal(unit.slots[0].firepower?.penetration, heavy.penetration);
    assert.equal(unit.slots[1].firepower?.muzzleVelocity, mg.muzzleVelocity);

    assert(Math.abs(unit.summary.totalSustainedDps - (unit.slots[0].firepower!.sustainedDps + unit.slots[1].firepower!.sustainedDps)) < 1e-9);
    assert(Math.abs(unit.summary.totalAlphaDamage - (heavy.damage + mg.damage)) < 1e-9);

    // 副炮改为纯炮塔（不装武器）后，火力合计只剩主炮
    bp.slots[1].weaponId = null;
    const noSubGun = assembleUnit(bp);
    assert.equal(noSubGun.slots[1].firepower, null);
    assert(noSubGun.slots[1].turretMass > 0, '空炮塔本身仍有质量');
    assert.equal(noSubGun.summary.totalAlphaDamage, heavy.damage);
    assert.equal(noSubGun.evaluateSlotFire(1, 100), null);
  });

  it('evaluateSlotFire 与武器公式一致；子弹全程匀速直线、碰不到目标也绝不反弹增速', () => {
    for (const weaponId of WEAPON_ORDER) {
      const bp = createDefaultUnitBlueprint('light-tank');
      bp.slots = [createSlotAssembly(weaponId)];
      const unit = assembleUnit(bp);
      const w = WEAPON_CATALOG[weaponId];
      const maxD = maxFlightDistance(w);

      for (const d of [0, 5, w.effectiveRange, maxD]) {
        const got = unit.evaluateSlotFire(0, 120, d);
        const expected = evaluateHit(w, 120, { distance: d });
        assert(got);
        assert.equal(got.velocity, w.muzzleVelocity, '直线弹道弹速必须恒定');
        assert(Math.abs(got.damage - expected.damage) < 1e-12);
        assert(Math.abs(got.penetration - expected.penetration) < 1e-12);
      }

      // 超出寿命射程立即失效
      const expired = unit.evaluateSlotFire(0, 50, maxD + 1);
      assert(expired && !expired.active && expired.damage === 0);
    }
  });
});

describe('5. 蓝图解析、容错与数值边界安全', () => {
  it('JSON 往返后组装结果完全一致', () => {
    const starter = createStarterBlueprints()[2];
    const roundTripped = parseUnitBlueprint(JSON.parse(JSON.stringify(starter)));
    const u1 = assembleUnit(starter);
    const u2 = assembleUnit(roundTripped);
    assert.deepEqual(u2.summary, u1.summary);
  });

  it('非法 JSON 结构抛出明确错误，不产生 NaN 单位', () => {
    assert.throws(() => parseUnitBlueprint(null));
    assert.throws(() => parseUnitBlueprint([]));
    assert.throws(() => parseUnitBlueprint({ profile: 'spaceship', slots: [] }));
    assert.throws(() => parseUnitBlueprint({ profile: 'medium-tank' }));
    assert.throws(() =>
      parseUnitBlueprint({
        profile: 'medium-tank',
        slots: [{ weaponId: 'plasma-gun' }],
      }),
    );
  });

  it('极端负值与超长槽位被安全截断或规范化，绝不出现负质量或 NaN', () => {
    const bp = createDefaultUnitBlueprint('medium-tank');
    const hostile = normalizeUnitBlueprint({
      ...bp,
      coreSpec: 5,
      armorThickness: -50,
      baseWeight: -10,
      armorSlopeDeg: 120,
      slots: [createSlotAssembly('machine-gun', { baseMass: 0.2, extraMass: -999 })],
    });
    assert.equal(hostile.coreSpec, 1);
    assert.equal(hostile.armorThickness, 0);
    assert.equal(hostile.baseWeight, 0);
    assert.equal(hostile.armorSlopeDeg, 60);
    assert(hostile.slots.length >= 2, '少于原生位数时自动补空槽');

    const unit = assembleUnit(hostile);
    assert(unit.slots[0].turretMass >= 0, '炮塔质量不得为负');
    for (const v of Object.values(unit.summary)) {
      if (typeof v === 'number') assert(Number.isFinite(v), `summary 出现非有限数值 ${v}`);
    }
  });
});

describe('6. 玩家机库 UnitLibrary（多单位存取、防覆盖、导入导出、持久化）', () => {
  it('save 原位更新同 id，create 永远新建，副本与原单位互不影响', () => {
    const store = new UnitLibrary({ storage: makeMemoryStorage(), seedStarters: false });
    const a = store.create(createDefaultUnitBlueprint('light-tank', '轻甲一号'));
    const b = store.create(createDefaultUnitBlueprint('light-tank', '轻甲一号'));
    assert.notEqual(a.id, b.id, '同名创建必须分配不同 id');
    assert.equal(store.list().length, 2);

    // 外部修改返回对象不能污染库内部
    a.name = '外部乱改的名字';
    assert.equal(store.get(a.id)?.name, '轻甲一号');

    const savedA = store.save({ ...store.get(a.id)!, name: '轻甲一号改', armorThickness: 95 });
    assert.equal(savedA.id, a.id);
    assert.equal(store.list().length, 2, '同 id save 不应新增条目');
    assert.equal(store.get(a.id)?.armorThickness, 95);

    const dup = store.duplicate(a.id);
    assert(dup && dup.id !== a.id && dup.name.includes('副本'));
    assert.equal(store.list().length, 3);

    assert.equal(store.remove(a.id), true);
    assert.equal(store.get(a.id), null);
    assert.equal(store.get(b.id)?.name, '轻甲一号', '删除一个不应影响其他单位');
  });

  it('localStorage 持久化可跨实例恢复，损坏存储时安全回退不崩溃', () => {
    const storage = makeMemoryStorage();
    const s1 = new UnitLibrary({ storage, seedStarters: false });
    const saved = s1.create(createDefaultUnitBlueprint('heavy-tank', '我的重坦'));
    s1.create(createDefaultUnitBlueprint('armored-car', '我的装甲车'));

    const s2 = new UnitLibrary({ storage, seedStarters: false });
    assert.equal(s2.list().length, 2);
    assert.equal(s2.get(saved.id)?.name, '我的重坦');

    const badStorage = makeMemoryStorage({ 'tank.playerUnits.v1': '{broken json' });
    assert.doesNotThrow(() => new UnitLibrary({ storage: badStorage, seedStarters: false }));
  });

  it('导出/导入机库 JSON 不丢单位；merge 遇同 id 保留双方，绝不覆盖已有作品', () => {
    const storage1 = makeMemoryStorage();
    const src = new UnitLibrary({ storage: storage1, seedStarters: true });
    const before = src.list();
    const exported = src.exportAllJson();

    const dest = new UnitLibrary({ storage: makeMemoryStorage(), seedStarters: false });
    const res = dest.importJson(exported, 'merge');
    assert.equal(res.imported, before.length);
    assert.equal(res.skipped, 0);
    assert.equal(dest.list().length, before.length);

    // 再次 merge 同一文件：原单位保持不变，新导入的自动换新 id 并存
    dest.importJson(exported, 'merge');
    assert.equal(dest.list().length, before.length * 2);
    for (const orig of before) {
      assert.deepEqual(dest.get(orig.id), orig, '原有机库单位不得被导入覆盖');
    }

    // replace 模式清空后替换
    const onlyOne = dest.importJson(JSON.stringify(createDefaultUnitBlueprint('light-tank', '唯一单位')), 'replace');
    assert.equal(onlyOne.imported, 1);
    assert.equal(dest.list().length, 1);
  });

  it('坏 JSON 与混入坏条目的批量导入不会清空已有单位', () => {
    const store = new UnitLibrary({ storage: makeMemoryStorage(), seedStarters: true });
    const beforeCount = store.list().length;

    const bad = store.importJson('not-json', 'replace');
    assert.equal(bad.imported, 0);
    assert(bad.errors.length > 0);
    assert.equal(store.list().length, beforeCount, '坏 JSON 即使 replace 也不能清空机库');

    const mixed = JSON.stringify([
      createDefaultUnitBlueprint('light-tank'),
      { profile: 'invalid-tank', slots: [] },
      createDefaultUnitBlueprint('armored-car'),
    ]);
    const res = store.importJson(mixed, 'merge');
    assert.equal(res.imported, 2);
    assert.equal(res.skipped, 1);
    assert.equal(store.list().length, beforeCount + 2);
  });
});

describe('7. 架构边界与“无墙壁反弹”守护测试', () => {
  const root = process.cwd();

  it('底盘与炮台目录保持隔离，互不越界 import', () => {
    const readSrc = (rel: string) => stripComments(fs.readFileSync(path.join(root, rel), 'utf8'));
    const importsOf = (code: string) =>
      [...code.matchAll(/(?:from\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map((m) => m[1]);

    for (const f of fs.readdirSync(path.join(root, 'src/turret')).filter((x) => x.endsWith('.ts'))) {
      for (const spec of importsOf(readSrc(`src/turret/${f}`))) {
        assert(!spec.includes('chassis') && !spec.includes('bridge'), `src/turret/${f} 越界引用 ${spec}`);
      }
    }
    for (const f of ['corePower.ts', 'armor.ts', 'mobility.ts', 'mount.ts']) {
      for (const spec of importsOf(readSrc(`src/chassis/${f}`))) {
        assert(!spec.includes('turret') && !spec.includes('weapons') && !spec.includes('bridge'), `src/chassis/${f} 越界引用 ${spec}`);
      }
    }
  });

  it('武器模块零外部依赖且不存在任何墙壁反弹逻辑', () => {
    const wDir = path.join(root, 'src/weapons');
    for (const f of fs.readdirSync(wDir).filter((x) => x.endsWith('.ts'))) {
      const code = stripComments(fs.readFileSync(path.join(wDir, f), 'utf8'));
      assert(!/bounce|ricochet/i.test(code), `src/weapons/${f} 残留反弹标识符`);
      for (const m of code.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
        assert(m[1].startsWith('./'), `src/weapons/${f} 不应外部 import ${m[1]}`);
      }
    }
    for (const w of Object.values(WEAPON_CATALOG)) {
      assert(!('maxBounces' in w) && !('bounceRetention' in w));
    }
  });

  it('纯组装层在无 DOM 的 Node 环境可直接运行', () => {
    assert.equal(typeof globalThis.document, 'undefined');
    const unit = assembleUnit(createDefaultUnitBlueprint('medium-tank'));
    assert(unit.summary.totalCombatWeight > 0);
  });
});

describe('8. 对战合法性规则（自由滑条与违规挂载禁止入场）', () => {
  it('默认出厂蓝图全部合规；每条违规规则都会产生明确错误码并使 compatible=false', () => {
    for (const p of ALL_PROFILES) {
      assert.equal(assembleUnit(createDefaultUnitBlueprint(p)).compatible, true, `${p} 默认蓝图应合规`);
    }
    const base = createDefaultUnitBlueprint('medium-tank');
    const codes = (bp: UnitBlueprint): string[] => validateBlueprintRules(bp).map((i) => i.code);

    // 裸自重偏离底盘预设
    assert(codes({ ...base, baseWeight: 1 }).includes('BASE_WEIGHT_OFF_PRESET'));
    assert.equal(assembleUnit({ ...base, baseWeight: 1 }).compatible, false);
    // 装甲厚度超过该底盘上限（中坦 130mm）
    assert(codes({ ...base, armorThickness: 160 }).includes('ARMOR_LIMIT_EXCEEDED'));
    assert.equal(codes({ ...base, armorThickness: 130 }).length, 0, '恰好等于上限应合规');
    // 倾角超过 25°
    assert(codes({ ...base, armorSlopeDeg: 60 }).includes('ARMOR_LIMIT_EXCEEDED'));
    assert.equal(codes({ ...base, armorSlopeDeg: 25 }).length, 0, '25° 应合规');
    // 火力控制四参数被覆盖（0.1s 极限射速）
    const fcOverride = createDefaultUnitBlueprint('medium-tank');
    fcOverride.slots = [createSlotAssembly('standard-cannon', { fireInterval: 0.1, reloadTime: 0.1 })];
    assert(codes(fcOverride).includes('FIRE_CONTROL_OVERRIDE'));
    assert.equal(assembleUnit(fcOverride).compatible, false);
    // 炮塔微调（全局转速倍率 / 功率分配 / 负配重 / 方向机倍率）
    assert(codes({ ...base, turretSpeedScale: 2 }).includes('SLOT_TUNING_OVERRIDE'));
    assert(codes({ ...base, turretPowerShare: 0.5 }).includes('SLOT_TUNING_OVERRIDE'));
    const tuning = createDefaultUnitBlueprint('medium-tank');
    tuning.slots = [createSlotAssembly('standard-cannon', { extraMass: -2, traverseFactor: 1.5 })];
    assert(codes(tuning).includes('SLOT_TUNING_OVERRIDE'));
    assert.equal(assembleUnit(tuning).compatible, false);
    // 副武器机制恢复：副炮位可自由选择任意符合小座圈承载上限的武器（双标准炮中坦合法）
    const dualStd = createDefaultUnitBlueprint('medium-tank');
    dualStd.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('standard-cannon')];
    assert.equal(codes(dualStd).length, 0, '副炮位标准炮不应再产生规则错误');
    assert.equal(assembleUnit(dualStd).compatible, true, '双标准炮中坦应可入场');
    const legalSecond = createDefaultUnitBlueprint('medium-tank');
    legalSecond.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('light-cannon')];
    assert.equal(assembleUnit(legalSecond).compatible, true, '副炮位轻炮应合规');
    // 小座圈承载仍是物理限制：中坦副炮位上限 4.5t，重炮 6.5t 装不下
    const heavySub = createDefaultUnitBlueprint('medium-tank');
    heavySub.slots = [createSlotAssembly('standard-cannon'), createSlotAssembly('heavy-cannon')];
    assert.equal(assembleUnit(heavySub).compatible, false, '超出小座圈承载仍应被拒绝');
    assert(
      assembleUnit(heavySub).issues.some((i) => i.code === 'TURRET_MASS_EXCEEDED'),
      '超重应由 TURRET_MASS_EXCEEDED 桥接问题拒绝',
    );
  });
});
