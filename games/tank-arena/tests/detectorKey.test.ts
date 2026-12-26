/**
 * 探测器按键系统与冷却（按下去才能探测）测试
 *
 * 验证目标：
 * 1. 按键特异性：默认 'KeyF'（不与既有按键冲突）；红外按住最长 2.0s / 冷却 3.0s（循环 5.0s，占空比 40.0%）；
 *    雷达按住最长 2.5s / 冷却 4.5s（循环 7.0s，占空比 35.7%，刚好拿满 3 圈圆波）；雷达占空比低于红外；
 * 2. 待机不探测：不按键（或 dt ≤ 0）时不扫描、无接触、无光束 / 圆波；
 * 3. 按下沿激活：按住才探测，红外扫掠相位归零、雷达激活瞬间发第一圈圆波；帧输出 phase / activeLeft / cooldownLeft；
 * 4. 按住到点自动停止并进入冷却；松开立即停止并进入冷却（冷却从停止时刻起算）；
 * 5. 冷却期间按键无效；按住穿过冷却不会自动触发（必须松开再按出现新的按下沿）；
 * 6. 停止后已有接触按记忆时间自然过期（红外 0.5s / 雷达 2.0s），冷却期间不刷新；
 * 7. 点按 vs 按住：点按更快恢复可用（红外 3s 后 / 雷达 4.5s 后），按住吃满单次信息但下次可用更晚（5s / 7s）；
 * 8. 被打掉与按键叠加：按键完全失效、状态归 ready、无冷却；
 * 9. 自定义按键 / 持续 / 冷却特异性：resolveDetectorSpec 清洗、normalizeDetectorSpecifics / JSON 往返保留。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DETECTOR_DEFAULT_KEY_BINDING,
  DETECTOR_PRESETS,
  INFRARED_DETECTOR_SPEC,
  RADAR_DETECTOR_SPEC,
  applyWeaponHitToDetector,
  createDetectorState,
  resolveDetectorSpec,
  stepDetector,
  type DetectorPlatform,
  type DetectorTarget,
} from '../src/turret';
import {
  createDefaultUnitBlueprint,
  normalizeDetectorSpecifics,
  parseUnitBlueprint,
  type UnitBlueprint,
} from '../src/unit';
import { WEAPON_CATALOG } from '../src/weapons/catalog';

import { near } from './helpers/common';

const IR = INFRARED_DETECTOR_SPEC;
const RADAR = RADAR_DETECTOR_SPEC;
const STANDARD = WEAPON_CATALOG['standard-cannon'];
const DT = 1 / 60;

function makePlatform(overrides: Partial<DetectorPlatform> = {}): DetectorPlatform {
  return { x: 100, y: 100, angle: 0, ownerSide: 'player', ...overrides };
}

function makeTarget(overrides: Partial<DetectorTarget> & { id: string; x: number; y: number }): DetectorTarget {
  return { side: 'enemy', heading: 0, alive: true, ...overrides };
}

const target = makeTarget({ id: 'e', x: 150, y: 100 }); // 正前方 50 格：红外扇区与雷达 60 格内

/* ───────────────────────── 1. 按键特异性与平衡标定 ───────────────────────── */

