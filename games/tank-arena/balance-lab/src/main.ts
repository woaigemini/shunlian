/**
 * balance-lab 命令行入口
 *
 *   node balance-lab/run.mjs             完整模式：静态审计 + 全部对战套件 + 生成报告
 *   node balance-lab/run.mjs --quick     快速模式（减少 2v2 / 种子）
 *   node balance-lab/run.mjs --no-sim    只跑静态数值审计
 *   node balance-lab/run.mjs --render    仅从 report.json 重渲染 REPORT.md / report.html / README.md
 */

import fs from 'node:fs';
import path from 'node:path';
import { runStaticAnalysis } from './staticAnalysis';
import { runAllSuites } from './scenarios';
import {
  buildReportData,
  entityStats,
  loadReportData,
  writeReportFiles,
} from './report';

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const noSim = args.includes('--no-sim');
const renderOnly = args.includes('--render');
const outDir = process.env.BALANCE_LAB_DIR || path.resolve(process.cwd(), 'balance-lab');
const reportJsonPath = path.join(outDir, 'report.json');

function log(msg: string): void {
  process.stdout.write(`${msg}\n`);
}

if (renderOnly) {
  const data = loadReportData(reportJsonPath);
  writeReportFiles(data, outDir);
  log(`已从 ${reportJsonPath} 重渲染报告：REPORT.md / report.html / README.md / report.json`);
  process.exit(0);
}

const t0 = Date.now();
log('[1/3] 静态数值审计（真实公式层）…');
const staticAnalysis = runStaticAnalysis();

let suites: Record<string, import('./scenarios').MatchRecord[]> = {};
if (!noSim) {
  log(`[2/3] 实际跑对战（模式：${quick ? '快速' : '完整'}；每人 6 车车库、一次上一辆；1v1/2v2/3v3）…`);
  suites = runAllSuites(quick);
  let total = 0;
  for (const [name, records] of Object.entries(suites)) {
    total += records.length;
    log(`  · ${name}: ${records.length} 场`);
  }
  log(`  共 ${total} 场，对战耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

const durationMs = Date.now() - t0;
log(`[3/3] 生成公开报告到 ${outDir} …`);
const data = buildReportData(staticAnalysis, suites, quick ? 'quick' : 'full', durationMs);
writeReportFiles(data, outDir);

// 控制台摘要（便于其他 agent / 终端直接看）
if (!noSim) {
  const S = suites;
  const g3 = entityStats((S['garage-arena'] ?? []).filter((r) => r.mode === 3), 'garage');
  const g1 = entityStats((S['garage-arena'] ?? []).filter((r) => r.mode === 1), 'garage');
  const t3 = entityStats((S['tactic-arena'] ?? []).filter((r) => r.mode === 3), 'tactic');
  const v3recs = ['variant-std-std', 'variant-hc-std'].flatMap((k) => S[k] ?? []).filter((r) => r.mode === 3);
  const v3rows = (['garage-variant-std-std', 'garage-variant-hc-std'] as const).map((v) => {
    const recs = v3recs.filter((r) => r.garageA === v);
    const wins = recs.filter((r) => r.winner === 'a').length;
    const draws = recs.filter((r) => r.winner === 'draw').length;
    return `${v === 'garage-variant-std-std' ? '双标准炮' : '重炮标准混搭'} ${recs.length ? Math.round(((wins + 0.5 * draws) / recs.length) * 100) : 0}%`;
  });
  const ex = S['exploit-arena'] ?? [];
  const exWins = ex.filter((r) => r.winner === 'a').length;
  const exDraws = ex.filter((r) => r.winner === 'draw').length;
  const exLosses = ex.length - exWins - exDraws;
  const baseAll = ['tactic-base', 'garage-base', 'base-rush-defend', 'base-rush-balanced', 'exploit-base', 'map-plains', 'map-city'].flatMap((k) => S[k] ?? []);
  const baseDestroyed = baseAll.filter((r) => r.reason === 'base').length;
  const timeouts = baseAll.filter((r) => r.reason === 'timeout').length;
  log('');
  log('── 摘要 ──');
  log(`3v3 车库：${g3.map((s) => `${s.key} ${Math.round(s.score * 100)}%`).join(' / ')}`);
  log(`1v1 车库：${g1.map((s) => `${s.key} ${Math.round(s.score * 100)}%`).join(' / ')}`);
  log(`3v3 战术（竞技场）：${t3.map((s) => `${s.key} ${Math.round(s.score * 100)}%`).join(' / ')}`);
  if (v3recs.length > 0) log(`3v3 变体（副炮自由）：${v3rows.join(' / ')}`);
  log(`漏洞车库 vs 合法车库：${exWins} 胜 ${exLosses} 负 ${exDraws} 平`);
  const starRecs = S['star-arena'] ?? [];
  const chargeRecs = S['charge-arena'] ?? [];
  if (starRecs.length > 0) {
    const avgPick = starRecs.reduce((s, r) => s + r.starPickupsA + r.starPickupsB, 0) / starRecs.length;
    const starTimeouts = starRecs.filter((r) => r.reason === 'timeout').length;
    log(`星阶专项：${starRecs.length} 场，场均拾取 ${avgPick.toFixed(1)} 颗，超时 ${starTimeouts}`);
  }
  if (chargeRecs.length > 0) {
    const wins = chargeRecs.filter((r) => r.winner === 'a').length;
    const draws = chargeRecs.filter((r) => r.winner === 'draw').length;
    log(`蓄力齐射专项：${chargeRecs.length} 场，得分率 ${Math.round(((wins + 0.5 * draws) / chargeRecs.length) * 100)}%`);
  }
  log(`基地模式 ${baseAll.length} 场：基地摧毁 ${baseDestroyed}，超时 ${timeouts}`);
  log('');
  log(`报告文件：REPORT.md / report.html / report.json / README.md（目录：${outDir}）`);
}

if (!fs.existsSync(reportJsonPath)) {
  log('警告：report.json 未生成');
}
process.exit(0);
