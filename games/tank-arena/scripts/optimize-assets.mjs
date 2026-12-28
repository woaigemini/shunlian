/**
 * 静态资源压缩：把 public/assets 下的 WAV / PNG 转为体积更小的 MP3 / WebP（保留 alpha）。
 *
 * - 构建前自动执行；已转换的源文件不存在时秒过，不影响日常构建；
 * - 需要系统 ffmpeg；CI 无 ffmpeg 时仅警告并沿用仓库中已转换好的资源；
 * - 原始 WAV / PNG 保留给开发调试与烘焙测试，构建结束时由 prune-dist-assets 剔除。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const assetsDir = path.join(root, 'public', 'assets')
const CONCURRENCY = 4
const WEBP_QUALITY = '90'
/** 长音频（BGM / 环境循环）使用更高码率并留 1.5dB 余量，避免 MP3 编码削波杂音 */
const MUSIC_FILE_BYTES = 300 * 1024
const FORCE = process.argv.includes('--force')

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

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', chunk => {
      stderr += String(chunk)
    })
    child.on('error', reject)
    child.on('close', code => {
      if (code === 0) resolve()
      else reject(new Error(`${command} 退出码 ${code}: ${stderr.slice(-300)}`))
    })
  })
}

async function hasFfmpeg() {
  try {
    await run('ffmpeg', ['-version'])
    return true
  } catch {
    return false
  }
}

async function convertOne(ffmpeg, file) {
  const ext = path.extname(file).toLowerCase()
  const target = file.slice(0, -ext.length) + (ext === '.wav' ? '.mp3' : '.webp')
  if (!FORCE && fs.existsSync(target) && fs.statSync(target).size > 0) {
    return { file, target, skipped: true }
  }
  const before = fs.statSync(file).size
  const isMusic = ext === '.wav' && before >= MUSIC_FILE_BYTES
  const args =
    ext === '.wav'
      ? [
          '-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-vn',
          '-c:a', 'libmp3lame', '-b:a', isMusic ? '256k' : '160k',
          ...(isMusic ? ['-af', 'volume=-1.5dB', '-joint_stereo', '0'] : []),
          '-map_metadata', '-1', target,
        ]
      : ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-c:v', 'libwebp', '-quality', WEBP_QUALITY, '-compression_level', '6', '-map_metadata', '-1', target]
  await run(ffmpeg, args)
  const after = fs.statSync(target).size
  if (!after) throw new Error('输出文件为空')
  if (after >= before) {
    fs.rmSync(target, { force: true })
    return { file, target, skipped: true }
  }

  return { file, target, before, after }
}

async function mapPool(items, limit, fn) {
  const queue = [...items]
  const result = { done: 0, failed: 0, saved: 0 }
  const workers = Array.from({ length: limit }, async () => {
    while (queue.length > 0) {
      const item = queue.shift()
      try {
        const output = await fn(item)
        result.done += 1
        if (output.before && output.after) result.saved += output.before - output.after
        if (result.done % 20 === 0) console.log(`[assets] 已处理 ${result.done}/${items.length}`)
      } catch (error) {
        result.failed += 1
        console.warn(`[assets] 转换失败 ${path.relative(root, item)}：${error.message}`)
      }
    }
  })
  await Promise.all(workers)
  return result
}

async function main() {
  if (!fs.existsSync(assetsDir)) {
    console.log('[assets] 未找到 public/assets，跳过')
    return
  }
  const files = walk(assetsDir).filter(file => /\.(wav|png)$/i.test(file))
  if (files.length === 0) {
    console.log('[assets] 所有资源已是压缩格式')
    return
  }
  if (!(await hasFfmpeg())) {
    console.warn('[assets] 未找到 ffmpeg，跳过资源压缩（仓库中已压缩资源可直接使用）')
    return
  }
  console.log(`[assets] 待压缩 ${files.length} 个文件…`)
  const result = await mapPool(files, CONCURRENCY, file => convertOne('ffmpeg', file))
  console.log(
    `[assets] 完成 ${result.done} 个，失败 ${result.failed} 个，节省 ${(result.saved / 1048576).toFixed(1)} MB`,
  )
}

await main()