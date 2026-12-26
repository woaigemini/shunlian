/**
 * 调试参数代码落盘小服务（跨域可用，零第三方依赖）
 *
 * 用途：当浏览器里的测试网页点击「写入代码默认参数」时，把当前调试参数写进项目代码文件：
 *   src/unit/savedDebugDefaults.ts
 * 使代码本身永久记住这套参数（不依赖浏览器 localStorage）。
 *
 * 启动方式：
 *   npm run save:debug-defaults
 *   或 node scripts/debug-defaults-save-server.mjs （默认监听 127.0.0.1:5290，可用环境变量 SAVE_PORT 覆盖）
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targetFile = path.join(rootDir, 'src/unit/savedDebugDefaults.ts');
const tmpFile = `${targetFile}.tmp`;
const port = Number(process.env.SAVE_PORT || 5290);

const VALID_PROFILES = new Set(['armored-car', 'light-tank', 'medium-tank', 'heavy-tank']);
const VALID_WEAPONS = new Set(['machine-gun', 'light-cannon', 'standard-cannon', 'heavy-cannon']);
const DEFAULT_BASE = {
  'armored-car': 5.4,
  'light-tank': 7.5,
  'medium-tank': 10.5,
  'heavy-tank': 14,
};

function num(v, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}

/** 清洗蓝图结构，保证写出的 .ts 文件严格符合 UnitBlueprint 类型且无 NaN */
function sanitizeBlueprint(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('blueprint 必须是对象');
  }
  const profile = VALID_PROFILES.has(raw.profile) ? raw.profile : 'medium-tank';
  if (!Array.isArray(raw.slots)) throw new Error('blueprint.slots 必须是数组');

  const rawSlots = raw.slots;
  const slots = rawSlots.map((s) => {
    const sr = s && typeof s === 'object' ? s : {};
    const weaponId =
      sr.weaponId === null || sr.weaponId === undefined
        ? null
        : VALID_WEAPONS.has(sr.weaponId)
          ? sr.weaponId
          : null;
    return {
      installed: Boolean(sr.installed),
      weaponId,
      baseMass: num(sr.baseMass, 1),
      extraMass: num(sr.extraMass, 0, -100, 1000),
      inertiaScale: num(sr.inertiaScale, 1, 0.1, 100),
      traverseEfficiency: num(sr.traverseEfficiency, 1, 0.1, 100),
      traverseFactor: num(sr.traverseFactor, 1, 0, 100),
      fireInterval: num(sr.fireInterval, 1, 0.01, 60),
      reloadTime: num(sr.reloadTime, 1.5, 0, 60),
      magazineSize: Math.round(num(sr.magazineSize, 1, 1, 999)),
      spreadDeg: num(sr.spreadDeg, 1, 0, 30),
      mountType: typeof sr.mountType === 'string' && sr.mountType.length > 0 ? sr.mountType : 'universal',
      ...(typeof sr.label === 'string' && sr.label.length > 0 ? { label: sr.label.slice(0, 60) } : {}),
    };
  });

  return {
    version: 1,
    id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : `draft-${profile}`,
    name: typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.slice(0, 60) : '未命名单位',
    profile,
    coreSpec: num(raw.coreSpec, 0.5, 0, 1),
    baseWeight: num(raw.baseWeight, DEFAULT_BASE[profile]),
    armorThickness: num(raw.armorThickness, 0),
    armorSlopeDeg: num(raw.armorSlopeDeg, 0, 0, 60),
    ...(typeof raw.areaScale === 'number' && Number.isFinite(raw.areaScale) && raw.areaScale >= 0
      ? { areaScale: raw.areaScale }
      : {}),
    mountType: typeof raw.mountType === 'string' && raw.mountType.length > 0 ? raw.mountType : 'universal',
    turretPowerShare: num(raw.turretPowerShare, 1, 0, 10),
    turretSpeedScale: num(raw.turretSpeedScale, 1, 0, 10),
    slots,
  };
}

function writeMemory(payload) {
  const bp = sanitizeBlueprint(payload?.playground?.blueprint);
  const tgArmor = num(payload?.playground?.targetArmorThickness, 90, 0, 1000);
  const editId =
    typeof payload?.playground?.editingId === 'string' ? payload.playground.editingId : null;
  const savedAt = new Date().toISOString();

  const fileData = {
    savedAt,
    playground: { blueprint: bp, targetArmorThickness: tgArmor, editingId: editId },
  };

  const tsSource = `/**
 * 代码级调试默认参数文件（自动生成，请勿手改数据部分）
 *
 * 由测试网页 unit-debug.html 的「写入代码默认参数」按钮写入。
 * 当浏览器本地无草稿记忆（或点击“清除本地记忆”）时，代码默认加载这里的参数。
 */

import type { CodeDebugMemoryFile } from './session';

export const CODE_DEBUG_MEMORY: CodeDebugMemoryFile | null = ${JSON.stringify(fileData, null, 2)};
`;

  fs.writeFileSync(tmpFile, tsSource, 'utf8');
  fs.renameSync(tmpFile, targetFile);
  return savedAt;
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'POST' && req.url && req.url.startsWith('/save-debug-defaults')) {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk.toString('utf8');
      if (body.length > 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        const savedAt = writeMemory(payload);
        res.writeHead(200);
        res.end(JSON.stringify({ ok: true, savedAt, file: 'src/unit/savedDebugDefaults.ts' }));
        console.log(`[save-debug-defaults] 已写入 ${targetFile} (${savedAt})`);
      } catch (err) {
        res.writeHead(400);
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
    });
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ ok: false, error: 'not found' }));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`调试参数代码存盘服务运行中：http://127.0.0.1:${port}/save-debug-defaults`);
});