describe('1. 按键特异性与冷却平衡标定', () => {
  it('默认按键 KeyF 不与既有按键冲突；红外 2.0s / 3.0s（40.0%），雷达 2.5s / 4.5s（35.7%）', () => {
    assert.equal(DETECTOR_DEFAULT_KEY_BINDING, 'KeyF');
    assert.equal(IR.keyBinding, 'KeyF');
    assert.equal(RADAR.keyBinding, 'KeyF');
    assert.equal(IR.maxActiveTime, 2.0);
    assert.equal(IR.cooldown, 3.0);
    assert.equal(RADAR.maxActiveTime, 2.5);
    assert.equal(RADAR.cooldown, 4.5);

    // 不与既有 GameApp 键位（WASD / 方向键、Space 开火、R 重置、P 暂停）冲突
    const reserved = ['Space', 'KeyR', 'KeyP', 'KeyW', 'KeyA', 'KeyS', 'KeyD'];
    for (const key of reserved) assert.notEqual(IR.keyBinding, key);

    const irUptime = IR.maxActiveTime / (IR.maxActiveTime + IR.cooldown);
    const radarUptime = RADAR.maxActiveTime / (RADAR.maxActiveTime + RADAR.cooldown);
    near(irUptime, 0.4, 1e-12, '红外最大占空比 40.0%');
    near(radarUptime, 2.5 / 7.0, 1e-12, '雷达最大占空比 35.7%');
    assert.ok(irUptime <= 0.4 && radarUptime <= 0.4, '两者最大占空比都不超过 40%');
    assert.ok(radarUptime < irUptime, '雷达信息更泛用（全向 + IFF + 穿植被），占空比压得比红外更低');
    assert.ok(IR.maxActiveTime + IR.cooldown < RADAR.maxActiveTime + RADAR.cooldown, '红外循环 5.0s < 雷达循环 7.0s');
    assert.ok(RADAR.maxActiveTime >= RADAR.pulseInterval * 2, '雷达按住 2.5s 刚好拿满 3 圈圆波（0 / 1.0 / 2.0s）');
    assert.ok(IR.maxActiveTime < RADAR.maxActiveTime && IR.cooldown < RADAR.cooldown);
  });

  it('resolveDetectorSpec：按键 / 持续 / 冷却缺省回退基准，自定义值生效，非法值清洗（下限 / 下限 0.05s / 空按键回退）', () => {
    const ir = resolveDetectorSpec({ id: 'ir', kind: 'infrared' });
    assert.equal(ir.keyBinding, 'KeyF');
    assert.equal(ir.maxActiveTime, 2.0);
    assert.equal(ir.cooldown, 3.0);
    const radar = resolveDetectorSpec({ id: 'rd', kind: 'radar' });
    assert.equal(radar.keyBinding, 'KeyF');
    assert.equal(radar.maxActiveTime, 2.5);
    assert.equal(radar.cooldown, 4.5);

    const custom = resolveDetectorSpec({
      id: 'quick-ir',
      kind: 'infrared',
      keyBinding: 'KeyE',
      maxActiveTime: 1.0,
      cooldown: 2.0,
    });
    assert.equal(custom.keyBinding, 'KeyE');
    assert.equal(custom.maxActiveTime, 1.0);
    assert.equal(custom.cooldown, 2.0);

    const dirty = resolveDetectorSpec({
      id: 'dirty',
      kind: 'infrared',
      keyBinding: '',
      maxActiveTime: -5,
      cooldown: -1,
    });
    assert.equal(dirty.keyBinding, 'KeyF', '空按键回退默认 KeyF');
    assert.equal(dirty.maxActiveTime, 0.05, '最长持续探测时间下限 0.05s');
    assert.equal(dirty.cooldown, 0, '负冷却截断为 0');

    const zeroActive = resolveDetectorSpec({ id: 'zero', kind: 'radar', maxActiveTime: 0, cooldown: Number.NaN });
    assert.equal(zeroActive.maxActiveTime, 0.05);
    assert.equal(zeroActive.cooldown, RADAR.cooldown, 'NaN 冷却回退基准');

    // 预设同样携带按键 / 持续 / 冷却
    assert.equal(DETECTOR_PRESETS['infrared-standard']?.keyBinding, 'KeyF');
    assert.equal(DETECTOR_PRESETS['infrared-standard']?.maxActiveTime, 2.0);
    assert.equal(DETECTOR_PRESETS['infrared-standard']?.cooldown, 3.0);
    assert.equal(DETECTOR_PRESETS['radar-standard']?.keyBinding, 'KeyF');
    assert.equal(DETECTOR_PRESETS['radar-standard']?.maxActiveTime, 2.5);
    assert.equal(DETECTOR_PRESETS['radar-standard']?.cooldown, 4.5);
  });

  it('单位蓝图规范化与 JSON 往返保留自定义按键 / 持续 / 冷却', () => {
    const bp = createDefaultUnitBlueprint('light-tank');
    const customBp: UnitBlueprint = {
      ...bp,
      detector: { id: 'ir-quick', kind: 'infrared', keyBinding: 'KeyE', maxActiveTime: 1.2, cooldown: 2.4 },
    };
    const roundTripped = parseUnitBlueprint(JSON.parse(JSON.stringify(customBp)));
    assert.equal(roundTripped.detector?.keyBinding, 'KeyE');
    assert.equal(roundTripped.detector?.maxActiveTime, 1.2);
    assert.equal(roundTripped.detector?.cooldown, 2.4);

    const normalized = normalizeDetectorSpecifics({ kind: 'radar', keyBinding: 'KeyG', maxActiveTime: 1.5, cooldown: 3.5 });
    assert.ok(normalized);
    assert.equal(normalized.keyBinding, 'KeyG');
    assert.equal(normalized.maxActiveTime, 1.5);
    assert.equal(normalized.cooldown, 3.5);
  });
});

