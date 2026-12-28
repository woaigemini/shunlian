import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  activeActionIds,
  createDefaultKeyBindings,
  findActiveConflicts,
  formatKeyCode,
  formatMouseButton,
  normalizeKeyBindings,
  parseKeyBindingProfile,
  parseKeyBindingsJson,
  rebindKey,
  resolveChassisIntent,
  resolveDetectorHeld,
  resolveDetectorVisionHeld,
  resolveFireHeld,
  resolveTurretKeyTurn,
  serializeKeyBindings,
  turretActionsForHull,
  type KeyBindings,
} from '../src/controlDebug/bindings';
import {
  createDefaultControlSettings,
  parseControlSettings,
  serializeControlSettings,
} from '../src/controlDebug/settings';
import {
  angleDifference,
  createVehicleSimState,
  degToRad,
  resolveCircleInArena,
  segmentCircleT,
  segmentRectT,
  stepVehicle,
  wrapAngle,
  type HullDynamics,
  type ReverseShiftFeel,
  type TurretSlotDynamics,
  type VehicleSimState,
} from '../src/controlDebug/vehicleSim';
import { assembleUnit, createDefaultUnitBlueprint } from '../src/unit/index';
import { DETECTOR_DEFAULT_KEY_BINDING } from '../src/turret/detector';

const BOUNDS = { minX: 0, maxX: 28, minY: 0, maxY: 18 };
const NO_WALLS: readonly { x: number; y: number; w: number; h: number }[] = [];

function realDynamics(profile: 'light-tank' | 'medium-tank' = 'light-tank') {
  const bp = createDefaultUnitBlueprint(profile);
  if (profile === 'medium-tank') bp.slots[1]!.installed = false;
  const u = assembleUnit(bp);
  const hull: HullDynamics = {
    maxSpeed: u.summary.maxSpeed,
    maxReverseSpeed: u.summary.maxSpeed * 0.65,
    launchAcceleration: u.summary.launchAcceleration,
    maxTurnSpeed: u.summary.maxTurnSpeed,
    maxTurnAcceleration: u.summary.maxTurnAcceleration,
    hullAccelerationAt: (v) => u.hullAccelerationAt(v),
    hullTurnAccelerationAt: (w) => u.hullTurnAccelerationAt(w),
  };
  const turrets: TurretSlotDynamics[] = u.slots
    .filter((s) => s.installed)
    .map((s) => ({
      index: s.index,
      maxTurnSpeed: s.maxTurnSpeed,
      maxTurnAcceleration: s.maxTurnAcceleration,
      turnAccelerationAt: (w) => u.turretTurnAccelerationAt(s.index, w),
    }));
  return { u, hull, turrets };
}

function runVehicle(opts: {
  state?: VehicleSimState;
  keys?: string[];
  bindings?: KeyBindings;
  hullMode?: 'wasd' | 'tracks';
  turretMode?: 'mouse' | 'keys';
  turretKeyTurn?: number;
  mouseAim?: { x: number; y: number } | null;
  seconds: number;
  profile?: 'light-tank' | 'medium-tank';
  trackGauge?: number;
}): VehicleSimState {
  const { hull, turrets } = realDynamics(opts.profile ?? 'light-tank');
  const state = opts.state ?? createVehicleSimState(5, 9, turrets.map((t) => t.index));
  const pressed = new Set(opts.keys ?? []);
  const bindings = opts.bindings ?? createDefaultKeyBindings();
  const dt = 1 / 60;
  const steps = Math.round(opts.seconds / dt);
  for (let i = 0; i < steps; i += 1) {
    stepVehicle(state, {
      dt,
      hullMode: opts.hullMode ?? 'wasd',
      turretMode: opts.turretMode ?? 'keys',
      hull,
      turretSlots: turrets,
      trackGauge: opts.trackGauge ?? 1.5,
      chassisIntent: resolveChassisIntent(pressed, bindings, opts.hullMode ?? 'wasd'),
      turretKeyTurn: opts.turretKeyTurn ?? resolveTurretKeyTurn(pressed, bindings, opts.hullMode ?? 'wasd'),
      mouseAim: opts.mouseAim ?? null,
      turretPivot: () => ({ x: state.x, y: state.y }),
      bounds: BOUNDS,
      obstacles: NO_WALLS,
      hullRadius: 0.8,
    });
  }
  return state;
}

