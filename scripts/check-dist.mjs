#!/usr/bin/env node
// Guard: nothing private or debug-only may reach the shipped bundle.
// Prints counts and file names only — never the matched text or any .env value.
import { readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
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

// The dynamic-code and network classes check-scope forbids in src/. A dependency must not
// reach the shipped bundle with them, so they are forbidden here too.
const BANNED_IN_BUNDLE = [
  { name: 'eval', pattern: /\beval\s*\(/g },
  { name: 'new Function', pattern: /\bnew\s+Function\b/g },
  { name: 'document.write', pattern: /\bdocument\s*\.\s*write(?:ln)?\s*\(/g },
  { name: 'insertAdjacentHTML', pattern: /\binsertAdjacentHTML\s*\(/g },
  { name: 'sendBeacon', pattern: /\bsendBeacon\b/g },
  { name: 'WebSocket', pattern: /\bWebSocket\b/g },
  { name: 'analytics', pattern: /\banalytics\b/gi },
  {
    name: 'B6.6 existing-workbook writer',
    pattern: /preserveEditCells?|preservation_writer|existing-workbook-writer|xlsx-preservation-writer/gi,
  },
]

// Vendor code legitimately inlines these, so failing on them would be a lie. They are summed
// and printed on every run so a reviewer can see drift without a patch bump flipping the build.
const BUNDLE_INVENTORY = [
  { name: 'innerHTML', pattern: /\binnerHTML\b/g },
  { name: 'dangerouslySetInnerHTML', pattern: /\bdangerouslySetInnerHTML\b/g },
  { name: 'fetch', pattern: /\bfetch\s*\(/g },
  { name: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/g },
  { name: 'localStorage', pattern: /\blocalStorage\b/g },
  { name: 'console.warn', pattern: /\bconsole\s*\.\s*warn\s*\(/g },
  { name: 'console.error', pattern: /\bconsole\s*\.\s*error\s*\(/g },
]

const LOCALHOST_PATTERN = /\blocalhost\b/gi

// A browser-only app must not ship a request target for a local server. Two exact string
// literals are allowed, both from react-router's URL helpers: they build URLs, they are
// never fetched. Each entry must match its literal exactly once, in the entry bundle
// declared by dist/index.html and nowhere else. Any other localhost occurrence — or a
// router upgrade that changes these literals — fails the check instead of widening it.
const LOCALHOST_ALLOWANCE = [
  {
    // react-router 7.18.5 `createBrowserURLImpl`: base URL used when
    // window.location.origin is "null" (e.g. a file:// page), for building hrefs only.
    exact: '`http://localhost`;',
    package: 'react-router',
    expectedVersion: '7.18.5',
  },
  {
    // react-router 7.18.5 `DEFAULT_NAVIGATION_URL`: base for parsing relative hrefs,
    // passed to `new URL()` only.
    exact: 'new URL(`http://localhost`)',
    package: 'react-router',
    expectedVersion: '7.18.5',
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
  const entries = []
  const notes = []
  for (const entry of LOCALHOST_ALLOWANCE) {
    const version = installedVersion(entry.package)
    if (version === entry.expectedVersion) {
      entries.push(entry)
    } else {
      notes.push(
        `${entry.package} pinned@${entry.expectedVersion} but found ${version ?? 'not installed'} — allowance dropped`,
      )
    }
  }
  return { entries, notes }
}

// The only file allowed to contain an allowance literal is the entry script declared by
// dist/index.html. Resolving it from the HTML keeps the rule exact across hashed filenames.
// A build `base` mounts the site under a subpath, so the script's src URL is not a
// dist-relative path: the entry is found by its hashed file name, and only when that name
// is unique under dist.
function resolveEntryFile(target, distFiles) {
  let html
  try {
    html = readFileSync(join(target, 'index.html'), 'utf8')
  } catch {
    return { file: null, note: 'index.html not found' }
  }
  const sources = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((match) =>
    match[1].replace(/^\.?\//, '').split(/[\\/]/).join('/'),
  )
  if (sources.length !== 1) {
    return { file: null, note: `expected exactly one script in index.html, found ${sources.length}` }
  }
  const name = sources[0].split('/').pop()
  const matches = distFiles.filter((rel) => rel.split('/').pop() === name)
  if (matches.length !== 1) {
    return { file: null, note: `entry script "${name}" matched ${matches.length} file(s) in dist` }
  }
  return { file: matches[0], note: null }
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

// Returns the scannable files and the ones an extension kept out of the scan: a file that
// escapes grading must be named in the output, never silently absent.
async function collect(dir) {
  const files = []
  const skipped = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      const nested = await collect(full)
      files.push(...nested.files)
      skipped.push(...nested.skipped)
    } else if (entry.isFile()) {
      if (TEXT_EXTENSIONS.has(extensionOf(entry.name))) {
        files.push(full)
      } else {
        skipped.push(full)
      }
    }
  }
  return { files, skipped }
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

function countOccurrences(text, literal) {
  return text.split(literal).length - 1
}

async function main() {
  const target = parseArgs(process.argv.slice(2))

  let files
  let skipped
  try {
    const census = await collect(target)
    files = census.files
    skipped = census.skipped
      .map((file) => relative(target, file).split(sep).join('/'))
      .sort()
  } catch {
    console.error(`check-dist: cannot read ${relative(ROOT, target)} — run "npm run build" first.`)
    return 1
  }
  if (files.length === 0) {
    console.error(`check-dist: no text files under ${relative(ROOT, target)} — nothing to guard.`)
    return 1
  }

  const writerAssets = [...files, ...skipped]
    .map((file) => relative(target, file).split(sep).join('/'))
    .filter((file) => /preservation_writer|existing-workbook-writer|xlsx-preservation-writer/i.test(file))
  if (writerAssets.length > 0) {
    console.error(
      `check-dist: B6.6 writer asset(s) must not ship in the default build: ${writerAssets.join(', ')}`,
    )
    return 1
  }

  const env = readEnvValues()
  const allowance = resolvedAllowance()
  const entry = resolveEntryFile(
    target,
    files.map((file) => relative(target, file).split(sep).join('/')),
  )
  let findings = allowance.notes.length
  for (const note of allowance.notes) {
    console.error(`check-dist: ${note}`)
  }
  let localhostTotal = 0
  let bannedTotal = 0
  const matchedAllowances = []
  const inventoryTotals = BUNDLE_INVENTORY.map(() => 0)
  const localhostByFile = []

  for (const file of files) {
    const text = await readFile(file, 'utf8')
    const display = relative(target, file).split(sep).join('/')
    const hits = []

    for (const spec of PATTERNS) {
      const count = countMatches(text, spec.pattern)
      if (count > 0) hits.push(`${spec.name} x${count}`)
    }

    for (const spec of BANNED_IN_BUNDLE) {
      const count = countMatches(text, spec.pattern)
      if (count === 0) continue
      bannedTotal += count
      hits.push(`${spec.name} x${count}`)
    }

    for (const [index, spec] of BUNDLE_INVENTORY.entries()) {
      inventoryTotals[index] += countMatches(text, spec.pattern)
    }

    const leaked = env.values.filter((value) => text.includes(value)).length
    if (leaked > 0) hits.push(`.env value x${leaked}`)

    if (hits.length > 0) {
      findings += hits.length
      console.error(`check-dist: ${display}: ${hits.join(', ')}`)
    }

    let localhost = countMatches(text, LOCALHOST_PATTERN)
    if (localhost === 0) continue

    localhostTotal += localhost
    localhostByFile.push({ file: display, count: localhost })

    if (entry.file === null || display !== entry.file) {
      findings += 1
      console.error(
        `check-dist: ${display}: ${localhost} localhost reference(s) outside the entry bundle` +
          `${entry.file === null ? ` (${entry.note})` : ` ${entry.file}`}.`,
      )
      continue
    }

    let residual = text
    for (const spec of allowance.entries) {
      const occurrences = countOccurrences(residual, spec.exact)
      if (occurrences === 0) continue
      if (occurrences !== 1) {
        findings += 1
        console.error(
          `check-dist: ${display}: allowance literal for ${spec.package}@${spec.expectedVersion} ` +
            `appears ${occurrences} times, expected exactly 1.`,
        )
        continue
      }
      matchedAllowances.push(spec)
      residual = residual.split(spec.exact).join('')
    }

    localhost = countMatches(residual, LOCALHOST_PATTERN)
    if (localhost > 0) {
      findings += 1
      console.error(`check-dist: ${display}: ${localhost} localhost reference(s) not covered by an allowance.`)
    }
  }

  const inventoryNote = BUNDLE_INVENTORY.map((spec, index) => `${spec.name}=${inventoryTotals[index]}`).join(' ')
  const banNote = `${BANNED_IN_BUNDLE.length} bundle ban(s) checked, ${bannedTotal} present`
  const skippedNote = `${skipped.length} file(s) skipped${skipped.length === 0 ? '' : ` (${skipped.join(', ')})`}`

  if (findings > 0) {
    console.error(`check-dist: ${findings} finding(s) in ${files.length} file(s).`)
    const skippedTail = skipped.length === 0 ? '' : `; ${skippedNote}`
    console.error(`check-dist: ${banNote}; inventory: ${inventoryNote}${skippedTail}.`)
    return 1
  }

  const envNote = env.present
    ? `.env present, ${env.values.length} value(s) of length >= ${MIN_ENV_VALUE_LENGTH} checked`
    : '.env absent'
  // Only literals that actually matched are claimed, and they are named by package and version,
  // so a bundle with none of them never echoes allowance text into the log.
  const allowanceNote =
    matchedAllowances.length === 0
      ? '0 allowance literal(s) matched'
      : `${matchedAllowances.length} allowance literal(s) matched: ${[
          ...new Set(matchedAllowances.map((spec) => `${spec.package}@${spec.expectedVersion}`)),
        ].join(', ')}`
  console.log(
    `check-dist: OK — ${files.length} file(s) scanned, ${skippedNote}, ${envNote}, ${banNote}, ` +
      `${localhostTotal} localhost reference(s) in ${localhostByFile.length} file(s), ` +
      `${allowanceNote}, inventory: ${inventoryNote}, 0 findings.`,
  )
  return 0
}

process.exitCode = await main()
