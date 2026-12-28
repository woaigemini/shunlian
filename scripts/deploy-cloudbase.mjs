/**
 * 腾讯云 CloudBase 静态托管部署脚本。
 *
 * 用法：
 *   npm run deploy:cloudbase -- <环境ID>
 * 或：
 *   set CLOUDBASE_ENV_ID=<环境ID> && npm run deploy:cloudbase
 *
 * 前提：
 * 1. 已在腾讯云 CloudBase 控制台创建环境，并开通「静态网站托管」；
 * 2. 已执行 `npx -p @cloudbase/cli tcb login` 完成浏览器授权。
 *
 * 部署完成后，默认访问地址为：
 *   https://<环境ID>.tcloudbaseapp.com/
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const envId = process.argv[2] || process.env.CLOUDBASE_ENV_ID
if (!envId) {
  console.error('[deploy] 缺少环境 ID。用法：npm run deploy:cloudbase -- <环境ID>')
  process.exit(1)
}

const distDir = path.resolve('dist')
if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('[deploy] 未找到 dist/index.html，请先执行 npm run build')
  process.exit(1)
}

const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx'
console.log(`[deploy] 正在上传 dist/ 到 CloudBase 环境：${envId}`)
const result = spawnSync(
  npx,
  ['--yes', '-p', '@cloudbase/cli', 'tcb', 'hosting', 'deploy', 'dist', '-e', envId],
  { stdio: 'inherit', shell: process.platform === 'win32' },
)
if (result.status !== 0) {
  console.error('[deploy] 部署失败，请确认已登录且环境已开通静态网站托管。')
  process.exit(result.status ?? 1)
}
console.log('[deploy] 部署完成')
console.log(`[deploy] 访问地址：https://${envId}.tcloudbaseapp.com/`)