/**
 * 构建后清理：从 dist 中删除原始 WAV / PNG，并把 JSON 引用统一改为 MP3 / WebP。
 * 保证部署包只携带压缩资源（public 中的原始文件仅供开发与测试）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const distDir = path.join(root, 'dist')

function walk(dir) {
  const files = []
  if (!fs.existsSync(dir)) return files
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walk(full))
    else files.push(full)
  }
  return files
}

if (!fs.existsSync(distDir)) {
  console.error('[prune] dist 不存在，请先构建')
  process.exit(1)
}

let removed = 0
let kept = 0
let rewritten = 0
for (const file of walk(distDir)) {
  if (/\.(wav|png)$/i.test(file)) {
    const ext = path.extname(file).toLowerCase()
    const compressed = file.slice(0, -ext.length) + (ext === '.wav' ? '.mp3' : '.webp')
    // 只有压缩对应物真实存在时才删除原始资源；ffmpeg 不可用时保留 WAV / PNG，
    // 让菜单配乐等运行时回退路径仍能工作，避免正式包出现“界面音乐消失”。
    if (fs.existsSync(compressed) && fs.statSync(compressed).size > 0) {
      fs.rmSync(file, { force: true })
      removed += 1
    } else {
      kept += 1
    }
    continue
  }
  if (!file.toLowerCase().endsWith('.json')) continue
  const source = fs.readFileSync(file, 'utf8')
  const next = source.replace(/\.wav\b/g, '.mp3').replace(/\.png\b/g, '.webp')
  if (next !== source) {
    fs.writeFileSync(file, next)
    rewritten += 1
  }
}
console.log(`[prune] 删除原始资源 ${removed} 个，保留无压缩对应物的原始资源 ${kept} 个，重写 JSON ${rewritten} 个`)