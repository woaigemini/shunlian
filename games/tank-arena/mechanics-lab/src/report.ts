/**
 * mechanics-lab 报告生成
 *
 * 输出（位于 mechanics-lab/）：
 * - report.json  机器可读的检查结果 + 机制参数快照
 * - REPORT.md    中文测试报告（结论 / 套件明细 / 失败定位 / 复现命令）
 * - report.html  自包含可视化报告页（可直接打开）
 */

import fs from 'node:fs';
import path from 'node:path';
import { createMechanicsSnapshot } from '../../src/game/mechanics';
import type { CheckResult, SuiteResult } from './checks';

export interface LabReportData {
  meta: {
    title: string;
    generatedAt: string;
    durationMs: number;
    suiteCount: number;
    totalChecks: number;
    passedChecks: number;
    failedChecks: number;
    noGameCodeModified: true;
  };
  suites: readonly SuiteResult[];
  snapshot: unknown;
}

function countChecks(suites: readonly SuiteResult[]): { total: number; passed: number; failed: number } {
  let total = 0;
  let passed = 0;
  for (const suite of suites) {
    total += suite.checks.length;
    passed += suite.checks.filter((check) => check.passed).length;
  }
  return { total, passed, failed: total - passed };
}

export function buildReportData(suites: readonly SuiteResult[], durationMs: number): LabReportData {
  const counts = countChecks(suites);
  return {
    meta: {
      title: '坦克对战 · 数值与机制测试报告（公开）',
      generatedAt: new Date().toISOString(),
      durationMs,
      suiteCount: suites.length,
      totalChecks: counts.total,
      passedChecks: counts.passed,
      failedChecks: counts.failed,
      noGameCodeModified: true,
    },
    suites,
    snapshot: createMechanicsSnapshot(),
  };
}

