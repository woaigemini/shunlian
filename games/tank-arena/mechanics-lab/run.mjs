/**
 * mechanics-lab 运行入口（零新增依赖）
 *
 * 用项目已有 esbuild 把 mechanics-lab/src/main.ts 打包成 Node ESM 并执行：
 *   node mechanics-lab/run.mjs             跑全部检查 + 生成报告
 *   node mechanics-lab/run.mjs --render    仅重渲染报告
 *
 * 本目录只读游戏现有模块，不修改 src/ 下任何游戏代码。
 */

import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const labDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(labDir, '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-mechanics-lab-'));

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
    env: { ...process.env, MECHANICS_LAB_DIR: labDir },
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