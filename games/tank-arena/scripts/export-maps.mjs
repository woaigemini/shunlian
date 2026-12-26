/**
 * 将 7 张独立主题地图分别导出为独立 JSON 文件到项目根目录 maps/ 下：
 *   maps/desert.json  maps/plains.json  maps/snow.json  maps/volcano.json
 *   maps/city.json    maps/neon.json    maps/future.json
 *
 * 每张地图本身也是 src/maps/ 下的独立 TS 模块；此脚本方便外部程序直接读取分离的地图文件。
 * 运行方式：node scripts/export-maps.mjs
 */

import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(rootDir, 'maps');
fs.mkdirSync(outDir, { recursive: true });

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-export-maps-'));
const entryFile = path.join(tmpDir, 'entry.ts');
fs.writeFileSync(
  entryFile,
  `export { MAP_CATALOG } from ${JSON.stringify(path.join(rootDir, 'src/maps/index.ts'))};\n` +
    `export { serializeMap } from ${JSON.stringify(path.join(rootDir, 'src/mapModel.ts'))};\n`,
  'utf8',
);

try {
  await build({
    entryPoints: [entryFile],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile: path.join(tmpDir, 'bundle.mjs'),
    logLevel: 'warning',
  });

  const mod = await import(pathToFileURL(path.join(tmpDir, 'bundle.mjs')).href);
  for (const meta of mod.MAP_CATALOG) {
    const map = meta.build();
    const json = mod.serializeMap(map);
    const outFile = path.join(outDir, `${meta.biome}.json`);
    fs.writeFileSync(outFile, json, 'utf8');
    console.log(`已导出独立地图：maps/${meta.biome}.json（${map.name}，${map.width}×${map.height} 格）`);
  }
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
