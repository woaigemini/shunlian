/**
 * 墙体受击 / 摧毁音效自动化测试
 *
 * 覆盖：
 * 1. 声学画像与素材索引：7 种材质严格取自 WALL_SPECS（DEF / HP / 名称）、35 个烘焙素材索引齐全；
 * 2. 弹道联动：classifyWallHitAudio 与 evaluateHit 一致（7 墙 × 4 武器 0 距离均 >0 伤害，远距未击穿归零）；
 * 3. 受击声：时长随武器威力递增、材质差异、伤害强度缩放、重炮低频更沉、跳弹降级短促；
 * 4. 摧毁声：时长随材质等级递增（木/冰/沙袋 < 砖 < 钢 < 岩 < 堡垒）、厚重材质低频更高、立体声层次；
 * 5. 确定性（同参数逐采样一致）与 WAV 编码；
 * 6. 烘焙素材（public/assets/wall/audio/）与 manifest 完全一致。
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { WALL_SPECS, getWallSpec } from '../src/mapTerrain';
import { WEAPON_CATALOG, WEAPON_ORDER } from '../src/weapons/catalog';
import { evaluateHit } from '../src/weapons/formulas';
import {
  WALL_AUDIO_BRIEF,
  WALL_AUDIO_PROFILES,
  WALL_AUDIO_PROFILE_LIST,
  WALL_AUDIO_SAMPLE_RATE,
  WALL_BAKED_CLIPS,
  WALL_MATERIAL_ORDER,
  WALL_WEAPON_IMPACT,
  WALL_WEAPON_ORDER,
  analyzeWallAudio,
  classifyWallHitAudio,
  encodeWallWav16,
  getWallAudioProfile,
  renderWallClip,
  renderWallDestroyClip,
  renderWallHitClip,
  wallAudioProfileOf,
  wallDestroyDuration,
  wallHitDuration,
  wallMaterialKeyOf,
} from '../src/wallAudio/wallAudio';

import { parseWav } from './helpers/common';
const SR = WALL_AUDIO_SAMPLE_RATE;
const rootDir = process.cwd();

describe('1. 墙体声学画像与素材索引', () => {
  it('7 种材质与 WALL_SPECS 一一对应（wallId / 名称 / DEF / HP 严格一致）', () => {
    assert.equal(WALL_MATERIAL_ORDER.length, 7);
    assert.equal(WALL_AUDIO_PROFILE_LIST.length, 7);
    assert.deepEqual(
      [...WALL_MATERIAL_ORDER],
      WALL_SPECS.map((w) => w.key),
      '声学材质顺序应与 WALL_SPECS 一致（由轻到重）',
    );
    for (const key of WALL_MATERIAL_ORDER) {
      const profile = WALL_AUDIO_PROFILES[key];
      const spec = WALL_SPECS.find((w) => w.key === key)!;
      assert.equal(profile.key, key);
      assert.equal(profile.wallId, spec.id);
      assert.equal(profile.label, spec.name);
      assert.equal(profile.defense, spec.defense);
      assert.equal(profile.hp, spec.hp);
      assert(profile.hardness > 0 && profile.hardness <= 1, `${key} hardness 应在 (0,1]`);
      assert(profile.mass >= 0 && profile.mass <= 1, `${key} mass 应在 [0,1]`);
      if (key === 'bastion') assert(Math.abs(profile.mass - 1) < 1e-9, 'HP 最高的堡垒承重墙 mass 应为 1');
      assert(profile.hitPeak > 0.6 && profile.hitPeak <= 0.9);
      assert(profile.destroyPeak > 0.8 && profile.destroyPeak <= 0.95);
      assert(profile.note.length > 10);

      // ID → 材质键双向映射
      assert.equal(wallMaterialKeyOf(spec.id), key);
      assert.equal(getWallAudioProfile(spec.id), profile);
    }
    // 未知 ID：显式返回 null；播放兜底回退砖石墙（不崩溃）
    assert.equal(wallMaterialKeyOf(999), null);
    assert.equal(getWallAudioProfile(999), null);
    assert.equal(wallAudioProfileOf(999).key, 'brick');
    // 每个墙体的声学画像都引用自身数值（不串表）
    for (const spec of WALL_SPECS) {
      assert.equal(wallAudioProfileOf(spec.id).wallId, spec.id);
    }
  });

  it('武器口径画像与 WEAPON_CATALOG 伤害一致：威力 机枪 < 轻炮 < 标准炮 < 重炮 = 1', () => {
    assert.deepEqual([...WALL_WEAPON_ORDER], [...WEAPON_ORDER]);
    const powers = WALL_WEAPON_ORDER.map((w) => WALL_WEAPON_IMPACT[w].power);
    assert.deepEqual(powers, [...powers].sort((a, b) => a - b));
    assert(powers[0]! > 0 && powers[3]! === 1);
    const heavy = WEAPON_CATALOG['heavy-cannon'];
    for (const w of WALL_WEAPON_ORDER) {
      const p = WALL_WEAPON_IMPACT[w];
      assert(Math.abs(p.power - Math.sqrt(WEAPON_CATALOG[w].damage / heavy.damage)) < 1e-9);
      assert.equal(p.label, WEAPON_CATALOG[w].name);
      assert(p.gain > 0 && p.gain <= 1);
    }
    const scales = WALL_WEAPON_ORDER.map((w) => WALL_WEAPON_IMPACT[w].durationScale);
    assert.deepEqual(scales, [...scales].sort((a, b) => a - b));
    assert.equal(WALL_AUDIO_BRIEF.materials.length, 7);
    assert.equal(WALL_AUDIO_BRIEF.sampleRate, SR);
  });

  it('35 个烘焙素材索引齐全（7 材质 × 4 武器受击 + 7 摧毁），文件名与 ID 唯一', () => {
    assert.equal(WALL_BAKED_CLIPS.length, 7 * 4 + 7);
    assert.equal(new Set(WALL_BAKED_CLIPS.map((c) => c.id)).size, WALL_BAKED_CLIPS.length);
    assert.equal(new Set(WALL_BAKED_CLIPS.map((c) => c.file)).size, WALL_BAKED_CLIPS.length);
    for (const key of WALL_MATERIAL_ORDER) {
      const hits = WALL_BAKED_CLIPS.filter((c) => c.wallKey === key && c.kind === 'hit');
      assert.equal(hits.length, 4);
      assert.deepEqual(hits.map((h) => h.weaponId), [...WALL_WEAPON_ORDER]);
      const destroy = WALL_BAKED_CLIPS.find((c) => c.wallKey === key && c.kind === 'destroy')!;
      assert.equal(destroy.file, `${key}-destroy.wav`);
      assert.equal(destroy.weaponId, null);
    }
  });
});

describe('2. 弹道结算 → 受击音效输入', () => {
  it('0 距离：7 墙 × 4 武器均造成 >0 伤害且未被拦下，与 evaluateHit 完全一致', () => {
    for (const spec of WALL_SPECS) {
      for (const weaponId of WALL_WEAPON_ORDER) {
        const cls = classifyWallHitAudio(spec.id, weaponId, 0);
        const weapon = WEAPON_CATALOG[weaponId];
        const hit = evaluateHit(weapon, spec.defense, { distance: 0 });
        assert.equal(cls.wallId, spec.id);
        assert.equal(cls.material, spec.key);
        assert.equal(cls.weaponId, weaponId);
        assert.equal(cls.weaponLabel, weapon.name);
        assert.equal(cls.damage, hit.damage);
        assert.equal(cls.penetrated, hit.penetrated);
        assert.equal(cls.blocked, hit.blocked);
        assert.ok(cls.damage > 0, `${weapon.name} 对 ${spec.name} 应造成 >0 伤害`);
        assert.equal(cls.blocked, false);
        assert(cls.damageRatio > 0 && cls.damageRatio <= 1);
        assert(cls.strength >= 0.5 && cls.strength <= 1);
      }
    }
  });

  it('超出射程 / 距离衰减后伤害归零：blocked 时 strength=0（对应跳弹软声）', () => {
    // 机枪打岩石山体墙：有效射程 8 格，约 9 格外穿深衰减到 0.4 阈值以下 → 未击穿
    const rock = WALL_SPECS.find((w) => w.key === 'rock')!;
    const far = classifyWallHitAudio(rock.id, 'machine-gun', 30);
    assert.equal(far.damage, 0);
    assert.equal(far.blocked, true);
    assert.equal(far.penetrated, false);
    assert.equal(far.strength, 0);
    // 标准炮 19 格有效射程内对任意墙体仍保持满穿伤害
    for (const spec of WALL_SPECS) {
      const near = classifyWallHitAudio(spec.id, 'standard-cannon', 19);
      assert.equal(near.damage, WEAPON_CATALOG['standard-cannon'].damage);
      assert.equal(near.penetrated, true);
      assert.equal(near.strength, 1);
    }
  });
});

describe('3. 墙体受击声渲染', () => {
  it('受击时长严格等于 wallHitDuration，且同一材质随武器威力严格递增', () => {
    for (const spec of WALL_SPECS) {
      const durations: number[] = [];
      for (const weaponId of WALL_WEAPON_ORDER) {
        const expected = wallHitDuration(spec.id, weaponId);
        const clip = renderWallHitClip({ wallId: spec.id, weaponId, sampleRate: SR });
        assert(Math.abs(clip.duration - expected) <= 1 / SR + 1e-9, `${spec.name} × ${weaponId} 时长不符`);
        assert.equal(clip.left.length, Math.round(expected * SR));
        assert.equal(clip.left.length, clip.right.length);
        const stats = analyzeWallAudio(clip);
        const profile = wallAudioProfileOf(spec.id);
        assert(Math.abs(stats.peak - profile.hitPeak) < 1e-3, `${spec.name} × ${weaponId} 峰值应归一化到 ${profile.hitPeak}`);
        assert(stats.rms > 0.03 && stats.rms < 0.5, `${spec.name} × ${weaponId} 响度应在合理范围（实际 ${stats.rms}）`);
        durations.push(clip.duration);
      }
      for (let i = 1; i < durations.length; i += 1) {
        assert(durations[i]! > durations[i - 1]!, `${spec.name} 受击时长应随武器威力递增：${durations.join(' → ')}`);
      }
    }
  });

  it('7 种材质受击声两两可区分（标准炮样本互不相同）', () => {
    const rendered = WALL_MATERIAL_ORDER.map((key) => {
      const profile = WALL_AUDIO_PROFILES[key];
      return renderWallHitClip({ wallId: profile.wallId, weaponId: 'standard-cannon', sampleRate: SR });
    });
    for (let i = 0; i < rendered.length; i += 1) {
      for (let j = i + 1; j < rendered.length; j += 1) {
        const a = rendered[i]!;
        const b = rendered[j]!;
        let diff = 0;
        const n = Math.min(a.left.length, b.left.length);
        for (let k = 0; k < n; k += 37) diff += Math.abs(a.left[k]! - b.left[k]!);
        assert(diff > 0.5, `${WALL_MATERIAL_ORDER[i]} 与 ${WALL_MATERIAL_ORDER[j]} 受击声不应雷同`);
      }
    }
  });

  it('口径低频特征：钢 / 岩 / 堡垒的重炮受击低频占比高于机枪；格挡软声更短更轻', () => {
    for (const key of ['steel', 'rock', 'bastion'] as const) {
      const id = WALL_AUDIO_PROFILES[key].wallId;
      const mg = analyzeWallAudio(renderWallHitClip({ wallId: id, weaponId: 'machine-gun', sampleRate: SR }));
      const heavy = analyzeWallAudio(renderWallHitClip({ wallId: id, weaponId: 'heavy-cannon', sampleRate: SR }));
      assert(heavy.lowRatio > mg.lowRatio, `${key} 重炮受击低频占比应高于机枪：${heavy.lowRatio} vs ${mg.lowRatio}`);
    }
    const id = WALL_AUDIO_PROFILES.brick.wallId;
    const full = renderWallHitClip({ wallId: id, weaponId: 'standard-cannon', sampleRate: SR });
    const soft = renderWallHitClip({ wallId: id, weaponId: 'standard-cannon', damage: 0, blocked: true, sampleRate: SR });
    const fullStats = analyzeWallAudio(full);
    const softStats = analyzeWallAudio(soft);
    assert(Math.abs(soft.duration - 0.14) < 1e-9, '跳弹软声应为 0.14s 短促提示');
    assert(Math.abs(softStats.peak - 0.55) < 1e-3, '跳弹软声峰值应为 0.55');
    assert(softStats.peak < fullStats.peak, '跳弹软声应明显弱于正常受击');
  });

  it('伤害比例缩放受击强度：同一武器同一墙体，重创样本与轻伤样本不同', () => {
    const id = WALL_AUDIO_PROFILES.steel.wallId;
    const full = renderWallHitClip({ wallId: id, weaponId: 'standard-cannon', damage: 240, penetrated: true, sampleRate: SR });
    const low = renderWallHitClip({ wallId: id, weaponId: 'standard-cannon', damage: 60, penetrated: false, sampleRate: SR });
    let diff = 0;
    const n = Math.min(full.left.length, low.left.length);
    for (let k = 0; k < n; k += 17) diff += Math.abs(full.left[k]! - low.left[k]!);
    assert(diff > 0.5, '不同伤害强度的受击声应产生可闻差异');
  });

  it('确定性：同参数两次渲染逐采样一致；variantSeed 改变随机细节', () => {
    const id = WALL_AUDIO_PROFILES.rock.wallId;
    const a = renderWallHitClip({ wallId: id, weaponId: 'heavy-cannon', sampleRate: SR });
    const b = renderWallHitClip({ wallId: id, weaponId: 'heavy-cannon', sampleRate: SR });
    assert.equal(a.left.length, b.left.length);
    for (let i = 0; i < a.left.length; i += 101) {
      assert.equal(a.left[i], b.left[i]);
      assert.equal(a.right[i], b.right[i]);
    }
    const c = renderWallHitClip({ wallId: id, weaponId: 'heavy-cannon', sampleRate: SR, variantSeed: 3 });
    let diff = 0;
    for (let i = 0; i < a.left.length; i += 101) diff += Math.abs(a.left[i]! - c.left[i]!);
    assert(diff > 0.05, '不同 variantSeed 应改变受击声细节');
  });
});

describe('4. 墙体摧毁声渲染', () => {
  it('摧毁时长严格等于 wallDestroyDuration，并按材质等级递增（木/冰/沙袋 < 砖 < 钢 < 岩 < 堡垒）', () => {
    const durations = WALL_MATERIAL_ORDER.map((key) => {
      const profile = WALL_AUDIO_PROFILES[key];
      const clip = renderWallDestroyClip({ wallId: profile.wallId, sampleRate: SR });
      const expected = wallDestroyDuration(profile.wallId);
      assert.equal(expected, profile.destroyDuration);
      assert(Math.abs(clip.duration - expected) <= 1 / SR + 1e-9, `${key} 摧毁时长不符`);
      assert.equal(clip.left.length, Math.round(expected * SR));
      const stats = analyzeWallAudio(clip);
      assert(Math.abs(stats.peak - profile.destroyPeak) < 1e-3, `${key} 摧毁声峰值应归一化到 ${profile.destroyPeak}`);
      assert(stats.rms > 0.03 && stats.rms < 0.5, `${key} 摧毁声响度应在合理范围（实际 ${stats.rms}）`);
      return clip.duration;
    });
    // 非递减 + 重型结构严格更长
    for (let i = 1; i < durations.length; i += 1) {
      assert(durations[i]! >= durations[i - 1]!, `${WALL_MATERIAL_ORDER[i]} 摧毁时长不应短于上一档`);
    }
    assert(durations[1]! > durations[0]!, '冰晶薄墙摧毁应长于木箱栅栏');
    assert(durations[3]! > durations[2]!, '砖石墙摧毁应长于沙袋工事');
    assert(durations[4]! > durations[3]!, '合金防爆墙摧毁应长于砖石墙');
    assert(durations[5]! > durations[4]!, '岩石山体墙摧毁应长于合金防爆墙');
    assert(durations[6]! > durations[5]!, '堡垒承重墙摧毁应长于岩石山体墙');
    assert(durations[6]! >= 2.5, '堡垒承重墙摧毁应为长时塌毁（≥2.5s）');
  });

  it('厚重材质（岩石 / 堡垒）摧毁低频占比高于轻质材质（木 / 砖），且具立体声层次', () => {
    const stats = Object.fromEntries(
      WALL_MATERIAL_ORDER.map((key) => {
        const profile = WALL_AUDIO_PROFILES[key];
        return [key, analyzeWallAudio(renderWallDestroyClip({ wallId: profile.wallId, sampleRate: SR }))];
      }),
    );
    assert(stats.rock.lowRatio > stats.wood.lowRatio, '岩石山体墙应有更重的低频余震');
    assert(stats.bastion.lowRatio > stats.wood.lowRatio, '堡垒承重墙应有更重的低频余震');
    assert(stats.rock.lowRatio > stats.brick.lowRatio, '岩石山体墙低频应高于砖石墙');
    assert(stats.bastion.lowRatio > stats.brick.lowRatio, '堡垒承重墙低频应高于砖石墙');
    for (const key of WALL_MATERIAL_ORDER) {
      assert(stats[key].stereoCorrelation < 0.995, `${key} 摧毁声应具左右声像层次（实测 ${stats[key].stereoCorrelation}）`);
    }
  });

  it('7 种材质摧毁声两两可区分；统一入口 renderWallClip 与专用入口完全一致', () => {
    const rendered = WALL_MATERIAL_ORDER.map((key) => {
      const id = WALL_AUDIO_PROFILES[key].wallId;
      return renderWallDestroyClip({ wallId: id, sampleRate: SR });
    });
    for (let i = 0; i < rendered.length; i += 1) {
      for (let j = i + 1; j < rendered.length; j += 1) {
        let diff = 0;
        const n = Math.min(rendered[i]!.left.length, rendered[j]!.left.length);
        for (let k = 0; k < n; k += 43) diff += Math.abs(rendered[i]!.left[k]! - rendered[j]!.left[k]!);
        assert(diff > 0.5, `${WALL_MATERIAL_ORDER[i]} 与 ${WALL_MATERIAL_ORDER[j]} 摧毁声不应雷同`);
      }
    }
    const id = WALL_AUDIO_PROFILES['ice-wall'].wallId;
    const viaUnified = renderWallClip('destroy', { wallId: id, sampleRate: SR });
    const direct = renderWallDestroyClip({ wallId: id, sampleRate: SR });
    assert.deepEqual(Array.from(viaUnified.left), Array.from(direct.left));
    const hitUnified = renderWallClip('hit', { wallId: id, weaponId: 'light-cannon', sampleRate: SR });
    const hitDirect = renderWallHitClip({ wallId: id, weaponId: 'light-cannon', sampleRate: SR });
    assert.deepEqual(Array.from(hitUnified.left), Array.from(hitDirect.left));
  });
});

describe('5. WAV 编码与烘焙素材一致性', () => {
  it('encodeWallWav16 输出合法 16-bit 立体声 PCM WAV 头', () => {
    const clip = renderWallHitClip({ wallId: WALL_AUDIO_PROFILES.wood.wallId, weaponId: 'machine-gun', sampleRate: SR });
    const bytes = encodeWallWav16(clip);
    assert.equal(bytes.length, 44 + clip.left.length * 4);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tag = (off: number): string => String.fromCharCode(...bytes.subarray(off, off + 4));
    assert.equal(tag(0), 'RIFF');
    assert.equal(tag(8), 'WAVE');
    assert.equal(tag(12), 'fmt ');
    assert.equal(tag(36), 'data');
    assert.equal(view.getUint16(20, true), 1);
    assert.equal(view.getUint16(22, true), 2);
    assert.equal(view.getUint32(24, true), SR);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(view.getUint32(40, true), clip.left.length * 4);
  });

  it('public/assets/wall/audio：35 个 WAV 与 wall-audio-manifest.json 完全一致', () => {
    const dir = path.join(rootDir, 'public', 'assets', 'wall', 'audio');
    const manifestPath = path.join(dir, 'wall-audio-manifest.json');
    assert(fs.existsSync(manifestPath), '缺少 wall-audio-manifest.json，请运行 npm run bake:wall-audio');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      meta: { sampleRate: number; channels: number; bitDepth: number; previewPage: string };
      order: string[];
      profiles: Record<string, { defense: number; hp: number; wallId: number }>;
      clips: Record<
        string,
        {
          id: string;
          kind: string;
          wallId: number;
          wallKey: string;
          weaponId: string | null;
          file: string;
          duration: number;
          stats: { peak: number; rms: number; lowRatio: number };
        }
      >;
      diagnostics: { clipCount: number; failures: string[]; hitDurationOk: boolean; destroyOrderOk: boolean; heavyLowOk: boolean };
    };
    assert.equal(manifest.meta.sampleRate, SR);
    assert.equal(manifest.meta.channels, 2);
    assert.equal(manifest.meta.bitDepth, 16);
    assert.equal(manifest.meta.previewPage, '/wall-audio.html');
    assert.equal(manifest.order.length, 35);
    assert.equal(Object.keys(manifest.clips).length, 35);
    assert.deepEqual(manifest.diagnostics.failures, []);
    assert.equal(manifest.diagnostics.hitDurationOk, true);
    assert.equal(manifest.diagnostics.destroyOrderOk, true);
    assert.equal(manifest.diagnostics.heavyLowOk, true);
    assert.equal(manifest.diagnostics.clipCount, 35);
    assert.deepEqual(Object.keys(manifest.profiles).sort(), [...WALL_MATERIAL_ORDER].sort());

    const wavFiles = fs.readdirSync(dir).filter((f) => f.endsWith('.wav'));
    assert.equal(wavFiles.length, 35, '烘焙目录应有且仅有 35 个 WAV');

    for (const key of WALL_MATERIAL_ORDER) {
      const p = manifest.profiles[key]!;
      const spec = getWallSpec(WALL_AUDIO_PROFILES[key].wallId)!;
      assert.equal(p.wallId, spec.id);
      assert.equal(p.defense, spec.defense);
      assert.equal(p.hp, spec.hp);
    }

    for (const info of WALL_BAKED_CLIPS) {
      const entry = manifest.clips[info.id];
      assert(entry, `manifest 缺少 ${info.id}`);
      assert.equal(entry.kind, info.kind);
      assert.equal(entry.wallId, info.wallId);
      assert.equal(entry.wallKey, info.wallKey);
      assert.equal(entry.weaponId, info.weaponId);
      assert.equal(entry.file, info.file);
      const file = path.join(dir, info.file);
      assert(fs.existsSync(file), `缺少烘焙文件 ${info.file}`);
      const wav = parseWav(file);
      assert.equal(wav.channels, 2);
      assert.equal(wav.sampleRate, SR);
      assert.equal(wav.bitDepth, 16);
      assert.equal(wav.frames, Math.round(entry.duration * SR), `${info.file} 帧数与时长不一致`);
      const expectedDuration =
        info.kind === 'hit'
          ? wallHitDuration(info.wallId, info.weaponId!)
          : wallDestroyDuration(info.wallId);
      assert(Math.abs(wav.frames / SR - expectedDuration) <= 1 / SR + 1e-9, `${info.file} 时长不符`);
      assert(Math.abs(wav.peak - entry.stats.peak) < 0.01, `${info.file} 峰值与 manifest 不一致`);
      assert(wav.peak <= 0.96, `${info.file} 峰值过高`);
      assert(wav.rms > 0.02, `${info.file} 响度过低`);
    }
  });
});
