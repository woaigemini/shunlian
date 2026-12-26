/**
 * 临时校验脚本：验证 2D 坦克联机锁步的镜像一致性。
 *
 * 模拟两个客户端：
 * - Host：player = A（左侧），enemy = B（右侧）
 * - Guest：player = B（左侧），enemy = A（右侧）
 * 两边使用相同地图、相同蓝图、确定性模式、固定 1/60s 步长。
 * 每个固定帧：
 * - Host 的 A 输入来自 host 本地；B 输入来自 guest 远端并做镜像换算
 * - Guest 的 B 输入来自 guest 本地；A 输入来自 host 远端并做镜像换算
 * 期望：Guest 世界始终是 Host 世界的左右镜像。
 */
import { buildMapByBiome } from '../src/maps/index';
import { GameSim } from '../src/game/sim';
import { createDefaultUnitBlueprint } from '../src/unit';
import { mirrorInput, type OnlineInputSnapshot } from '../src/net/onlineTypes';

const biome = 'desert';
const host = new GameSim({
  map: buildMapByBiome(biome),
  playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
  enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
  deterministic: true,
});
const guest = new GameSim({
  map: buildMapByBiome(biome),
  playerBlueprint: createDefaultUnitBlueprint('medium-tank'),
  enemyBlueprint: createDefaultUnitBlueprint('medium-tank'),
  deterministic: true,
});

const width = host.map.width;

type Vec = { x: number; y: number };

function aimAt(self: Vec, target: Vec, frame: number): Vec {
  const wobble = Math.sin(frame * 0.04) * 2.4;
  return { x: target.x + wobble, y: target.y - 1.2 + Math.cos(frame * 0.03) * 1.2 };
}

function localInput(self: Vec, target: Vec, frame: number): OnlineInputSnapshot {
  const cycle = Math.floor(frame / 90) % 4;
  const drive = cycle === 0 ? 1 : cycle === 1 ? 0.55 : cycle === 2 ? -0.3 : 0.8;
  const turn = Math.sin(frame * 0.03) * 0.7;
  return {
    intent: { drive, turn, leftTrack: 0, rightTrack: 0 },
    mouseAim: aimAt(self, target, frame),
    fireHeld: frame > 90,
    detectorHeld: frame % 240 > 120,
  };
}

function nearly(a: number, b: number, tol = 0.02): boolean {
  return Math.abs(a - b) <= tol;
}

function mirrorDiff(label: string, a: Vec, b: Vec, angleA: number, angleB: number): string | null {
  const mx = width - b.x;
  const angleMirrored = Math.atan2(Math.sin(Math.PI - angleB), Math.cos(Math.PI - angleB));
  if (!nearly(a.x, mx, 0.05) || !nearly(a.y, b.y, 0.05) || !nearly(Math.cos(angleA), Math.cos(angleMirrored), 0.05)) {
    return `${label}: host=(${a.x.toFixed(2)},${a.y.toFixed(2)},${angleA.toFixed(3)}) guestMirror=(${mx.toFixed(2)},${b.y.toFixed(2)},${angleMirrored.toFixed(3)})`;
  }
  return null;
}

let failed = false;
for (let frame = 0; frame < 900; frame += 1) {
  const aInput = localInput(host.playerSim, host.enemySim, frame);
  const bInput = localInput(guest.playerSim, guest.enemySim, frame);
  const bForHost = mirrorInput(bInput, width);
  const aForGuest = mirrorInput(aInput, width);

  host.step({
    dt: 1 / 60,
    chassisIntent: aInput.intent,
    mouseAim: aInput.mouseAim,
    fireHeld: aInput.fireHeld,
    detectorHeld: aInput.detectorHeld,
    enemyControlled: true,
    enemyChassisIntent: bForHost.intent,
    enemyMouseAim: bForHost.mouseAim,
    enemyFireHeld: bForHost.fireHeld,
    enemyDetectorHeld: bForHost.detectorHeld,
  });
  guest.step({
    dt: 1 / 60,
    chassisIntent: bInput.intent,
    mouseAim: bInput.mouseAim,
    fireHeld: bInput.fireHeld,
    detectorHeld: bInput.detectorHeld,
    enemyControlled: true,
    enemyChassisIntent: aForGuest.intent,
    enemyMouseAim: aForGuest.mouseAim,
    enemyFireHeld: aForGuest.fireHeld,
    enemyDetectorHeld: aForGuest.detectorHeld,
  });

  host.drainEvents();
  guest.drainEvents();

  if (frame % 15 === 0 || frame === 899) {
    const d1 = mirrorDiff('A', host.playerSim, guest.enemySim, host.playerSim.hullAngle, guest.enemySim.hullAngle);
    const d2 = mirrorDiff('B', host.enemySim, guest.playerSim, host.enemySim.hullAngle, guest.playerSim.hullAngle);
    const hp1 = host.player.life.hp - guest.enemy.life.hp;
    const hp2 = host.enemy.life.hp - guest.player.life.hp;
    if (d1 || d2 || Math.abs(hp1) > 0.5 || Math.abs(hp2) > 0.5) {
      console.error(`FAIL frame ${frame}`);
      if (d1) console.error(' ', d1);
      if (d2) console.error(' ', d2);
      if (Math.abs(hp1) > 0.5) console.error(' A hp', host.player.life.hp, guest.enemy.life.hp);
      if (Math.abs(hp2) > 0.5) console.error(' B hp', host.enemy.life.hp, guest.player.life.hp);
      failed = true;
      break;
    }
  }
}

if (!failed) {
  console.log('PASS: 900 帧内双方世界保持左右镜像一致');
  console.log(
    `host A=(${host.playerSim.x.toFixed(1)},${host.playerSim.y.toFixed(1)}) hp=${host.player.life.hp.toFixed(0)}`,
    `B=(${host.enemySim.x.toFixed(1)},${host.enemySim.y.toFixed(1)}) hp=${host.enemy.life.hp.toFixed(0)}`,
  );
  console.log(`shells host=${host.shells.length} guest=${guest.shells.length}`);
}