/* ───────────────────────── 2. 待机与按下沿激活 ───────────────────────── */

describe('2. 待机不探测、按下沿激活', () => {
  it('不按键时不扫描：红外与雷达均无接触、无光束 / 圆波，phase = ready', () => {
    const platform = makePlatform();
    for (const spec of [IR, RADAR]) {
      const state = createDetectorState(spec);
      const frame = stepDetector(state, spec, platform, [target], null, 0.5);
      assert.equal(frame.contacts.length, 0);
      assert.equal(frame.beam, null);
      assert.equal(frame.wave, null);
      assert.equal(frame.phase, 'ready');
      assert.equal(frame.activeLeft, 0);
      assert.equal(frame.cooldownLeft, 0);
      near(frame.time, 0.5, 1e-12);

      const frame2 = stepDetector(state, spec, platform, [target], null, 0.5, false);
      assert.equal(frame2.contacts.length, 0);
      assert.equal(frame2.phase, 'ready');
    }
  });

  it('dt ≤ 0 不处理按键、不推进时钟：按住也不会激活', () => {
    const platform = makePlatform();
    const state = createDetectorState(IR);
    const frame = stepDetector(state, IR, platform, [target], null, 0, true);
    assert.equal(frame.phase, 'ready');
    assert.equal(frame.contacts.length, 0);
    assert.equal(frame.time, 0);
    assert.equal(state.keyHeld, false);
  });

  it('按下沿激活：红外扫掠相位归零并立即探测；雷达激活瞬间发射第一圈圆波；帧字段给出 active / activeLeft', () => {
    const platform = makePlatform();

    // 红外：先待机推进 1.0s（光束未扫），再按下
    const irState = createDetectorState(IR);
    stepDetector(irState, IR, platform, [target], null, 1.0, false);
    assert.equal(irState.phase, 'ready');
    const irFrame = stepDetector(irState, IR, platform, [target], null, DT, true);
    assert.equal(irFrame.phase, 'active');
    near(irFrame.activeLeft, IR.maxActiveTime - DT, 1e-12);
    assert.equal(irFrame.cooldownLeft, 0);
    assert.ok(irFrame.beam, '探测中应有光束');
    assert.equal(irFrame.wave, null);
    assert.equal(irFrame.contacts.length, 1);
    near(irFrame.time, 1.0 + DT, 1e-12);
    // 激活瞬间扫掠相位归零：本步相位 = 从 0 推进 DT 后的值
    const roundTrip = 4 * IR.range * ((IR.halfAngleDeg * Math.PI) / 180);
    near(irFrame.beam!.sweepPhase, ((DT * IR.sweepSpeed) / roundTrip) % 1, 1e-12, '激活时相位从 0 重新起扫');

    // 雷达：待机 1.0s 无任何脉冲，按下瞬间（t=1.0）发射第一圈圆波
    const radarState = createDetectorState(RADAR);
    const idle = stepDetector(radarState, RADAR, platform, [target], null, 1.0, false);
    assert.equal(idle.wave, null);
    assert.equal(radarState.pulseIndex, 0);
    const radarFrame = stepDetector(radarState, RADAR, platform, [target], null, DT, true);
    assert.equal(radarFrame.phase, 'active');
    near(radarFrame.activeLeft, RADAR.maxActiveTime - DT, 1e-12);
    assert.ok(radarFrame.wave, '探测中应有圆波');
    assert.equal(radarFrame.beam, null);
    assert.equal(radarFrame.wave!.pulseIndex, 1);
    near(radarFrame.wave!.emittedAt, 1.0, 1e-12, '激活瞬间立即发射第一圈圆波');
    assert.equal(radarFrame.contacts.length, 1);
    const c = radarFrame.contacts[0]!;
    assert.equal(c.kind, 'radar');
    near(c.detectedAt, 1.0 + 50 / RADAR.waveSpeed, 1e-12);
  });
});

