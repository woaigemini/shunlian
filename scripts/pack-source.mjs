import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import AdmZip from 'adm-zip'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'public', 'download')
fs.mkdirSync(outDir, {recursive: true})

const handoff = fs.readFileSync(path.join(root, 'AGENT_HANDOFF.md'), 'utf8')
fs.writeFileSync(path.join(outDir, 'AGENT_HANDOFF.md'), handoff)

const zip = new AdmZip()
const included = [
  'README.md',
  'AGENT_HANDOFF.md',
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

function addFile(rel) {
  const absolute = path.join(root, rel)
  if (!fs.existsSync(absolute)) return
  zip.addFile(rel.split(path.sep).join('/'), fs.readFileSync(absolute))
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
zip.addFile('AGENT_HANDOFF.md', Buffer.from(handoff, 'utf8'))

const output = path.join(outDir, 'shunlian-source.zip')
zip.writeZip(output)
const size = fs.statSync(output).size
console.log(`source package: ${(size / 1024).toFixed(1)} KB -> ${path.relative(root, output)}`)
