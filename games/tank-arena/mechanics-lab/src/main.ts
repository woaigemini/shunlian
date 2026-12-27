/**
 * mechanics-lab 命令行入口
 *
 *   node mechanics-lab/run.mjs             跑全部检查 + 生成 REPORT.md / report.html / report.json
 *   node mechanics-lab/run.mjs --render    仅从 report.json 重渲染报告
 *
 * 设计目标：给其他 agent 一个专属、公开、可重复的机制测试工作区。
 * 只读游戏模块，不修改任何 src/ 游戏代码；有失败检查时进程退出码为 1。
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildReportData, loadReportData, writeReportFiles } from './report';
import { runAllSuites } from './suites';

const args = process.argv.slice(2);
const renderOnly = args.includes('--render');
const outDir = process.env.MECHANICS_LAB_DIR || path.resolve(process.cwd(), 'mechanics-lab');
const reportJsonPath = path.join(outDir, 'report.json');

function log(message: string): void {
  process.stdout.write(`${message}\n`);
}

if (renderOnly) {
  if (!fs.existsSync(reportJsonPath)) {
    log(`找不到 ${reportJsonPath}，请先运行 node mechanics-lab/run.mjs`);
    process.exit(1);
  }
  writeReportFiles(loadReportData(reportJsonPath), outDir);
  log(`已从 ${reportJsonPath} 重渲染：REPORT.md / report.html / report.json`);
  process.exit(0);
}

const started = Date.now();
log('[1/2] 运行新增机制检查（星阶 / 蓄力 / 副武器 / 换挡 / 整合自检）…');
const suites = runAllSuites();
const durationMs = Date.now() - started;

let total = 0;
let passed = 0;
for (const suite of suites) {
  const suitePassed = suite.checks.filter((check) => check.passed).length;
  total += suite.checks.length;
  passed += suitePassed;
  const mark = suitePassed === suite.checks.length ? '✔' : '✘';
  log(`  ${mark} ${suite.name}：${suitePassed}/${suite.checks.length}（${(suite.durationMs / 1000).toFixed(2)}s）`);
  for (const check of suite.checks) {
    if (!check.passed) log(`      ✘ ${check.title}：${check.detail ?? ''}`);
  }
}

log(`[2/2] 生成公开报告到 ${outDir} …`);
const data = buildReportData(suites, durationMs);
writeReportFiles(data, outDir);
log('');
log(`检查合计：${passed}/${total} 通过，失败 ${total - passed}`);
log('报告文件：REPORT.md / report.html / report.json');
if (total !== passed) process.exit(1);