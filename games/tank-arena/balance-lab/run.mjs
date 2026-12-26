/**
 * balance-lab 运行入口（零新增依赖）：
 * 用项目已有 esbuild 把 balance-lab/src/main.ts 打包成 Node ESM 并执行。
 *
 * 用法（在项目根目录）：
 *   node balance-lab/run.mjs             # 完整平衡性测试（静态分析 + 动态对战矩阵）
 *   node balance-lab/run.mjs --quick     # 快速模式（减少随机种子 / 场景数量）
 *   node balance-lab/run.mjs --no-sim    # 只跑静态分析（秒级）
 *
 * 本目录只读游戏现有模块，不修改 src/ 下任何游戏代码。
 */

import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const labDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(labDir, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-balance-lab-'));

let exitCode = 1;
try {
  await build({
    entryPoints: [path.join(labDir, 'src/main.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outdir: tmpDir,
    outExtension: { '.js': '.mjs' },
    logLevel: 'warning',
  });

  const outFile = path.join(tmpDir, 'main.mjs');
  const result = spawnSync(process.execPath, [outFile, ...process.argv.slice(2)], {
    stdio: 'inherit',
    cwd: rootDir,
    env: { ...process.env, BALANCE_LAB_DIR: labDir },
  });
  exitCode = result.status ?? 1;
} finally {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // 清理失败不影响结果
  }
}

process.exit(exitCode);
