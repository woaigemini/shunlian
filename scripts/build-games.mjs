import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 构建所有内置独立游戏，并把产物复制到 public/games/<id>/。
 * 目前只有坦克对战；以后新增独立游戏时在 GAMES 里追加一项即可。
 */
const GAMES = [{ id: 'tank-arena', build: 'build', dist: 'dist' }]

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm'

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) {
    throw new Error(`命令失败：${command} ${args.join(' ')}（cwd=${cwd}）`)
  }
}

for (const game of GAMES) {
  const gameDir = path.join(root, 'games', game.id)
  if (!fs.existsSync(gameDir)) {
    console.warn(`[games] 跳过不存在的游戏目录：${game.id}`)
    continue
  }
  if (!fs.existsSync(path.join(gameDir, 'node_modules'))) {
    console.log(`[games] ${game.id} 缺少依赖，先执行 npm install`)
    run(npmCmd, ['install'], gameDir)
  }
  console.log(`[games] 构建 ${game.id} …`)
  run(npmCmd, ['run', game.build], gameDir)

  const distDir = path.join(gameDir, game.dist)
  if (!fs.existsSync(distDir)) throw new Error(`[games] ${game.id} 构建产物不存在：${distDir}`)
  const outDir = path.join(root, 'public', 'games', game.id)
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(outDir), { recursive: true })
  fs.cpSync(distDir, outDir, { recursive: true })
  console.log(`[games] ${game.id} -> public/games/${game.id}`)
}