describe('按键绑定与意图映射', () => {
  it('默认键位符合两套底盘方案与炮台双键方案（QE 配底盘1 / QA 配底盘2）', () => {
    const b = createDefaultKeyBindings();
    assert.equal(b.forward, 'KeyW');
    assert.equal(b.backward, 'KeyS');
    assert.equal(b.turnLeft, 'KeyA');
    assert.equal(b.turnRight, 'KeyD');
    assert.equal(b.leftForward, 'KeyW');
    assert.equal(b.rightForward, 'KeyE');
    assert.equal(b.leftBackward, 'KeyS');
    assert.equal(b.rightBackward, 'KeyD');
    assert.equal(b.turretLeft, 'KeyQ');
    assert.equal(b.turretRight, 'KeyE');
    assert.equal(b.turretLeftTracks, 'KeyQ');
    assert.equal(b.turretRightTracks, 'KeyA');
    assert.equal(b.fire, 'Space');
    assert.equal(b.detector, 'KeyF');
    assert.equal(b.detectorVision, 'KeyV');
    assert.equal(formatKeyCode('KeyF'), 'F');
    assert.equal(formatKeyCode('KeyW'), 'W');
    assert.equal(formatKeyCode('KeyQ'), 'Q');
    assert.equal(formatKeyCode('ArrowLeft'), '←');
    assert.equal(formatKeyCode(''), '未绑定');
  });

  it('默认按键在四种操作组合下均无冲突，且允许跨方案复用同一物理键', () => {
    const b = createDefaultKeyBindings();
    for (const hull of ['wasd', 'tracks'] as const) {
      for (const turret of ['mouse', 'keys'] as const) {
        assert.deepEqual(findActiveConflicts(b, hull, turret), [], `${hull}+${turret} 不应有冲突`);
      }
    }
    // 底盘1 + 炮台2：W/S/A/D + Q/E + 空格 + 探测器 F
    assert.deepEqual(
      activeActionIds('wasd', 'keys').map((id) => b[id]),
      ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'KeyF'],
    );
    // 底盘2 + 炮台2：W/S/E/D + Q/A + 空格 + 探测器 F
    assert.deepEqual(
      activeActionIds('tracks', 'keys').map((id) => b[id]),
      ['KeyW', 'KeyS', 'KeyE', 'KeyD', 'KeyQ', 'KeyA', 'Space', 'KeyF'],
    );
    assert.deepEqual(turretActionsForHull('wasd'), ['turretLeft', 'turretRight']);
    assert.deepEqual(turretActionsForHull('tracks'), ['turretLeftTracks', 'turretRightTracks']);
  });

  it('方向键作为备用驾驶键始终可用（含履带模式），但玩家改绑后不抢键', () => {
    const b = createDefaultKeyBindings();
    const up = resolveChassisIntent(new Set(['ArrowUp']), b, 'wasd');
    assert.equal(up.drive, 1);
    assert.equal(up.turn, 0);
    const left = resolveChassisIntent(new Set(['ArrowLeft']), b, 'wasd');
    assert.equal(left.drive, 0);
    assert.equal(left.turn, -1);
    const right = resolveChassisIntent(new Set(['ArrowRight']), b, 'wasd');
    assert.equal(right.turn, 1);
    const down = resolveChassisIntent(new Set(['ArrowDown']), b, 'wasd');
    assert.equal(down.drive, -1);

    const trackUp = resolveChassisIntent(new Set(['ArrowUp']), b, 'tracks');
    assert.equal(trackUp.leftTrack, 1);
    assert.equal(trackUp.rightTrack, 1);
    const trackLeft = resolveChassisIntent(new Set(['ArrowLeft']), b, 'tracks');
    assert.equal(trackLeft.leftTrack, -1);
    assert.equal(trackLeft.rightTrack, 1);

    // 玩家把方向键显式绑给其它动作时，以玩家绑定为准（不再作为备用驾驶键）
    const custom: KeyBindings = { ...b, fire: 'ArrowUp' };
    assert.equal(resolveChassisIntent(new Set(['ArrowUp']), custom, 'wasd').drive, 0);
  });

  it('损坏存档中的移动键重复 / 开火键占用移动键会被清洗', () => {
    const cleaned = normalizeKeyBindings({
      forward: 'KeyW',
      backward: 'KeyW',
      turnLeft: 'KeyA',
      turnRight: 'KeyA',
      fire: 'KeyW',
      detector: 'KeyA',
      detectorVision: 'KeyD',
    });
    assert.equal(cleaned.forward, 'KeyW');
    assert.equal(cleaned.backward, 'KeyS');
    assert.equal(cleaned.turnLeft, 'KeyA');
    assert.equal(cleaned.turnRight, 'KeyD');
    assert.equal(cleaned.fire, 'Space');
    assert.equal(cleaned.detector, 'KeyF');
    assert.equal(cleaned.detectorVision, 'KeyV');
  });

  it('左右履带模式严格满足 W 左前、E 右前、S 左后、D 右后及组合关系', () => {
    const b = createDefaultKeyBindings();
    const cases: [string[], number, number][] = [
      [['KeyW'], 1, 0],
      [['KeyE'], 0, 1],
      [['KeyS'], -1, 0],
      [['KeyD'], 0, -1],
      [['KeyW', 'KeyE'], 1, 1],
      [['KeyS', 'KeyD'], -1, -1],
      [['KeyW', 'KeyD'], 1, -1],
      [['KeyE', 'KeyS'], -1, 1],
      [['KeyW', 'KeyS'], 0, 0], // 同侧左右前/左后互按抵消
    ];
    for (const [keys, l, r] of cases) {
      const intent = resolveChassisIntent(new Set(keys), b, 'tracks');
      assert.equal(intent.leftTrack, l, `${keys.join('+')} 左履带`);
      assert.equal(intent.rightTrack, r, `${keys.join('+')} 右履带`);
    }
  });

  it('未绑定（空字符串）永不触发动作，且 inactive 模式按键不驱动当前模式', () => {
    const b = createDefaultKeyBindings();
    b.leftForward = '';
    const intent = resolveChassisIntent(new Set(['', 'KeyW']), b, 'tracks');
    // KeyW 仍绑定在 WSAD 前进上，但在 tracks 模式下不应驱动左履带（leftForward 已清空）
    assert.equal(intent.leftTrack, 0);
    assert.equal(intent.rightTrack, 0);

    const wasdIntent = resolveChassisIntent(new Set(['KeyE']), b, 'wasd');
    assert.equal(wasdIntent.drive, 0);
    assert.equal(wasdIntent.turn, 0);
  });

  it('改键后新键立即生效；冲突采用抢占清空并支持快照撤销，且不跨底盘组误清 W', () => {
    const b0 = createDefaultKeyBindings();
    const r1 = rebindKey(b0, 'leftForward', 'KeyI', 'tracks');
    assert.equal(r1.bindings.leftForward, 'KeyI');
    assert.equal(r1.cleared.length, 0);
    assert.equal(resolveChassisIntent(new Set(['KeyI']), r1.bindings, 'tracks').leftTrack, 1);

    // 改 WSAD 的 forward 不应影响 tracks 的 leftForward（它们允许同键）
    const r2 = rebindKey(b0, 'forward', 'KeyR', 'wasd');
    assert.equal(r2.bindings.forward, 'KeyR');
    assert.equal(r2.bindings.leftForward, 'KeyW');

    // 把左履带前进改为 E，抢占右履带前进的 E
    const r3 = rebindKey(b0, 'leftForward', 'KeyE', 'tracks');
    assert.equal(r3.bindings.leftForward, 'KeyE');
    assert.equal(r3.bindings.rightForward, '');
    assert.deepEqual(r3.cleared, ['rightForward']);
    assert.deepEqual(findActiveConflicts(r3.bindings, 'tracks', 'keys'), []);

    // 改炮台键只在所属底盘上下文内清冲突：配底盘2的 QA 键改为 E 会清空履带右前 E
    const r4 = rebindKey(b0, 'turretRightTracks', 'KeyE');
    assert.equal(r4.bindings.turretRightTracks, 'KeyE');
    assert.equal(r4.bindings.rightForward, '');
    assert.deepEqual(r4.cleared, ['rightForward']);
    // 不影响另一套底盘上下文的炮台右键（配底盘1仍为 E）
    assert.equal(r4.bindings.turretRight, 'KeyE');

    // 改配底盘1的炮台键只清底盘1上下文：turretRight 改为 D 会清空底盘1的右转 D，但不影响履带右后 D
    const r5 = rebindKey(b0, 'turretRight', 'KeyD');
    assert.equal(r5.bindings.turretRight, 'KeyD');
    assert.equal(r5.bindings.turnRight, '');
    assert.equal(r5.bindings.rightBackward, 'KeyD');

    // 默认 QA 的 A 与底盘1左转 A 分属两套上下文，互不冲突
    const r6 = rebindKey(b0, 'turnLeft', 'KeyF');
    assert.equal(r6.bindings.turnLeft, 'KeyF');
    assert.equal(r6.bindings.turretRightTracks, 'KeyA');

    // 开火键同时被两套方案使用：改开火键会检查两套上下文
    const r7 = rebindKey(b0, 'fire', 'KeyQ');
    assert.equal(r7.bindings.fire, 'KeyQ');
    assert.equal(r7.bindings.turretLeft, '');
    assert.equal(r7.bindings.turretLeftTracks, '');
    assert.deepEqual(r7.cleared, ['turretLeft', 'turretLeftTracks']);

    // 探测器键同样跨两套上下文：改到 Q 会同时清空两套炮台左转键
    const r8 = rebindKey(b0, 'detector', 'KeyQ');
    assert.equal(r8.bindings.detector, 'KeyQ');
    assert.equal(r8.bindings.turretLeft, '');
    assert.equal(r8.bindings.turretLeftTracks, '');
    assert.deepEqual(r8.cleared, ['turretLeft', 'turretLeftTracks']);

    // 改开火键到 F 会抢占探测器键（两套上下文共享同一个探测器动作）
    const r9 = rebindKey(b0, 'fire', 'KeyF');
    assert.equal(r9.bindings.fire, 'KeyF');
    assert.equal(r9.bindings.detector, '');
    assert.deepEqual(r9.cleared, ['detector']);

    // 改底盘 1 的任意键到 F 也会清空共享的探测器键，避免同时触发
    const r10 = rebindKey(b0, 'forward', 'KeyF');
    assert.equal(r10.bindings.forward, 'KeyF');
    assert.equal(r10.bindings.detector, '');
    assert.deepEqual(r10.cleared, ['detector']);
    assert.equal(r10.bindings.leftForward, 'KeyW', '履带组 W 不受影响');

    assert.equal(rebindKey(b0, 'forward', 'Escape').changed, false);
    const cleared = rebindKey(b0, 'fire', '');
    assert.equal(cleared.bindings.fire, '');

    // 序列化往返与损坏 JSON 回退（含鼠标开火键）
    const back = parseKeyBindingsJson(serializeKeyBindings(r1.bindings, 2));
    assert.equal(back.leftForward, 'KeyI');
    assert.equal(parseKeyBindingsJson('{broken').leftForward, 'KeyW');
    const profile = parseKeyBindingProfile(serializeKeyBindings(r1.bindings, 2));
    assert.equal(profile.mouseFireButton, 2);
    assert.equal(profile.bindings.leftForward, 'KeyI');
  });

  it('旧版存档（炮台键 ←/→）自动迁移为 QE + QA 新默认', () => {
    const legacy = {
      ...createDefaultKeyBindings(),
      turretLeft: 'ArrowLeft',
      turretRight: 'ArrowRight',
      turretLeftTracks: undefined,
      turretRightTracks: undefined,
      detector: undefined,
    };
    const migrated = normalizeKeyBindings(legacy);
    assert.equal(migrated.turretLeft, 'KeyQ');
    assert.equal(migrated.turretRight, 'KeyE');
    assert.equal(migrated.turretLeftTracks, 'KeyQ');
    assert.equal(migrated.turretRightTracks, 'KeyA');
    assert.equal(migrated.detector, 'KeyF', '旧存档缺少 detector 字段时默认补 F');
    assert.equal(migrated.detectorVision, 'KeyV', '旧存档缺少 detectorVision 字段时默认补 V');

    // 用户自定义过的旧炮台键保留，缺失的履带炮台键补新默认
    const custom = { ...legacy, turretLeft: 'KeyJ', turretRight: 'KeyL' };
    const kept = normalizeKeyBindings(custom);
    assert.equal(kept.turretLeft, 'KeyJ');
    assert.equal(kept.turretRight, 'KeyL');
    assert.equal(kept.turretLeftTracks, 'KeyQ');
    assert.equal(kept.turretRightTracks, 'KeyA');

    // 旧存档里若玩家已把 F 自定义给别的动作，不覆盖原键，探测器留空待改键
    const fTaken = { ...legacy, fire: 'KeyF' };
    const safe = normalizeKeyBindings(fTaken);
    assert.equal(safe.fire, 'KeyF');
    assert.equal(safe.detector, '');
  });

  it('旧版方向键移动存档自动迁移为 WSAD 默认', () => {
    const legacyArrows = {
      ...createDefaultKeyBindings(),
      forward: 'ArrowUp',
      backward: 'ArrowDown',
      turnLeft: 'ArrowLeft',
      turnRight: 'ArrowRight',
      leftForward: 'ArrowUp',
      leftBackward: 'ArrowDown',
      rightForward: 'ArrowUp',
      rightBackward: 'ArrowDown',
    };
    const migrated = normalizeKeyBindings(legacyArrows);
    assert.equal(migrated.forward, 'KeyW');
    assert.equal(migrated.backward, 'KeyS');
    assert.equal(migrated.turnLeft, 'KeyA');
    assert.equal(migrated.turnRight, 'KeyD');
    assert.equal(migrated.leftForward, 'KeyW');
    assert.equal(migrated.leftBackward, 'KeyS');
    assert.equal(migrated.rightForward, 'KeyE');
    assert.equal(migrated.rightBackward, 'KeyD');
    assert.equal(migrated.turretLeft, 'KeyQ');
    assert.equal(migrated.turretRight, 'KeyE');
    assert.equal(migrated.turretLeftTracks, 'KeyQ');
    assert.equal(migrated.turretRightTracks, 'KeyA');
  });

  it('本地调试设置记忆可往返恢复并容错非法字段', () => {
    const s = createDefaultControlSettings();
    s.hullMode = 'tracks';
    s.turretMode = 'keys';
    s.bindings.turretLeftTracks = 'KeyR';
    s.mouseFireButton = 2;
    s.trackGauge = 2.1;
    const back = parseControlSettings(serializeControlSettings(s));
    assert.deepEqual(back, s);

    const bad = parseControlSettings(
      JSON.stringify({ hullMode: 'fly', mouseFireButton: 9, trackGauge: 999, turretSpeedScale: -4 }),
    );
    assert.equal(bad.hullMode, 'wasd');
    assert.equal(bad.mouseFireButton, 0);
    assert.equal(bad.trackGauge, 3.2);
    assert.equal(bad.turretSpeedScale, 0.1);
    assert.equal(parseControlSettings('not-json').hullMode, 'wasd');
  });

  it('调试台把移动键改到方向键后，保存再读取不会被迁回 WSAD', () => {
    const s = createDefaultControlSettings();
    s.bindings.forward = 'ArrowUp';
    const back = parseControlSettings(serializeControlSettings(s));
    assert.equal(back.bindings.forward, 'ArrowUp');
  });
});