/* ───────────────────────── 3. 按住到点 / 松开停止 / 冷却 ───────────────────────── */

describe('3. 按住到点自动停止、松开立即停止、冷却期间按键无效、需松开再按', () => {
  it('红外按住 2.0s 自动停止：第 120 步转入冷却 3.0s，接触停止刷新并在记忆期后过期', () => {
    const platform = makePlatform();
    const state = createDetectorState(IR);
    for (let i = 1; i <= 119; i += 1) {
      const frame = stepDetector(state, IR, platform, [target], null, DT, true);
      assert.equal(frame.phase, 'active', `第 ${i} 步应仍在探测中`);
      assert.ok(frame.beam);
      assert.equal(frame.contacts.length, 1);
    }
    const lastActive = stepDetector(state, IR, platform, [target], null, DT, true);
    assert.equal(lastActive.phase, 'cooldown', '按住满 2.0s 自动停止');
    assert.equal(lastActive.activeLeft, 0);
    near(lastActive.cooldownLeft, IR.cooldown, 1e-12);
    assert.equal(lastActive.beam, null, '冷却阶段不再显示光束');
    near(lastActive.time, 2.0, 1e-12);
    const frozen = lastActive.contacts[0]!;
    near(frozen.expiresAt, frozen.detectedAt + IR.contactHold, 1e-12);

    // 继续按住（冷却期间按键无效）：0.5s 后旧接触已过 0.5s 记忆期消失，冷却剩 2.5s
    const cooling = stepDetector(state, IR, platform, [target], null, 0.5, true);
    assert.equal(cooling.phase, 'cooldown');
    near(cooling.cooldownLeft, IR.cooldown - 0.5, 1e-12);
    assert.equal(cooling.contacts.length, 0, '停止探测后接触只保留记忆期 0.5s');
    assert.equal(cooling.beam, null);
  });

  it('雷达按住 2.5s 自动停止：共 3 圈圆波（0 / 1.0 / 2.0s），随后冷却 4.5s', () => {
    const platform = makePlatform();
    const state = createDetectorState(RADAR);
    const f1 = stepDetector(state, RADAR, platform, [target], null, 0.5, true);
    assert.equal(f1.wave?.pulseIndex, 1);
    near(f1.wave!.emittedAt, 0, 1e-12);
    const f2 = stepDetector(state, RADAR, platform, [target], null, 0.5, true);
    assert.equal(f2.wave?.pulseIndex, 2, '1.0s 发射第二圈');
    near(f2.wave!.emittedAt, 1.0, 1e-12);
    assert.equal(f2.contacts[0]?.kind === 'radar' ? f2.contacts[0].pulseIndex : -1, 1, '圆波刚发射尚未到达目标');
    const f3 = stepDetector(state, RADAR, platform, [target], null, 0.5, true);
    assert.equal(f3.contacts[0]?.kind === 'radar' ? f3.contacts[0].pulseIndex : -1, 2, '波前到达后刷新为第二圈');
    const f4 = stepDetector(state, RADAR, platform, [target], null, 0.5, true);
    assert.equal(f4.wave?.pulseIndex, 3, '2.0s 发射第三圈');
    near(f4.wave!.emittedAt, 2.0, 1e-12);
    const f5 = stepDetector(state, RADAR, platform, [target], null, 0.5, true);
    assert.equal(f5.phase, 'cooldown', '按住满 2.5s 自动停止');
    assert.equal(state.kind === 'radar' ? state.pulseIndex : -1, 3, '整轮激活共 3 圈圆波');
    near(f5.cooldownLeft, RADAR.cooldown, 1e-12);
    assert.equal(f5.wave, null);
    const c = f5.contacts[0]!;
    assert.equal(c.kind === 'radar' ? c.pulseIndex : -1, 3, '第三圈圆波在停止前已到达并刷新');
    near(c.detectedAt, 2.0 + 50 / RADAR.waveSpeed, 1e-12);
  });

  it('松开立即停止并进入冷却（冷却从松开时刻起算）；接触按记忆期自然过期', () => {
    const platform = makePlatform();

    // 红外：按住 0.5s（30 步）后松开
    const irState = createDetectorState(IR);
    for (let i = 0; i < 30; i += 1) stepDetector(irState, IR, platform, [target], null, DT, true);
    assert.equal(irState.phase, 'active');
    const released = stepDetector(irState, IR, platform, [target], null, DT, false);
    assert.equal(released.phase, 'cooldown', '松开当步即停止');
    assert.equal(released.beam, null);
    near(released.cooldownLeft, IR.cooldown - DT, 1e-12);
    near(released.time, 31 * DT, 1e-12);
    assert.equal(released.contacts.length, 1, '红外接触保留 0.5s 记忆');
    const lastDetected = released.contacts[0]!.detectedAt;
    assert.ok(lastDetected < 30 * DT + 1e-9, '松开后不再刷新接触');

    // 再走 0.5s：接触过期（最后一次刷新在松开前 ≤ 0.5s），冷却继续
    const later = stepDetector(irState, IR, platform, [target], null, 0.5, false);
    assert.equal(later.phase, 'cooldown');
    near(later.cooldownLeft, IR.cooldown - DT - 0.5, 1e-12);
    assert.equal(later.contacts.length, 0);

    // 雷达：按住 0.5s（1 圈）后松开 → 圆点在 2.0s 记忆期内保留，之后过期
    const radarState = createDetectorState(RADAR);
    const active = stepDetector(radarState, RADAR, platform, [target], null, 0.5, true);
    assert.equal(active.wave?.pulseIndex, 1);
    const radarReleased = stepDetector(radarState, RADAR, platform, [target], null, 0.1, false);
    assert.equal(radarReleased.phase, 'cooldown');
    near(radarReleased.cooldownLeft, RADAR.cooldown - 0.1, 1e-12);
    assert.equal(radarReleased.wave, null, '松开后不再有圆波');
    assert.equal(radarReleased.contacts.length, 1, '雷达接触保留 2.0s 记忆');
    assert.equal(radarState.kind === 'radar' ? radarState.pulseIndex : -1, 1, '松开后不再发射脉冲');

    const beforeExpire = stepDetector(radarState, RADAR, platform, [target], null, 1.3, false);
    assert.equal(beforeExpire.contacts.length, 1, '松开后 1.9s 仍在 2.0s 记忆期内');
    const afterExpire = stepDetector(radarState, RADAR, platform, [target], null, 0.2, false);
    assert.equal(afterExpire.contacts.length, 0, '超过 2.0s 记忆期后圆点消失');
  });

  it('冷却期间按键无效；按住穿过冷却不会自动触发，必须松开再按（新的按下沿）', () => {
    const platform = makePlatform();
    const state = createDetectorState(RADAR);

    // 点按 0.5s 后松开 → 冷却 4.5s
    stepDetector(state, RADAR, platform, [target], null, 0.5, true);
    const rel = stepDetector(state, RADAR, platform, [target], null, 0.1, false);
    assert.equal(rel.phase, 'cooldown');
    near(rel.cooldownLeft, 4.4, 1e-12);
    assert.equal(state.kind === 'radar' ? state.pulseIndex : -1, 1);

    // 冷却中按下并一直按住 2.0s：无效、不扫描、不发射圆波
    const pressedInCd = stepDetector(state, RADAR, platform, [target], null, 2.0, true);
    assert.equal(pressedInCd.phase, 'cooldown');
    near(pressedInCd.cooldownLeft, 2.4, 1e-12);
    assert.equal(pressedInCd.wave, null);
    assert.equal(pressedInCd.contacts.length, 0, '旧接触 2.0s 记忆期已过');
    assert.equal(state.kind === 'radar' ? state.pulseIndex : -1, 1, '冷却期间不发射脉冲');

    // 继续按住 2.4s：冷却归零回到 ready，但不会自动激活
    const ready = stepDetector(state, RADAR, platform, [target], null, 2.4, true);
    assert.equal(ready.phase, 'ready');
    assert.equal(ready.cooldownLeft, 0);
    assert.equal(ready.contacts.length, 0);
    assert.equal(state.kind === 'radar' ? state.pulseIndex : -1, 1);

    // 仍然按住（无新的按下沿）：不会激活
    const stillHeld = stepDetector(state, RADAR, platform, [target], null, DT, true);
    assert.equal(stillHeld.phase, 'ready');
    assert.equal(stillHeld.contacts.length, 0);
    assert.equal(stillHeld.wave, null);

    // 松开一步 → 再按（新的按下沿）→ 激活并立即发下一圈圆波
    const releasedStep = stepDetector(state, RADAR, platform, [target], null, DT, false);
    assert.equal(releasedStep.phase, 'ready');
    const repress = stepDetector(state, RADAR, platform, [target], null, DT, true);
    assert.equal(repress.phase, 'active');
    assert.ok(repress.wave);
    assert.equal(repress.wave!.pulseIndex, 2, '第二次激活重新立即发射一圈圆波');
    near(repress.wave!.emittedAt, 0.6 + 2.0 + 2.4 + 2 * DT, 1e-12);
    assert.equal(repress.contacts.length, 1);
  });

  it('红外重新激活：扫掠相位归零重新起扫，航迹号延续、首次发现时间保留（未过期时）', () => {
    const platform = makePlatform();
    const state = createDetectorState(IR);
    const first = stepDetector(state, IR, platform, [target], null, DT, true);
    const phase1 = first.beam!.sweepPhase;
    assert.ok(phase1 > 0);
    const trackId = first.contacts[0]!.trackId;
    const firstDetectedAt = first.contacts[0]!.firstDetectedAt;

    // 松开 → 冷却 3.0s → 重新按下
    stepDetector(state, IR, platform, [target], null, DT, false);
    const readyFrame = stepDetector(state, IR, platform, [target], null, IR.cooldown, false);
    assert.equal(readyFrame.phase, 'ready');
    const second = stepDetector(state, IR, platform, [target], null, DT, true);
    assert.equal(second.phase, 'active');
    near(second.beam!.sweepPhase, phase1, 1e-12, '重新激活时扫掠相位从 0 重新起扫');
    assert.equal(second.contacts.length, 1);
    // 第一次接触早已超过 0.5s 记忆期，重新激活会生成新航迹
    assert.notEqual(second.contacts[0]!.trackId, trackId);
    assert.ok(second.contacts[0]!.firstDetectedAt > firstDetectedAt);
  });

  it('点按 vs 按住：点按更快恢复可用，按住吃满单次信息但下次可用更晚（红外 3s/5s，雷达 4.5s/7s）', () => {
    const platform = makePlatform();

    // 红外点按 0.1s：3.0s 冷却后即可再点（总周期 3.1s）
    const tap = createDetectorState(IR);
    const tapFrame = stepDetector(tap, IR, platform, [target], null, 0.1, true);
    assert.equal(tapFrame.phase, 'active');
    assert.equal(tapFrame.contacts.length, 1, '光速扫掠下点按 0.1s 也足以扫完整个扇区');
    const tapCd = stepDetector(tap, IR, platform, [target], null, 0.1, false);
    assert.equal(tapCd.phase, 'cooldown');
    const tapReady = stepDetector(tap, IR, platform, [target], null, IR.cooldown, false);
    assert.equal(tapReady.phase, 'ready', '点按后 3.0s 冷却结束即可再次使用');
    near(tapReady.time, 0.1 + 0.1 + IR.cooldown, 1e-12);

    // 红外按住 2.0s：冷却 3.0s 后可用（总周期 5.0s）
    const hold = createDetectorState(IR);
    const holdFrame = stepDetector(hold, IR, platform, [target], null, IR.maxActiveTime, true);
    assert.equal(holdFrame.phase, 'cooldown');
    const holdReady = stepDetector(hold, IR, platform, [target], null, IR.cooldown, false);
    assert.equal(holdReady.phase, 'ready');
    near(holdReady.time, IR.maxActiveTime + IR.cooldown, 1e-12);

    // 雷达点按 0.1s：只拿 1 圈圆波，4.5s 后可再点；按住 2.5s：拿 3 圈圆波，但 7.0s 后才可再用
    const radarTap = createDetectorState(RADAR);
    stepDetector(radarTap, RADAR, platform, [target], null, 0.1, true);
    const radarTapCd = stepDetector(radarTap, RADAR, platform, [target], null, 0.1, false);
    assert.equal(radarTapCd.phase, 'cooldown');
    assert.equal(radarTap.kind === 'radar' ? radarTap.pulseIndex : -1, 1, '点按 0.1s 只拿 1 圈圆波');
    const radarTapReady = stepDetector(radarTap, RADAR, platform, [target], null, RADAR.cooldown, false);
    assert.equal(radarTapReady.phase, 'ready');
    near(radarTapReady.time, 0.1 + 0.1 + RADAR.cooldown, 1e-12);

    const radarHold = createDetectorState(RADAR);
    stepDetector(radarHold, RADAR, platform, [target], null, RADAR.maxActiveTime, true);
    assert.equal(radarHold.kind === 'radar' ? radarHold.pulseIndex : -1, 3, '按住 2.5s 拿满 3 圈');
    const radarHoldReady = stepDetector(radarHold, RADAR, platform, [target], null, RADAR.cooldown, false);
    assert.equal(radarHoldReady.phase, 'ready');
    near(radarHoldReady.time, RADAR.maxActiveTime + RADAR.cooldown, 1e-12);
    assert.ok(RADAR.maxActiveTime + RADAR.cooldown > IR.maxActiveTime + IR.cooldown);
  });

  it('自定义持续 / 冷却生效（1.0s / 2.0s）；冷却为 0 时停止后立刻回到 ready 但仍需新的按下沿', () => {
    const platform = makePlatform();
    const quick = resolveDetectorSpec({ id: 'quick', kind: 'infrared', keyBinding: 'KeyE', maxActiveTime: 1.0, cooldown: 2.0 });
    assert.equal(quick.keyBinding, 'KeyE');

    const state = createDetectorState(quick);
    const held = stepDetector(state, quick, platform, [target], null, 1.0, true);
    assert.equal(held.phase, 'cooldown', '按满 1.0s 自动停止');
    near(held.cooldownLeft, 2.0, 1e-12);
    const ready = stepDetector(state, quick, platform, [target], null, 2.0, false);
    assert.equal(ready.phase, 'ready');

    // 冷却为 0：到点直接 ready，不产生冷却期
    const noCd = resolveDetectorSpec({ id: 'no-cd', kind: 'infrared', maxActiveTime: 0.5, cooldown: 0 });
    const state2 = createDetectorState(noCd);
    const ended = stepDetector(state2, noCd, platform, [target], null, 0.5, true);
    assert.equal(ended.phase, 'ready', '冷却为 0 时停止即 ready');
    assert.equal(ended.cooldownLeft, 0);
    // 仍然按住（keyHeld 仍为 true）：没有新的按下沿，不会自动再次激活
    const stillHeld = stepDetector(state2, noCd, platform, [target], null, DT, true);
    assert.equal(stillHeld.phase, 'ready');
    assert.equal(stillHeld.beam, null);
    const afterRelease = stepDetector(state2, noCd, platform, [target], null, DT, false);
    assert.equal(afterRelease.phase, 'ready');
    const repress = stepDetector(state2, noCd, platform, [target], null, DT, true);
    assert.equal(repress.phase, 'active');
  });
});

