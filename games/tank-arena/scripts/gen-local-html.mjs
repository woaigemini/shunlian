/**
 * 生成本地版入口 local.html。
 *
 * 本地版与在线版共用同一套菜单 DOM / 逻辑，只在 body 上打 data-local="1"：
 * - 菜单逻辑据此禁用全部联机入口，并显示「本地版无法联机，需要联网」提示；
 * - 战斗页通过链接参数 local=1 继承本地模式。
 *
 * 这样菜单结构只维护 menu.html 一份，避免两份 800 行 HTML 漂移。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'menu.html');
const target = path.join(root, 'local.html');

if (!fs.existsSync(source)) {
  console.error('[local] 缺少 menu.html，无法生成本地版入口');
  process.exit(1);
}

let html = fs.readFileSync(source, 'utf8');

const replacements = [
  ['<title>坦克对战 · 主菜单</title>', '<title>坦克对战 · 本地版</title>'],
  ['<body class="mn-body" data-screen="login">', '<body class="mn-body" data-screen="login" data-local="1">'],
  ['<span>V1.1 · 联机版</span>', '<span>V1.1 · 本地版</span>'],
];

for (const [from, to] of replacements) {
  if (!html.includes(from)) {
    console.error(`[local] menu.html 中未找到需要替换的片段：${from}`);
    process.exit(1);
  }
  html = html.replace(from, to);
}

/** 直接双击 HTML（file://）时浏览器会拦截 ES Module：给出明确启动指引，避免白屏被误认为游戏故障 */
const fileGuard = `    <script>
      if (location.protocol === 'file:') {
        document.addEventListener('DOMContentLoaded', function () {
          var tip = document.createElement('div');
          tip.setAttribute('role', 'alert');
          tip.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;background:#050a12;color:#e8effa;font-family:"Microsoft YaHei",sans-serif;text-align:center;padding:24px;';
          tip.innerHTML = '<div style="max-width:560px;line-height:1.9">'
            + '<div style="font-size:13px;letter-spacing:.2em;color:#f5c451;margin-bottom:10px">LOCAL MODE · 启动方式</div>'
            + '<h2 style="margin:0 0 10px;font-size:24px">本地版需要通过本地服务器启动</h2>'
            + '<p style="margin:0 0 8px;color:#9fb6d4">请回到项目根目录，双击 <b style="color:#e8effa">启动本地版.bat</b>。</p>'
            + '<p style="margin:0;color:#627797;font-size:12px">浏览器禁止直接双击 HTML 加载游戏模块（file:// 限制），这不是游戏故障。</p>'
            + '</div>';
          document.body.appendChild(tip);
        });
      }
    </script>
`;
if (!html.includes('</head>')) {
  console.error('[local] menu.html 中缺少 </head>，无法注入本地启动提示');
  process.exit(1);
}
html = html.replace('</head>', `${fileGuard}  </head>`);

fs.writeFileSync(target, html, 'utf8');
console.log('[local] 已生成 local.html（本地版入口）');