export function loadReportData(filePath: string): LabReportData {
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as LabReportData;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function checkMark(check: CheckResult): string {
  return check.passed ? '✔' : '✘';
}

function renderMarkdown(data: LabReportData): string {
  const { meta } = data;
  const lines: string[] = [];
  lines.push(`# ${meta.title}`);
  lines.push('');
  lines.push(`- 生成时间：${meta.generatedAt}`);
  lines.push(`- 运行耗时：${(meta.durationMs / 1000).toFixed(2)} s`);
  lines.push(`- 检查项：**${meta.totalChecks}** 项，通过 **${meta.passedChecks}**，失败 **${meta.failedChecks}**`);
  lines.push(`- 套件：${meta.suiteCount} 个（星阶 / 蓄力 / 副武器 / 换挡 / 整合自检）`);
  lines.push('- 定位：本目录是**新增数值与机制**的专属公开测试工作区，只读游戏模块，不修改任何 `src/` 游戏代码。');
  lines.push('');
  lines.push('## 1. 结论');
  lines.push('');
  if (meta.failedChecks === 0) {
    lines.push(`**全部 ${meta.totalChecks} 项检查通过。** 四套新增机制与统一入口均处于可测试状态。`);
  } else {
    lines.push(`**有 ${meta.failedChecks} 项检查失败。** 请先看第 3 节失败明细，再按对应源码 / 测试修复。`);
  }
  lines.push('');
  lines.push('## 2. 分套件结果');
  lines.push('');
  lines.push('| 套件 | 检查项 | 通过 | 失败 | 耗时 |');
  lines.push('|---|---|---|---|---|');
  for (const suite of data.suites) {
    const passed = suite.checks.filter((check) => check.passed).length;
    lines.push(
      `| ${suite.name}（\`${suite.id}\`） | ${suite.checks.length} | ${passed} | ` +
        `${suite.checks.length - passed} | ${(suite.durationMs / 1000).toFixed(2)} s |`,
    );
  }
  lines.push('');
  lines.push('## 3. 失败明细');
  lines.push('');
  const failures = data.suites.flatMap((suite) =>
    suite.checks.filter((check) => !check.passed).map((check) => ({ suite, check })),
  );
  if (failures.length === 0) {
    lines.push('无。');
  } else {
    for (const { suite, check } of failures) {
      lines.push(`### [${suite.name}] ${check.title}（\`${check.id}\`）`);
      lines.push('');
      lines.push('```text');
      lines.push(check.detail ?? '未提供错误信息');
      lines.push('```');
      lines.push('');
    }
  }
  lines.push('## 4. 检查项总表');
  lines.push('');
  lines.push('| 套件 | 检查项 | 结果 |');
  lines.push('|---|---|---|');
  for (const suite of data.suites) {
    for (const check of suite.checks) {
      lines.push(`| ${suite.id} | ${check.title}（\`${check.id}\`） | ${checkMark(check)} |`);
    }
  }
  lines.push('');
  lines.push('## 5. 机制参数快照');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(data.snapshot, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## 6. 复现与扩展');
  lines.push('');
  lines.push('```bash');
  lines.push('# 在 tank-arena 目录下');
  lines.push('node mechanics-lab/run.mjs            # 跑全部检查并生成报告');
  lines.push('node mechanics-lab/run.mjs --render   # 仅从 report.json 重渲染报告');
  lines.push('npm test -- tests/mechanics.test.ts   # 统一入口自检（主测试集）');
  lines.push('```');
  lines.push('');
  lines.push('新增检查：在 `mechanics-lab/src/suites/` 对应文件里用 `c.check(...)` 追加，然后重跑；');
  lines.push('新增机制：先登记到 `src/game/mechanics.ts` 的 `MECHANIC_REGISTRY`，再在本工作区补套件。');
  lines.push('');
  return lines.join('\n');
}

function renderHtml(data: LabReportData): string {
  const { meta } = data;
  const suiteRows = data.suites
    .map((suite) => {
      const passed = suite.checks.filter((check) => check.passed).length;
      return (
        `<tr><td>${escapeHtml(suite.name)}<br><code>${escapeHtml(suite.id)}</code></td>` +
        `<td>${suite.checks.length}</td><td class="ok">${passed}</td>` +
        `<td class="${suite.checks.length - passed > 0 ? 'bad' : ''}">${suite.checks.length - passed}</td>` +
        `<td>${(suite.durationMs / 1000).toFixed(2)} s</td></tr>`
      );
    })
    .join('\n');
  const suiteDetails = data.suites
    .map((suite) => {
      const checks = suite.checks
        .map(
          (check) =>
            `<li class="${check.passed ? 'ok' : 'bad'}">${check.passed ? '✔' : '✘'} ` +
            `${escapeHtml(check.title)} <code>${escapeHtml(check.id)}</code>` +
            (check.detail ? `<pre>${escapeHtml(check.detail)}</pre>` : '') +
            '</li>',
        )
        .join('\n');
      return (
        `<details><summary>${escapeHtml(suite.name)} · ` +
        `${suite.checks.filter((check) => check.passed).length}/${suite.checks.length}</summary>` +
        `<ul>${checks}</ul></details>`
      );
    })
    .join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(meta.title)}</title>
<style>
:root { color-scheme: dark; }
body { margin: 0; padding: 28px; background: #070c17; color: #cbd5e1;
  font: 13px/1.6 'Microsoft YaHei', sans-serif; }
main { max-width: 1080px; margin: 0 auto; }
h1 { margin: 0 0 6px; font-size: 22px; color: #fbbf24; }
h2 { margin-top: 26px; font-size: 16px; color: #7dd3fc; }
table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
th, td { padding: 8px 10px; border-bottom: 1px solid rgba(148,163,184,.18); text-align: left; }
th { color: #94a3b8; } code, pre { font-family: Consolas, monospace; }
pre { background: rgba(3,8,18,.8); padding: 8px 10px; border-radius: 6px; overflow: auto; }
.meta { color: #94a3b8; font-size: 12.5px; }
.ok { color: #34d399; } .bad { color: #f87171; }
details { margin: 8px 0; border: 1px solid rgba(148,163,184,.18); border-radius: 8px; padding: 8px 12px; }
summary { cursor: pointer; color: #e2e8f0; }
ul { margin: 8px 0 0; padding-left: 18px; }
li { margin: 4px 0; }
</style>
</head>
<body>
<main>
<h1>${escapeHtml(meta.title)}</h1>
<p class="meta">生成时间：${escapeHtml(meta.generatedAt)} · 耗时 ${(meta.durationMs / 1000).toFixed(2)} s ·
检查 ${meta.totalChecks} 项 / 通过 <span class="ok">${meta.passedChecks}</span> /
失败 <span class="${meta.failedChecks > 0 ? 'bad' : 'ok'}">${meta.failedChecks}</span></p>
<h2>分套件结果</h2>
<table><thead><tr><th>套件</th><th>检查项</th><th>通过</th><th>失败</th><th>耗时</th></tr></thead>
<tbody>${suiteRows}</tbody></table>
<h2>检查明细</h2>
${suiteDetails}
<h2>机制参数快照</h2>
<pre>${escapeHtml(JSON.stringify(data.snapshot, null, 2))}</pre>
<h2>复现</h2>
<pre>node mechanics-lab/run.mjs
node mechanics-lab/run.mjs --render</pre>
</main>
</body>
</html>`;
}

export function writeReportFiles(data: LabReportData, outDir: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'report.json'), `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'REPORT.md'), `${renderMarkdown(data)}\n`, 'utf8');
  fs.writeFileSync(path.join(outDir, 'report.html'), `${renderHtml(data)}\n`, 'utf8');
}