/* ───────────────────────── 4. 与耐久 / 击毁叠加 ───────────────────────── */

describe('4. 按键系统与被打掉叠加', () => {
  it('激活中被标准炮打掉：立即停止探测、接触清空、phase 归 ready、无冷却；之后按键完全无效', () => {
    const platform = makePlatform();
    const state = createDetectorState(RADAR);
    const active = stepDetector(state, RADAR, platform, [target], null, 0.5, true);
    assert.equal(active.phase, 'active');
    assert.equal(active.contacts.length, 1);
    assert.ok(active.wave);

    const killed = applyWeaponHitToDetector(state, RADAR, STANDARD, 0);
    assert.equal(killed.destroyedNow, true);
    assert.equal(state.phase, 'ready');
    assert.equal(state.activeLeft, 0);
    assert.equal(state.cooldownLeft, 0);
    assert.equal(state.tracks.size, 0);

    // 按键无效：按住探测 / 松开 / 再按都不产生接触、光束或圆波
    const held = stepDetector(state, RADAR, platform, [target], null, 1.0, true);
    assert.equal(held.phase, 'ready');
    assert.equal(held.contacts.length, 0);
    assert.equal(held.beam, null);
    assert.equal(held.wave, null);
    near(held.time, 1.5, 1e-12);
    const released = stepDetector(state, RADAR, platform, [target], null, DT, false);
    assert.equal(released.phase, 'ready');
    const repress = stepDetector(state, RADAR, platform, [target], null, DT, true);
    assert.equal(repress.phase, 'ready');
    assert.equal(repress.contacts.length, 0);
    assert.equal(repress.wave, null);
  });

  it('冷却中被红外击毁同样归 ready、无冷却；被击毁后不再受按键状态影响', () => {
    const platform = makePlatform();
    const state = createDetectorState(IR);
    stepDetector(state, IR, platform, [target], null, 0.5, true);
    const cd = stepDetector(state, IR, platform, [target], null, 0.1, false);
    assert.equal(cd.phase, 'cooldown');
    assert.ok(cd.cooldownLeft > 0);

    applyWeaponHitToDetector(state, IR, STANDARD, 0);
    assert.equal(state.destroyed, true);
    assert.equal(state.phase, 'ready');
    assert.equal(state.cooldownLeft, 0);
    const frame = stepDetector(state, IR, platform, [target], null, DT, true);
    assert.equal(frame.phase, 'ready');
    assert.equal(frame.cooldownLeft, 0);
    assert.equal(frame.contacts.length, 0);
  });
});
