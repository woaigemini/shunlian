/**
 * 反向换挡检查（真实 stepVehicle 动力学）
 *
 * 覆盖：
 * - 默认手感参数；
 * - 行驶中突然反向：增强制动 → 约 0.1s 停稳 → 反向给油；
 * - 快速点按换向同样触发顿挫；
 * - 参数可关闭（pause=0）；
 * - 履带模式不经过该状态机。
 */

import assert from 'node:assert/strict';
import {
  createVehicleSimState,
  stepVehicle,
  type HullDynamics,
  type ReverseShiftFeel,
  type TurretSlotDynamics,
  type VehicleSimState,
} from '../../../src/controlDebug/vehicleSim';
import { DEFAULT_REVERSE_SHIFT_FEEL } from '../../../src/game/mechanics';
import { defineSuite } from '../checks';

const BOUNDS = { minX: 0, maxX: 28, minY: 0, maxY: 18 };
const NO_WALLS: readonly { x: number; y: number; w: number; h: number }[] = [];
const HULL: HullDynamics = {
  maxSpeed: 4,
  maxReverseSpeed: 2.6,
  launchAcceleration: 2,
  maxTurnSpeed: 1,
  maxTurnAcceleration: 2,
  hullAccelerationAt: () => 2,
  hullTurnAccelerationAt: () => 2,
};
const TURRET: TurretSlotDynamics = {
  index: 0,
  maxTurnSpeed: 1,
  maxTurnAcceleration: 2,
  turnAccelerationAt: () => 2,
};

function drive(
  state: VehicleSimState,
  value: number,
  frames: number,
  feel?: Partial<ReverseShiftFeel>,
  hullMode: 'wasd' | 'tracks' = 'wasd',
): number[] {
  const samples: number[] = [];
  for (let i = 0; i < frames; i += 1) {
    stepVehicle(state, {
      dt: 1 / 60,
      hullMode,
      turretMode: 'keys',
      hull: HULL,
      turretSlots: [TURRET],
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
}

function longestZeroRun(samples: readonly number[]): number {
  let best = 0;
  let run = 0;
  for (const value of samples) {
    if (Math.abs(value) < 1e-9) {
      run += 1;
      best = Math.max(best, run);
    } else {
      run = 0;
    }
  }
  return best;
}

export function runReverseShiftSuite() {
  return defineSuite(
    'reverse-shift',
    '反向换挡顿挫',
    '增强制动、停稳停顿、反向给油与参数可调性',
    (c) => {
      c.check('reverse-shift-defaults', '默认手感参数：0.3 格/秒触发、0.15s 窗口、×1.25 制动、0.1s 停顿', () => {
        assert.equal(DEFAULT_REVERSE_SHIFT_FEEL.minSpeed, 0.3);
        assert.equal(DEFAULT_REVERSE_SHIFT_FEEL.inputWindow, 0.15);
        assert.equal(DEFAULT_REVERSE_SHIFT_FEEL.brakeBoost, 1.25);
        assert.equal(DEFAULT_REVERSE_SHIFT_FEEL.pause, 0.1);
      });

      c.check('reverse-shift-direct', '行驶中直接反向：先增强制动，约 0.1s 停稳，再反向加速', () => {
        const state = createVehicleSimState(5, 9, [0]);
        drive(state, 1, 60);
        assert.ok(state.hullV > 1, '先应加速到正常前进速度');
        const reversing = drive(state, -1, 60);
        const zeroRun = longestZeroRun(reversing);
        assert.ok(zeroRun >= 5 && zeroRun <= 8, `连续零速帧应为 5–8（约 0.1s），实际 ${zeroRun}`);
        assert.ok(reversing[reversing.length - 1]! < -0.2, '顿挫结束后应正常反向加速');
      });

      c.check('reverse-shift-tap', '快速点按换向（松油门一帧后立即反向）同样触发停稳顿挫', () => {
        const state = createVehicleSimState(5, 9, [0]);
        drive(state, 1, 60);
        drive(state, 0, 1);
        const reversing = drive(state, -1, 30);
        assert.ok(reversing.slice(0, 5).every((value) => Math.abs(value) < 1e-9), '前 5 帧应保持停稳');
        assert.ok(reversing[10]! < 0, '顿挫结束后应开始倒退');
      });

      c.check('reverse-shift-pause-off', 'pause=0 时关闭额外停稳顿挫，仅保留增强制动', () => {
        const state = createVehicleSimState(5, 9, [0]);
        drive(state, 1, 60);
        const noPause = drive(state, -1, 60, { pause: 0 });
        assert.ok(longestZeroRun(noPause) <= 2, 'pause=0 时不应出现额外停稳帧');
      });

      c.check('reverse-shift-tracks-mode', '履带模式不经过反向换挡状态机', () => {
        const state = createVehicleSimState(5, 9, [0]);
        drive(state, 1, 30, undefined, 'tracks');
        drive(state, -1, 10, undefined, 'tracks');
        assert.equal(state.reverseShift, undefined, '履带模式不应留下 reverseShift 状态');
      });
    },
  );
}