/**
 * 本地版静态服务器（零依赖）。
 *
 * 用途：Vite 构建产物是 ES Module，直接 file:// 双击会被浏览器 CORS 拦截，
 * 因此提供一个本地 HTTP 服务来打开 dist/local.html。
 *
 * - 默认端口 5188，可用 PORT 环境变量覆盖；
 * - 默认自动打开系统浏览器，CI / 自动化可设 LOCAL_NO_OPEN=1；
 * - 正确的 MIME（尤其 audio/mpeg、audio/wav）是界面音乐正常播放的关键；
 * - 支持 Range 请求，保证 <audio> 等流式播放正常。
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const entry = 'local.html';
const port = Number(process.env.PORT) || 5188;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

function fail(message) {
  console.error(`[本地版] ${message}`);
  process.exit(1);
}

if (!fs.existsSync(path.join(distDir, entry))) {
  fail(`未找到 ${path.join(distDir, entry)}，请先在 games/tank-arena 执行 npm run build。`);
}

function sendFile(res, filePath, req) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      let start = match[1] === '' ? null : Number(match[1]);
      let end = match[2] === '' ? null : Number(match[2]);
      if (start === null && end !== null) {
        start = Math.max(0, stat.size - end);
        end = stat.size - 1;
      }
      if (start !== null) {
        end = end === null ? stat.size - 1 : Math.min(end, stat.size - 1);
        if (start <= end && start < stat.size) {
          res.writeHead(206, {
            'Content-Type': type,
            'Content-Length': end - start + 1,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-cache',
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }
    }
  }

  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const requestUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
  const pathname = decodeURIComponent(requestUrl.pathname);

  if (pathname === '/' || pathname === '') {
    res.writeHead(302, { Location: `/${entry}` });
    res.end();
    return;
  }

  const relative = pathname.replace(/^\/+/, '');
  const filePath = path.resolve(distDir, relative);
  // 禁止路径穿越，只允许 dist 目录内的文件
  if (!filePath.startsWith(distDir + path.sep) && filePath !== distDir) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }
  sendFile(res, filePath, req);
});

server.listen(port, '127.0.0.1', () => {
  const url = `http://127.0.0.1:${port}/${entry}`;
  console.log('[本地版] 已启动：' + url);
  console.log('[本地版] 关闭此窗口或按 Ctrl+C 停止服务。');
  if (process.env.LOCAL_NO_OPEN !== '1') {
    if (process.platform === 'win32') {
      exec(`start "" "${url}"`);
    } else if (process.platform === 'darwin') {
      exec(`open "${url}"`);
    } else {
      exec(`xdg-open "${url}"`);
    }
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    fail(`端口 ${port} 已被占用，可设置环境变量 PORT 换一个端口后重试。`);
  }
  fail(error.stack || String(error));
});