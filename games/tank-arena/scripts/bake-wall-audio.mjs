/**
 * 墙体受击 / 摧毁音效烘焙脚本（Node 离线渲染，无需浏览器）
 *
 * 用法：npm run bake:wall-audio   （或 node scripts/bake-wall-audio.mjs）
 *
 * 输出目录：public/assets/wall/audio/（44.1kHz / 16-bit / 立体声 WAV，共 35 个）
 * - 7 种材质 × 4 种武器受击（28 个）：
 *   <material>-hit-<weapon>.wav  如 wood-hit-heavy-cannon.wav / steel-hit-machine-gun.wav
 *   参数全部取自 src/mapTerrain.ts（WALL_SPECS）与 src/weapons/catalog.ts（WEAPON_CATALOG）
 * - 7 种材质摧毁（7 个）：
 *   <material>-destroy.wav       如 brick-destroy.wav / bastion-destroy.wav
 * 以及 wall-audio-manifest.json（文件索引、声学画像、时长规则、质检指标）。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'wall', 'audio');
fs.mkdirSync(OUT_DIR, { recursive: true });

const tmpBundle = path.join(os.tmpdir(), `wall-audio-bundle-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `
      export * from './src/wallAudio/wallAudio.ts';
      export * from './src/mapTerrain.ts';
      export * from './src/weapons/catalog.ts';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: tmpBundle,
  logLevel: 'silent',
});

const SR = 44100;
const failures = [];

try {
  const mod = await import(pathToFileURL(tmpBundle).href);
  const brief = mod.WALL_AUDIO_BRIEF;

  console.log('[bake-wall-audio] 渲染墙体受击 / 摧毁音效 →', OUT_DIR);
  console.log(
    `[bake-wall-audio] 材质 ${mod.WALL_MATERIAL_ORDER.length} 种 · 武器 ${mod.WALL_WEAPON_ORDER.length} 种 · 素材 ${mod.WALL_BAKED_CLIPS.length} 个`,
  );
  console.log(
    `[bake-wall-audio] 墙体数值：${mod.WALL_MATERIAL_ORDER.map((k) => {
      const p = mod.WALL_AUDIO_PROFILES[k];
      return `${p.label} DEF${p.defense}/HP${p.hp}`;
    }).join(' · ')}`,
  );

  const clips = {};
  const profiles = {};
  for (const key of mod.WALL_MATERIAL_ORDER) {
    const p = mod.WALL_AUDIO_PROFILES[key];
    profiles[key] = {
      key: p.key,
      wallId: p.wallId,
      label: p.label,
      defense: p.defense,
      hp: p.hp,
      hardness: Number(p.hardness.toFixed(4)),
      mass: Number(p.mass.toFixed(4)),
      hitBaseDuration: p.hitDuration,
      destroyDuration: p.destroyDuration,
      destroyLowHz: p.destroyLowHz,
      destroySubHz: p.destroySubHz,
      note: p.note,
    };
  }

  const saved = [];
  for (const info of mod.WALL_BAKED_CLIPS) {
    const options = {
      wallId: info.wallId,
      ...(info.weaponId ? { weaponId: info.weaponId } : {}),
      sampleRate: SR,
    };
    const audio = mod.renderWallClip(info.kind, options);
    const stats = mod.analyzeWallAudio(audio);
    const bytes = mod.encodeWallWav16(audio);
    const expected = 44 + audio.left.length * 4;
    if (bytes.length !== expected) failures.push(`${info.file}: WAV 字节数不符`);
    for (let i = 0; i < audio.left.length; i += 1) {
      if (!Number.isFinite(audio.left[i]) || !Number.isFinite(audio.right[i])) {
        failures.push(`${info.file}: 含 NaN/Infinity`);
        break;
      }
    }
    if (stats.peak > 0.96) failures.push(`${info.file}: 峰值过高 peak=${stats.peak}`);
    if (stats.rms < 0.008) failures.push(`${info.file}: 响度过低 rms=${stats.rms}`);
    if (stats.rms > 0.55) failures.push(`${info.file}: 响度过高 rms=${stats.rms}`);
    const expectedDuration =
      info.kind === 'hit'
        ? mod.wallHitDuration(info.wallId, info.weaponId)
        : mod.wallDestroyDuration(info.wallId);
    if (Math.abs(audio.duration - expectedDuration) > 1 / SR + 1e-6) {
      failures.push(`${info.file}: 时长 ${audio.duration} 与预期 ${expectedDuration} 不符`);
    }
    fs.writeFileSync(path.join(OUT_DIR, info.file), Buffer.from(bytes));
    console.log(
      `  [wav] ${info.file.padEnd(34)} ${(bytes.length / 1024).toFixed(0).padStart(5)} KB  ${audio.duration
        .toFixed(3)
        .padStart(6)}s peak=${stats.peak.toFixed(3)} rms=${stats.rms.toFixed(3)} low=${stats.lowRatio.toFixed(3)}`,
    );
    const entry = {
      id: info.id,
      kind: info.kind,
      wallId: info.wallId,
      wallKey: info.wallKey,
      weaponId: info.weaponId,
      label: info.label,
      file: info.file,
      drivenBy: info.drivenBy,
      note: info.note,
      duration: Number(audio.duration.toFixed(6)),
      stats,
    };
    clips[info.id] = entry;
    saved.push(entry);
  }

  // ── 质检：同一材质受击时长随武器威力递增；摧毁时长随材质等级递增；材质之间声学可区分 ──
  const hitDurationOk = mod.WALL_MATERIAL_ORDER.every((key) => {
    const wallId = mod.WALL_AUDIO_PROFILES[key].wallId;
    const ds = mod.WALL_WEAPON_ORDER.map((w) => mod.wallHitDuration(wallId, w));
    for (let i = 1; i < ds.length; i += 1) {
      if (!(ds[i] > ds[i - 1])) return false;
    }
    return true;
  });
  if (!hitDurationOk) failures.push('同一材质的受击时长应随武器威力（机枪 < 轻炮 < 标准炮 < 重炮）递增');

  const destroyDurations = mod.WALL_MATERIAL_ORDER.map((k) => mod.WALL_AUDIO_PROFILES[k].destroyDuration);
  let destroyOrderOk = true;
  for (let i = 1; i < destroyDurations.length; i += 1) {
    if (destroyDurations[i] < destroyDurations[i - 1]) destroyOrderOk = false;
  }
  if (!(destroyDurations[4] > destroyDurations[3] && destroyDurations[5] > destroyDurations[4] && destroyDurations[6] > destroyDurations[5])) {
    destroyOrderOk = false;
  }
  if (!destroyOrderOk) failures.push('摧毁时长应随材质等级递增（砖 < 钢 < 岩 < 堡垒，低耐久工事不高于砖）');

  // 每种材质受击 / 摧毁声互不相同（取样点对比）
  const signatures = new Set();
  for (const key of mod.WALL_MATERIAL_ORDER) {
    const audio = mod.renderWallHitClip({
      wallId: mod.WALL_AUDIO_PROFILES[key].wallId,
      weaponId: 'standard-cannon',
      sampleRate: SR,
    });
    const probe = [0.1, 0.25, 0.4].map((u) => audio.left[Math.floor(audio.left.length * u)] ?? 0);
    signatures.add(probe.map((v) => v.toFixed(3)).join(','));
  }
  if (signatures.size !== mod.WALL_MATERIAL_ORDER.length) failures.push('不同材质的受击声不应完全相同');

  // 厚重材质（岩 / 堡垒）的摧毁低频能量应明显高于轻质材质（木 / 冰）
  const lowRatios = Object.fromEntries(
    mod.WALL_MATERIAL_ORDER.map((key) => [key, clips[`${key}-destroy`].stats.lowRatio]),
  );
  const heavyLowOk =
    lowRatios.bastion > lowRatios.wood && lowRatios.rock > lowRatios.wood && lowRatios.bastion > lowRatios.brick;
  if (!heavyLowOk) failures.push(`厚重材质摧毁低频占比应高于轻质材质：${JSON.stringify(lowRatios)}`);

  const manifest = {
    meta: {
      title: '墙体受击与摧毁音效',
      sampleRate: SR,
      channels: 2,
      bitDepth: 16,
      previewPage: '/wall-audio.html',
      designSource: 'src/mapTerrain.ts（WALL_SPECS）· src/weapons/catalog.ts（WEAPON_CATALOG）· src/weapons/formulas.ts（evaluateHit）',
      synthKernel: 'src/wallAudio/wallAudio.ts',
      player: 'src/wallAudio/wallAudioPlayer.ts',
      bakeScript: 'scripts/bake-wall-audio.mjs',
      style: brief.style,
    },
    brief,
    profiles,
    order: mod.WALL_BAKED_CLIPS.map((c) => c.id),
    clips,
    diagnostics: {
      clipCount: saved.length,
      hitDurationOk,
      destroyOrderOk,
      heavyLowOk,
      destroyLowRatios: lowRatios,
      failures,
    },
  };
  fs.writeFileSync(path.join(OUT_DIR, 'wall-audio-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`\n[bake-wall-audio] 已写入 ${saved.length} 个 WAV + wall-audio-manifest.json`);
  console.log(
    `[bake-wall-audio] 质检：hitDurationOk=${hitDurationOk} · destroyOrderOk=${destroyOrderOk} · heavyLowOk=${heavyLowOk}（低频占比 木 ${lowRatios.wood} → 堡垒 ${lowRatios.bastion}）`,
  );
  if (failures.length > 0) {
    console.error('\n[bake-wall-audio] 质检未通过：');
    for (const f of failures) console.error('  -', f);
    process.exitCode = 1;
  } else {
    console.log('[bake-wall-audio] 全部质检通过');
  }
} finally {
  try {
    fs.rmSync(tmpBundle, { force: true });
  } catch {
    // 临时打包文件清理失败不影响结果
  }
}
