#!/usr/bin/env node
// Guard: nothing private or debug-only may reach the shipped bundle.
// Prints counts and file names only — never the matched text or any .env value.
import { readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.svg',
  '.json',
  '.map',
  '.txt',
])

const PATTERNS = [
  { name: 'console.log', pattern: /console\.log\s*\(/g },
  { name: 'debugger', pattern: /\bdebugger\b/g },
]

const LOCALHOST_PATTERN = /\blocalhost\b/gi

// A browser-only app must not ship a request target for a local server. The one allowed
// exception is react-router-dom's internal `http://localhost` base-URL fallback, which is
// a `new URL()` argument, not a request. The allowance is pinned to an exact installed
// version and to an exact occurrence count, so a router upgrade that changes it fails here
// instead of silently widening the hole.
const LOCALHOST_ALLOWANCE = [
  {
    package: 'react-router-dom',
    expectedVersion: '7.18.5',
    occurrences: 2,
  },
]

// Short values are too generic to grep for; they would drown real leaks in false hits.
const MIN_ENV_VALUE_LENGTH = 6

function parseArgs(argv) {
  const index = argv.indexOf('--dir')
  if (index === -1) return resolve(ROOT, 'dist')
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw new Error('check-dist: --dir needs a path argument')
  }
  return resolve(ROOT, value)
}

function installedVersion(name) {
  try {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'node_modules', name, 'package.json'), 'utf8'))
    return typeof pkg.version === 'string' ? pkg.version : null
  } catch {
    return null
  }
}

// Fail-closed: an allowance only counts when the package is installed at the pinned version.
function resolvedAllowance() {
  let allowed = 0
  const notes = []
  for (const entry of LOCALHOST_ALLOWANCE) {
    const version = installedVersion(entry.package)
    if (version === entry.expectedVersion) {
      allowed += entry.occurrences
      notes.push(`${entry.package}@${version} allows ${entry.occurrences}`)
    } else {
      notes.push(
        `${entry.package} pinned@${entry.expectedVersion} but found ${version ?? 'not installed'} — allowance dropped`,
      )
    }
  }
  return { allowed, notes }
}

function readEnvValues() {
  let raw
  try {
    raw = readFileSync(join(ROOT, '.env'), 'utf8')
  } catch {
    return { present: false, values: [] }
  }

  const values = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    const value = trimmed.slice(eq + 1).trim().replace(/^(['"])([\s\S]*)\1$/, '$2')
    if (value.length >= MIN_ENV_VALUE_LENGTH) values.push(value)
  }
  return { present: true, values }
}

async function collect(dir) {
  const files = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await collect(full)))
    } else if (entry.isFile() && TEXT_EXTENSIONS.has(extensionOf(entry.name))) {
      files.push(full)
    }
  }
  return files
}

function extensionOf(name) {
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot)
}

function countMatches(text, pattern) {
  pattern.lastIndex = 0
  const matches = text.match(pattern)
  return matches === null ? 0 : matches.length
}

async function main() {
  const target = parseArgs(process.argv.slice(2))

  let files
  try {
    files = await collect(target)
  } catch {
    console.error(`check-dist: cannot read ${relative(ROOT, target)} — run "npm run build" first.`)
    return 1
  }
  if (files.length === 0) {
    console.error(`check-dist: no text files under ${relative(ROOT, target)} — nothing to guard.`)
    return 1
  }

  const env = readEnvValues()
  const allowance = resolvedAllowance()
  let findings = 0
  let localhostTotal = 0
  const localhostByFile = []

  for (const file of files) {
    const text = await readFile(file, 'utf8')
    const hits = []

    for (const spec of PATTERNS) {
      const count = countMatches(text, spec.pattern)
      if (count > 0) hits.push(`${spec.name} x${count}`)
    }

    const leaked = env.values.filter((value) => text.includes(value)).length
    if (leaked > 0) hits.push(`.env value x${leaked}`)

    const localhost = countMatches(text, LOCALHOST_PATTERN)
    localhostTotal += localhost
    if (localhost > 0) localhostByFile.push({ file: relative(ROOT, file), count: localhost })

    if (hits.length > 0) {
      findings += hits.length
      console.error(`check-dist: ${relative(ROOT, file)}: ${hits.join(', ')}`)
    }
  }

  if (localhostTotal > allowance.allowed) {
    findings += 1
    console.error(
      `check-dist: ${localhostTotal} localhost reference(s) across ${localhostByFile.length} file(s), ` +
        `but only ${allowance.allowed} allowed [${allowance.notes.join('; ')}].`,
    )
    for (const entry of localhostByFile) {
      console.error(`check-dist: ${entry.file}: localhost URL x${entry.count}`)
    }
  }

  if (findings > 0) {
    console.error(`check-dist: ${findings} finding(s) in ${files.length} file(s).`)
    return 1
  }

  const envNote = env.present
    ? `.env present, ${env.values.length} value(s) of length >= ${MIN_ENV_VALUE_LENGTH} checked`
    : '.env absent'
  console.log(
    `check-dist: OK — ${files.length} file(s) scanned, ${envNote}, ` +
      `${localhostTotal} localhost reference(s) (${allowance.allowed} allowed), 0 findings.`,
  )
  return 0
}

process.exitCode = await main()