describe('底盘物理：传统 WSAD 与左右履带差动', () => {
  it('WSAD：W/S 线速度前后，A/D 原地纯转动不前后滑行，方向符合屏幕坐标', () => {
    const fwd = runVehicle({ keys: ['KeyW'], hullMode: 'wasd', seconds: 1.2 });
    assert(fwd.hullV > 0.5, `W 应前进，实际 hullV=${fwd.hullV}`);
    assert(Math.abs(fwd.hullAngle) < 1e-9, '只按 W 不应转向');

    const back = runVehicle({ keys: ['KeyS'], hullMode: 'wasd', seconds: 1 });
    assert(back.hullV < -0.3, `S 应倒车，实际 hullV=${back.hullV}`);

    const left = runVehicle({ keys: ['KeyA'], hullMode: 'wasd', seconds: 1 });
    assert.equal(left.hullV, 0, '只按 A 线速度必须为 0（原地转向）');
    assert(left.hullAngle < -0.05, `A 应向左（逆时针）转，实际角度 ${left.hullAngle}`);

    const right = runVehicle({ keys: ['KeyD'], hullMode: 'wasd', seconds: 1 });
    assert.equal(right.hullV, 0);
    assert(right.hullAngle > 0.05, `D 应向右（顺时针）转，实际角度 ${right.hullAngle}`);
  });

  it('左右履带：单独 W 左前向右摆头、E 右前向左摆头、S 左后向左摆、D 右后向右摆', () => {
    const w = runVehicle({ keys: ['KeyW'], hullMode: 'tracks', seconds: 1.5 });
    assert(w.leftTrackV > 0.4 && Math.abs(w.rightTrackV) < 0.05, `W 应只驱动左履带：L=${w.leftTrackV}, R=${w.rightTrackV}`);
    assert(w.hullAngle > 0.1 && w.hullV > 0, '左履带单独前进应向右（顺时针）摆头并前移');

    const e = runVehicle({ keys: ['KeyE'], hullMode: 'tracks', seconds: 1.5 });
    assert(e.rightTrackV > 0.4 && Math.abs(e.leftTrackV) < 0.05);
    assert(e.hullAngle < -0.1 && e.hullV > 0, '右履带单独前进应向左（逆时针）摆头');

    const s = runVehicle({ keys: ['KeyS'], hullMode: 'tracks', seconds: 1.2 });
    assert(s.leftTrackV < -0.3 && Math.abs(s.rightTrackV) < 0.05);
    assert(s.hullAngle < -0.05, '左履带后退应向左摆头');

    const d = runVehicle({ keys: ['KeyD'], hullMode: 'tracks', seconds: 1.2 });
    assert(d.rightTrackV < -0.3 && Math.abs(d.leftTrackV) < 0.05);
    assert(d.hullAngle > 0.05, '右履带后退应向右摆头');
  });

  it('左右履带：双前直线、双后直倒、交叉键原地中心转向不漂移', () => {
    const bothF = runVehicle({ keys: ['KeyW', 'KeyE'], hullMode: 'tracks', seconds: 2 });
    assert(bothF.hullV > 1, `W+E 应快速直行，hullV=${bothF.hullV}`);
    assert(Math.abs(bothF.hullAngle) < 1e-6, '双履带同前不应偏转');

    const bothB = runVehicle({ keys: ['KeyS', 'KeyD'], hullMode: 'tracks', seconds: 1.5 });
    assert(bothB.hullV < -0.5 && Math.abs(bothB.hullAngle) < 1e-6, 'S+D 应直线倒车');

    // 原地转向 1 秒（车体转角会 wrap 到 (-π, π]，时长取 1s 避免转过半圈后角度回卷影响方向断言）
    const pivotR = runVehicle({ keys: ['KeyW', 'KeyD'], hullMode: 'tracks', seconds: 1 });
    assert(pivotR.leftTrackV > 0.3 && pivotR.rightTrackV < -0.3, 'W+D 左前右后应差动对转');
    assert(Math.abs(pivotR.hullV) < 1e-6, `原地转向不应前后漂移，hullV=${pivotR.hullV}`);
    assert(pivotR.hullAngle > 0.2, 'W+D 应向顺时针（右）原地转');
    assert(pivotR.hullOmega <= realDynamics().hull.maxTurnSpeed + 1e-9, '转向角速度不得超过桥接上限');

    const pivotL = runVehicle({ keys: ['KeyE', 'KeyS'], hullMode: 'tracks', seconds: 1 });
    assert(Math.abs(pivotL.hullV) < 1e-6 && pivotL.hullAngle < -0.2, 'E+S 应向左原地转');
  });

  it('直线行驶中松开右履带只留左履带（W+E → W）会自然向右拐弯', () => {
    const straight = runVehicle({ keys: ['KeyW', 'KeyE'], hullMode: 'tracks', seconds: 1.5 });
    assert(Math.abs(straight.hullAngle) < 1e-6);
    runVehicle({ state: straight, keys: ['KeyW'], hullMode: 'tracks', seconds: 0.8 });
    assert(straight.hullAngle > 0.1, '只留左履带后应向右弯曲');
  });

  it('改绑后的按键直接驱动物理运动', () => {
    const b = rebindKey(createDefaultKeyBindings(), 'leftForward', 'KeyU', 'tracks').bindings;
    const oldKey = runVehicle({ keys: ['KeyW'], bindings: b, hullMode: 'tracks', seconds: 1 });
    assert.equal(oldKey.leftTrackV, 0, '改键后原 W 不应再驱动左履带');
    const newKey = runVehicle({ keys: ['KeyU'], bindings: b, hullMode: 'tracks', seconds: 1 });
    assert(newKey.leftTrackV > 0.3, '改键后的 U 应驱动左履带');
  });

  it('突然反向：先增强制动，停稳后短暂顿挫再反向给油（可调参关闭）', () => {
    const hull: HullDynamics = {
      maxSpeed: 4,
      maxReverseSpeed: 2.6,
      launchAcceleration: 2,
      maxTurnSpeed: 1,
      maxTurnAcceleration: 2,
      hullAccelerationAt: () => 2,
      hullTurnAccelerationAt: () => 2,
    };
    const turret: TurretSlotDynamics = {
      index: 0,
      maxTurnSpeed: 1,
      maxTurnAcceleration: 2,
      turnAccelerationAt: () => 2,
    };
    const drive = (
      state: VehicleSimState,
      value: number,
      frames: number,
      feel?: Partial<ReverseShiftFeel>,
    ): number[] => {
      const samples: number[] = [];
      for (let i = 0; i < frames; i += 1) {
        stepVehicle(state, {
          dt: 1 / 60,
          hullMode: 'wasd',
          turretMode: 'keys',
          hull,
          turretSlots: [turret],
          trackGauge: 1.5,
          chassisIntent: { drive: value, turn: 0, leftTrack: value, rightTrack: value },
          turretKeyTurn: 0,
          mouseAim: null,
          turretPivot: () => ({ x: state.x, y: state.y }),
          bounds: BOUNDS,
          obstacles: NO_WALLS,
          hullRadius: 0.8,
          reverseShiftFeel: feel,
        });
        samples.push(state.hullV);
      }
      return samples;
    };
    const longestZeroRun = (samples: number[]): number => {
      let best = 0;
      let run = 0;
      for (const v of samples) {
        if (v === 0) {
          run += 1;
          best = Math.max(best, run);
        } else {
          run = 0;
        }
      }
      return best;
    };

    // 行驶中直接按反方向：增强制动 → 约 0.1s 停稳 → 反向加速
    const direct = createVehicleSimState(5, 9, [0]);
    drive(direct, 1, 60);
    assert(direct.hullV > 1);
    const reversing = drive(direct, -1, 60);
    const zeroRun = longestZeroRun(reversing);
    assert(zeroRun >= 5 && zeroRun <= 8, `反向换挡应有约 0.1s 停稳顿挫，实际连续零速帧=${zeroRun}`);
    assert(reversing[reversing.length - 1]! < -0.2, '顿挫结束后应正常反向加速');

    // 快速点按换向（松 W 一帧后立即按 S）也应触发同一拍顿挫
    const tap = createVehicleSimState(5, 9, [0]);
    drive(tap, 1, 60);
    drive(tap, 0, 1);
    assert.equal(tap.hullV, 0);
    const tapReverse = drive(tap, -1, 30);
    assert(tapReverse.slice(0, 5).every((v) => v === 0), '快速换向应先停稳顿挫，不应立即倒退');
    assert(tapReverse[10]! < 0, '顿挫结束后应开始倒退');

    // 参数可调：pause=0 时只保留增强制动，不额外停稳
    const off = createVehicleSimState(5, 9, [0]);
    drive(off, 1, 60);
    const noPause = drive(off, -1, 60, { pause: 0 });
    assert(longestZeroRun(noPause) <= 2, 'pause=0 应关闭额外停稳顿挫');
  });
});

