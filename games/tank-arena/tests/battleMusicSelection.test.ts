/**
 * 正式版地图自动战斗音乐测试：
 * - 七张地图全部有明确的自动选曲；
 * - 六首保留曲目全部被使用，七张地图只允许一处共用；
 * - 每首自动选曲的烘焙 WAV 真实存在；
 * - GameApp 正式入口已接入「按地图自动选战斗音乐」与动态河流 / 岩浆底图。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  BATTLE_VARIANTS,
  BIOME_BATTLE_MUSIC,
  getBattleMusicForBiome,
} from '../src/battleMusicLab';
import { MAP_CATALOG } from '../src/maps';

const ROOT = process.cwd();
const EXPECTED: Readonly<Record<string, string>> = {
  desert: 'sandstorm-overdrive',
  plains: 'iron-curtain',
  snow: 'cold-steel-in-seven',
  volcano: 'iron-curtain',
  city: 'contact-shock',
  neon: 'heartbeat-contact',
  future: 'endgame-protocol',
};

describe('正式版 · 按地图自动战斗音乐', () => {
  it('七张地图全部有明确的自动选曲', () => {
    const mapBiomes = MAP_CATALOG.map((meta) => meta.biome).sort();
    assert.deepEqual(Object.keys(BIOME_BATTLE_MUSIC).sort(), mapBiomes);
    for (const meta of MAP_CATALOG) {
      const id = getBattleMusicForBiome(meta.biome);
      assert.ok(
        BATTLE_VARIANTS.some((variant) => variant.id === id),
        `${meta.biome} 的选曲 ${id} 不在保留曲目表中`,
      );
      assert.equal(BIOME_BATTLE_MUSIC[meta.biome], id);
    }
  });

  it('选曲映射符合正式版设计：火山口复用铁幕压境，其余地图各用其首选曲目', () => {
    assert.deepEqual({ ...BIOME_BATTLE_MUSIC }, EXPECTED);
  });

  it('六首保留曲目全部被使用，七张地图只有一处共用', () => {
    const used = new Set(Object.values(BIOME_BATTLE_MUSIC));
    assert.equal(used.size, BATTLE_VARIANTS.length, '六首曲目都应至少分配给一张地图');
    assert.equal(Object.keys(BIOME_BATTLE_MUSIC).length, 7, '七张地图都必须有映射');
    assert.equal(Object.keys(BIOME_BATTLE_MUSIC).length - used.size, 1, '七图六曲应只有一处共用');
  });

  it('每首自动选曲的烘焙 WAV 资产真实存在', () => {
    const audioDir = path.join(ROOT, 'public', 'assets', 'maps', 'battle-redesign');
    for (const id of new Set(Object.values(BIOME_BATTLE_MUSIC))) {
      assert.ok(fs.existsSync(path.join(audioDir, `${id}.wav`)), `缺少战斗音乐 ${id}.wav`);
    }
  });

  it('GameApp 已接入自动战斗音乐与动态河流 / 岩浆底图', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src/game/GameApp.ts'), 'utf8');
    assert.match(source, /getBattleMusicForBiome/, '缺少按地图自动选曲调用');
    assert.match(source, /syncBattleMusicForMap/, '缺少进入战场 / 切图时的音乐同步');
    assert.match(source, /startAnimatedTexturedMap/, '缺少河流 / 岩浆动态底图');
    assert.match(source, /mapAnimation\?\.stop\(\)/, '缺少动态底图 RAF 清理');
  });
});