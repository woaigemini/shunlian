/**
 * 测试运行器（零新增依赖）：
 * 用项目已有的 esbuild 将 tests/ 下的 .test.ts 打包为 Node 可执行 ESM（自动解析 TS 无扩展名 import），
 * 再交给 Node 内置 test runner（node --test）执行，最后清理临时目录。
 */

import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectTestFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectTestFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out.sort();
}

const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const testFiles =
  args.length > 0
    ? args.map((a) => path.resolve(rootDir, a))
    : collectTestFiles(path.join(rootDir, 'tests'));

if (testFiles.length === 0) {
  console.log('未找到测试文件（tests/**/*.test.ts）');
  process.exit(0);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-unit-tests-'));
let exitCode = 1;

try {
  await build({
    entryPoints: testFiles,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outdir: tmpDir,
    outExtension: { '.js': '.mjs' },
    logLevel: 'warning',
    // AudioWorklet 处理器通过 Vite 的 ?worker&url 导入取 URL；Node 测试环境不加载音频，桩成空字符串即可
    plugins: [
      {
        name: 'stub-worker-url',
        setup(b) {
          b.onResolve({ filter: /\?worker&url$/ }, (a) => ({ path: a.path, namespace: 'worker-url-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'worker-url-stub' }, () => ({ contents: 'export default "";', loader: 'js' }));
        },
      },
    ],
  });

  const compiled = fs
    .readdirSync(tmpDir)
    .filter((f) => f.endsWith('.mjs'))
    .sort()
    .map((f) => path.join(tmpDir, f));

  const result = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=spec', ...compiled],
    { stdio: 'inherit', cwd: rootDir },
  );
  exitCode = result.status ?? 1;
} finally {
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {
    // 临时目录清理失败不影响测试结果
  }
}

process.exit(exitCode);
