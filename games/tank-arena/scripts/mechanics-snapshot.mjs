/**
 * 游戏数值与机制快照工具（给测试 / 调试 agent）
 *
 * 用项目已有 esbuild 打包 src/game/mechanics.ts，输出全部新增机制的参数快照 JSON：
 *   node scripts/mechanics-snapshot.mjs                 # 打印到 stdout
 *   node scripts/mechanics-snapshot.mjs --out a.json    # 写入文件
 *
 * 输出保持确定性（无时间戳 / 随机数），可直接用于 diff 与回归对比。
 */

import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outFile = outIndex >= 0 ? args[outIndex + 1] : null;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-mechanics-snapshot-'));

try {
  const bundleFile = path.join(tmpDir, 'mechanics.mjs');
  await build({
    entryPoints: [path.join(rootDir, 'src/game/mechanics.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: bundleFile,
    logLevel: 'warning',
  });

  const module = await import(pathToFileURL(bundleFile).href);
  const snapshot = module.createMechanicsSnapshot();
  const json = `${JSON.stringify(snapshot, null, 2)}\n`;

  if (outFile) {
    const target = path.resolve(process.cwd(), outFile);
    fs.writeFileSync(target, json, 'utf8');
    console.log(`机制快照已写入 ${target}（${snapshot.count} 项机制）`);
  } else {
    process.stdout.write(json);
  }
} finally {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // 临时目录清理失败不影响结果
  }
}