describe('独立炮塔：双键转动与鼠标瞄准互不抢占', () => {
  it('双键模式：专用两键左右转、松开制动停止，鼠标位置不影响炮塔', () => {
    const state = createVehicleSimState(6, 9, [0]);
    runVehicle({ state, turretMode: 'keys', turretKeyTurn: 1, mouseAim: { x: 0, y: 0 }, seconds: 1.2 });
    assert(state.turrets[0]!.angle > 0.1, '炮塔右键应使炮塔向顺时针转动');
    assert(state.turrets[0]!.omega > 0);

    // 鼠标移到左边（负方向），但不按炮塔键：炮塔应保持世界朝向并制动，不追鼠标
    const angleBefore = state.turrets[0]!.angle;
    runVehicle({ state, turretMode: 'keys', turretKeyTurn: 0, mouseAim: { x: 0, y: 9 }, seconds: 2 });
    assert(Math.abs(state.turrets[0]!.omega) < 1e-6, '松开炮塔键后应完全停止');
    const drift = Math.abs(angleDifference(state.turrets[0]!.angle, angleBefore));
    assert(drift < 0.25, `保持世界朝向只消除余速，不应追随鼠标，漂移=${drift}`);
  });

  it('双键模式下转动底盘不会强行带走炮塔世界朝向（独立回转）', () => {
    const state = createVehicleSimState(6, 9, [0]);
    runVehicle({ state, hullMode: 'wasd', turretMode: 'keys', keys: ['KeyA'], seconds: 1 });
    assert(state.hullAngle < -0.05, '车体已向左转');
    assert(Math.abs(state.turrets[0]!.angle) < 1e-9, '不按炮塔键时炮塔世界角不随车体形变');
  });

  it('鼠标模式：按方向机加减速转向光标、忽略炮塔双键、最短路径跨 ±π 不绕远路', () => {
    const state = createVehicleSimState(5, 9, [0]);
    const { turrets } = realDynamics('light-tank');
    const wMax = turrets[0]!.maxTurnSpeed;
    // 目标在正下方 (+90°)，同时给出 turretKeyTurn = -1 验证鼠标模式忽略双键
    runVehicle({
      state,
      turretMode: 'mouse',
      mouseAim: { x: 5, y: 15 },
      turretKeyTurn: -1,
      seconds: 3,
    });
    assert(Math.abs(angleDifference(Math.PI / 2, state.turrets[0]!.angle)) < degToRad(0.5), `炮塔应指向下方，实际 ${state.turrets[0]!.angle}`);
    assert(Math.abs(state.turrets[0]!.omega) < 1e-3, '到位后应停稳');
    assert(state.turrets[0]!.omega <= wMax + 1e-9);

    // 从 +170° 转到 -170°：最短路径应继续增大角度（跨过 180°）而非倒退 340°
    state.turrets[0]!.angle = degToRad(170);
    state.turrets[0]!.omega = 0;
    const pivotX = 5;
    const pivotY = 9;
    const target = degToRad(-170);
    runVehicle({
      state,
      turretMode: 'mouse',
      mouseAim: { x: pivotX + Math.cos(target) * 10, y: pivotY + Math.sin(target) * 10 },
      seconds: 0.2,
    });
    assert(angleDifference(state.turrets[0]!.angle, degToRad(170)) > 0, '跨 ±π 应走 +20° 短路径');
    runVehicle({
      state,
      turretMode: 'mouse',
      mouseAim: { x: pivotX + Math.cos(target) * 10, y: pivotY + Math.sin(target) * 10 },
      seconds: 3,
    });
    assert(Math.abs(angleDifference(target, state.turrets[0]!.angle)) < degToRad(0.5));
  });

  it('鼠标模式下车体转动时炮塔持续独立跟踪固定世界目标点', () => {
    const state = createVehicleSimState(5, 9, [0]);
    const aim = { x: 14, y: 4 };
    // 同时按车体 W+A 和炮塔双键（鼠标模式下炮塔双键应被忽略）
    const bindings = createDefaultKeyBindings();
    const pressed = new Set(['KeyW', 'KeyA', bindings.turretLeft]);
    const { hull, turrets } = realDynamics('light-tank');
    for (let i = 0; i < 240; i += 1) {
      stepVehicle(state, {
        dt: 1 / 60,
        hullMode: 'wasd',
        turretMode: 'mouse',
        hull,
        turretSlots: turrets,
        trackGauge: 1.5,
        chassisIntent: resolveChassisIntent(pressed, bindings, 'wasd'),
        turretKeyTurn: -1,
        mouseAim: aim,
        turretPivot: () => ({ x: state.x, y: state.y }),
        bounds: BOUNDS,
        obstacles: NO_WALLS,
        hullRadius: 0.8,
      });
    }
    const desired = Math.atan2(aim.y - state.y, aim.x - state.x);
    assert(Math.abs(angleDifference(desired, state.turrets[0]!.angle)) < degToRad(2), '车体机动中炮塔应稳定锁定鼠标点');
  });

  it('鼠标离开场地（mouseAim=null）时炮塔平滑停在当前世界角', () => {
    const state = createVehicleSimState(5, 9, [0]);
    runVehicle({ state, turretMode: 'mouse', mouseAim: { x: 12, y: 9 }, seconds: 1.5 });
    const a = state.turrets[0]!.angle;
    runVehicle({ state, turretMode: 'mouse', mouseAim: null, seconds: 1 });
    assert(Math.abs(state.turrets[0]!.omega) < 1e-6);
    assert(Math.abs(angleDifference(a, state.turrets[0]!.angle)) < 1e-6);
  });
});

