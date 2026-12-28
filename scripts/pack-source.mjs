import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import AdmZip from 'adm-zip'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'public', 'download')
const ATTRIBUTION = '© @woaigemini · 瞬连 · 署名与水印保留协议见 ATTRIBUTION.md'

const attributionPath = path.join(root, 'ATTRIBUTION.md')
if (!fs.existsSync(attributionPath)) {
  throw new Error('[source] 缺少 ATTRIBUTION.md，拒绝打包')
}
const librarySource = fs.readFileSync(path.join(root, 'src/ui/library.js'), 'utf8')
if (!librarySource.includes('© @woaigemini')) {
  throw new Error('[source] 界面署名水印缺失，拒绝打包')
}

fs.mkdirSync(outDir, {recursive: true})

const handoff = fs.readFileSync(path.join(root, 'AGENT_HANDOFF.md'), 'utf8')
fs.writeFileSync(path.join(outDir, 'AGENT_HANDOFF.md'), handoff)

const zip = new AdmZip()
const included = [
  'README.md',
  'AGENT_HANDOFF.md',
  'ATTRIBUTION.md',
  'LICENSE',
  'index.html',
  'package.json',
  'package-lock.json',
  'vite.config.js',
  '.gitignore',
  'public/game-template.js',
  'scripts/pack-source.mjs',
  'scripts/build-games.mjs'
]

/** 给源码文件注入署名注释（样式中使用行注释，HTML 使用注释标签）。 */
function annotate(rel, buffer) {
  const ext = path.extname(rel).toLowerCase()
  const text = buffer.toString('utf8')
  if (ext === '.html') {
    if (text.includes('<!-- © @woaigemini')) return buffer
    return Buffer.from(`<!-- ${ATTRIBUTION} -->\n${text}`, 'utf8')
  }
  if (['.js', '.mjs', '.ts', '.css'].includes(ext)) {
    if (text.includes('/*! © @woaigemini')) return buffer
    return Buffer.from(`/*! ${ATTRIBUTION} */\n${text}`, 'utf8')
  }
  return buffer
}

function addFile(rel) {
  const absolute = path.join(root, rel)
  if (!fs.existsSync(absolute)) return
  zip.addFile(rel.split(path.sep).join('/'), annotate(rel, fs.readFileSync(absolute)))
}

for (const rel of included) addFile(rel)

function walk(relDir) {
  const absoluteDir = path.join(root, relDir)
  for (const name of fs.readdirSync(absoluteDir)) {
    const rel = path.join(relDir, name)
    const absolute = path.join(root, rel)
    if (fs.statSync(absolute).isDirectory()) {
      if (['sdk', 'download', 'games'].includes(name) && rel.startsWith('public')) continue
      walk(rel)
    } else {
      addFile(rel)
    }
  }
}

walk('src')

const output = path.join(outDir, 'shunlian-source.zip')
zip.writeZip(output)
const size = fs.statSync(output).size
console.log(`source package: ${(size / 1024).toFixed(1)} KB -> ${path.relative(root, output)}`)
