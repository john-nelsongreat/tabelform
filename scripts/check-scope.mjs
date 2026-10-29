#!/usr/bin/env node
// Guard: browser-only tool, imported data must never execute. See CONVENTIONS.md.
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))

const BANNED = [
  { name: 'eval', pattern: /\beval\s*\(/ },
  { name: 'new Function', pattern: /\bnew\s+Function\b/ },
  { name: 'innerHTML', pattern: /\binnerHTML\b/ },
  { name: 'dangerouslySetInnerHTML', pattern: /\bdangerouslySetInnerHTML\b/ },
  { name: 'fetch(', pattern: /\bfetch\s*\(/ },
  { name: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
  { name: 'WebSocket', pattern: /\bWebSocket\b/ },
  { name: 'sendBeacon', pattern: /\bsendBeacon\b/ },
  { name: 'analytics', pattern: /analytics\b/i },
]

const EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.css',
  '.html',
])

function parseArgs(argv) {
  const index = argv.indexOf('--dir')
  if (index === -1) return resolve(ROOT, 'src')
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw new Error('check-scope: --dir needs a path argument')
  }
  return resolve(ROOT, value)
}

async function collect(dir) {
  const files = []
  const entries = await readdir(dir, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collect(full)))
    } else if (entry.isFile() && EXTENSIONS.has(extOf(entry.name))) {
      files.push(full)
    }
  }
  return files
}

function extOf(name) {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot)
}

function findHits(text, fileName) {
  const hits = []
  const lines = text.split(/\r?\n/)
  for (const [offset, line] of lines.entries()) {
    for (const banned of BANNED) {
      const match = banned.pattern.exec(line)
      if (match) {
        hits.push({ file: fileName, line: offset + 1, column: match.index + 1, name: banned.name })
      }
    }
  }
  return hits
}

async function main() {
  const target = parseArgs(process.argv.slice(2))

  let stat
  try {
    stat = await readdir(target)
  } catch {
    console.error(`check-scope: cannot read directory ${relative(ROOT, target)} — guard proves nothing.`)
    return 1
  }
  if (stat.length === 0) {
    console.error(`check-scope: ${relative(ROOT, target)} is empty — guard proves nothing.`)
    return 1
  }

  const files = await collect(target)
  const hits = []
  for (const file of files) {
    hits.push(...findHits(await readFile(file, 'utf8'), relative(ROOT, file)))
  }

  if (hits.length > 0) {
    console.error(`check-scope: ${hits.length} banned pattern(s) in ${files.length} scanned file(s):`)
    for (const hit of hits) {
      console.error(`  ${hit.file}:${hit.line}:${hit.column} ${hit.name}`)
    }
    console.error('check-scope: imported data must never be executed and the app must stay offline.')
    return 1
  }

  console.log(`check-scope: OK — ${files.length} file(s) scanned, 0 banned patterns.`)
  return 0
}

process.exitCode = await main()