describe('炮台控制 2 双键随底盘切换（QE / QA）与开火键归属', () => {
  it('配底盘 1（WSAD）：Q 左转 / E 右转，A/D 只控底盘不转炮塔，Q/E 不驱动底盘', () => {
    const b = createDefaultKeyBindings();
    assert.equal(resolveTurretKeyTurn(new Set(['KeyQ']), b, 'wasd'), -1);
    assert.equal(resolveTurretKeyTurn(new Set(['KeyE']), b, 'wasd'), 1);
    assert.equal(resolveTurretKeyTurn(new Set(['KeyQ', 'KeyE']), b, 'wasd'), 0);
    assert.equal(resolveTurretKeyTurn(new Set(['KeyA', 'KeyD']), b, 'wasd'), 0, 'A/D 不应转炮塔');
    const intent = resolveChassisIntent(new Set(['KeyQ', 'KeyE']), b, 'wasd');
    assert.equal(intent.drive, 0);
    assert.equal(intent.turn, 0);

    const left = createVehicleSimState(6, 9, [0]);
    runVehicle({ state: left, hullMode: 'wasd', turretMode: 'keys', keys: ['KeyQ'], seconds: 1.2 });
    assert(left.turrets[0]!.angle < -0.1, `Q 应使炮塔向左（逆时针）转，实际 ${left.turrets[0]!.angle}`);
    const right = createVehicleSimState(6, 9, [0]);
    runVehicle({ state: right, hullMode: 'wasd', turretMode: 'keys', keys: ['KeyE'], seconds: 1.2 });
    assert(right.turrets[0]!.angle > 0.1, `E 应使炮塔向右（顺时针）转，实际 ${right.turrets[0]!.angle}`);
  });

  it('配底盘 2（WESD 履带）：Q 左转 / A 右转，E/D 只驱动履带不转炮塔，Q/A 不驱动履带', () => {
    const b = createDefaultKeyBindings();
    assert.equal(resolveTurretKeyTurn(new Set(['KeyQ']), b, 'tracks'), -1);
    assert.equal(resolveTurretKeyTurn(new Set(['KeyA']), b, 'tracks'), 1);
    assert.equal(resolveTurretKeyTurn(new Set(['KeyQ', 'KeyA']), b, 'tracks'), 0);
    assert.equal(resolveTurretKeyTurn(new Set(['KeyE', 'KeyD']), b, 'tracks'), 0, 'E/D 不应转炮塔');
    const intent = resolveChassisIntent(new Set(['KeyQ', 'KeyA']), b, 'tracks');
    assert.equal(intent.leftTrack, 0);
    assert.equal(intent.rightTrack, 0);

    const state = createVehicleSimState(6, 9, [0]);
    runVehicle({ state, hullMode: 'tracks', turretMode: 'keys', keys: ['KeyA'], seconds: 1.2 });
    assert(state.turrets[0]!.angle > 0.1, `A 应使炮塔向右（顺时针）转，实际 ${state.turrets[0]!.angle}`);
    assert.equal(state.leftTrackV, 0, 'A 不应驱动左履带');
    assert.equal(state.rightTrackV, 0, 'A 不应驱动右履带');

    const left = createVehicleSimState(6, 9, [0]);
    runVehicle({ state: left, hullMode: 'tracks', turretMode: 'keys', keys: ['KeyQ'], seconds: 1.2 });
    assert(left.turrets[0]!.angle < -0.1);
  });

  it('两套炮台双键可独立改键并立即生效，互不串改', () => {
    const b = rebindKey(createDefaultKeyBindings(), 'turretRightTracks', 'KeyR').bindings;
    assert.equal(resolveTurretKeyTurn(new Set(['KeyA']), b, 'tracks'), 0, '旧 A 键应失效');
    assert.equal(resolveTurretKeyTurn(new Set(['KeyR']), b, 'tracks'), 1, '新 R 键应右转');
    assert.equal(resolveTurretKeyTurn(new Set(['KeyE']), b, 'wasd'), 1, '配底盘 1 的 E 键不受影响');

    const state = createVehicleSimState(6, 9, [0]);
    runVehicle({ state, hullMode: 'tracks', turretMode: 'keys', keys: ['KeyR'], bindings: b, seconds: 1.2 });
    assert(state.turrets[0]!.angle > 0.1, '改键后的 R 应直接驱动炮塔右转');
  });

  it('开火判定：炮台控制 1 只认鼠标开火键，炮台控制 2 只认键盘开火键', () => {
    const b = createDefaultKeyBindings();
    assert.equal(resolveFireHeld('mouse', new Set(['Space']), b, false), false, '鼠标模式空格不应开火');
    assert.equal(resolveFireHeld('mouse', new Set(), b, true), true, '鼠标模式鼠标开火键应开火');
    assert.equal(resolveFireHeld('keys', new Set(['Space']), b, false), true, '双键模式空格应开火');
    assert.equal(resolveFireHeld('keys', new Set(), b, true), false, '双键模式鼠标键不应开火');

    const b2 = rebindKey(b, 'fire', 'KeyF').bindings;
    assert.equal(resolveFireHeld('keys', new Set(['KeyF']), b2, false), true, '改键后的 F 应开火');
    assert.equal(resolveFireHeld('keys', new Set(['Space']), b2, false), false, '改键后旧空格应失效');
    assert.equal(formatMouseButton(0), '鼠标左键');
    assert.equal(formatMouseButton(2), '鼠标右键');
  });
});

describe('探测器操作键（默认 F，可改，所有组合始终生效）', () => {
  it('默认键为 F 且与探测器模块默认键一致，四种操作组合都包含探测器动作且无冲突', () => {
    const b = createDefaultKeyBindings();
    assert.equal(DETECTOR_DEFAULT_KEY_BINDING, 'KeyF');
    assert.equal(b.detector, DETECTOR_DEFAULT_KEY_BINDING);
    for (const hull of ['wasd', 'tracks'] as const) {
      for (const turret of ['mouse', 'keys'] as const) {
        assert(activeActionIds(hull, turret).includes('detector'), `${hull}+${turret} 应包含探测器键`);
        assert.deepEqual(findActiveConflicts(b, hull, turret), []);
      }
    }
    assert.equal(resolveDetectorHeld(new Set(['KeyF']), b), true);
    assert.equal(resolveDetectorHeld(new Set(['KeyQ', 'KeyA', 'Space']), b), false, '其他键不应误触发探测');
    assert.equal(resolveDetectorHeld(new Set(), b), false);
    assert.equal(resolveDetectorVisionHeld(new Set(['KeyV']), b), true);
    assert.equal(resolveDetectorVisionHeld(new Set(['KeyF']), b), false, '探测键不应误触发探测视野');
    assert.equal(resolveDetectorVisionHeld(new Set(), b), false);
  });

  it('改键后新键立即生效、旧键失效，且导入导出保留探测器绑定', () => {
    const b = rebindKey(createDefaultKeyBindings(), 'detector', 'KeyR').bindings;
    assert.equal(b.detector, 'KeyR');
    assert.equal(resolveDetectorHeld(new Set(['KeyF']), b), false, '改键后旧 F 应失效');
    assert.equal(resolveDetectorHeld(new Set(['KeyR']), b), true, '新 R 应触发探测');
    assert.equal(b.turretLeft, 'KeyQ', '改探测器键不应影响炮台键');
    assert.equal(b.fire, 'Space', '改探测器键不应影响开火键');

    const profile = parseKeyBindingProfile(serializeKeyBindings(b, 0));
    assert.equal(profile.bindings.detector, 'KeyR', '导入导出应保留探测器改键');

    // 清空绑定后按键永不触发
    const unbound = rebindKey(b, 'detector', '').bindings;
    assert.equal(resolveDetectorHeld(new Set(['KeyR']), unbound), false);
  });
});

describe('直线弹道与碰撞几何铁律', () => {
  it('弹丸线段撞墙返回最早交点参数（用于撞墙即毁，不产生任何反弹）', () => {
    const wall = { x: 5, y: 2, w: 1, h: 6 };
    const t = segmentRectT(2, 4, 10, 4, wall);
    assert(t !== null && Math.abs(t - 3 / 8) < 1e-12);
    assert.equal(segmentRectT(2, 0, 10, 0, wall), null);
    assert(segmentCircleT(0, 0, 10, 0, 5, 0, 1) !== null);
  });

  it('车体圆与墙体重叠时被推出且不留在墙内', () => {
    const res = resolveCircleInArena(5.5, 5, 0.8, [{ x: 5, y: 2, w: 1, h: 6 }], BOUNDS);
    assert(res.hit);
    assert(res.x <= 5 - 0.8 + 1e-6 || res.x >= 6 + 0.8 - 1e-6);
    assert.equal(wrapAngle(Math.PI * 3), Math.PI, 'wrapAngle 范围保持 (-π, π]');
  });
});
