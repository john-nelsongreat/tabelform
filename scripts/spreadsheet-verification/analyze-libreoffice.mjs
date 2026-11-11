#!/usr/bin/env node
// P13b: opens each generated case in LibreOffice headless with an isolated user profile and
// records how LibreOffice interpreted it (FODS is a read-back format, never an export).
// Usage: node scripts/spreadsheet-verification/analyze-libreoffice.mjs
// Exit codes: 0 ok, 1 failure, 3 LibreOffice not available.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareGrid } from './compare.mjs'
import { parseFods } from './fods.mjs'

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const CACHE = join(ROOT, '.cache', 'spreadsheet-verification')
const MANIFEST_PATH = join(CACHE, 'manifest.json')
const RESULTS_PATH = join(CACHE, 'libreoffice-results.json')
const TIMEOUT_MS = 120_000

const CANDIDATES = [
  process.env.SOFFICE_PATH,
  'C:\\Program Files\\LibreOffice\\program\\soffice.com',
  'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.com',
].filter((candidate) => typeof candidate === 'string' && candidate !== '')

function findSoffice() {
  for (const candidate of CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

function toFileUri(path) {
  return `file:///${path.replace(/\\/g, '/').replace(/^\/+/, '')}`
}

function runCommand(command, args, timeoutMs) {
  return new Promise((resolveRun) => {
    const started = Date.now()
    const child = spawn(command, args, { windowsHide: true })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolveRun({ code: -1, stdout, stderr: `${stderr}${String(error)}`, durationMs: Date.now() - started, timedOut })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolveRun({ code, stdout, stderr, durationMs: Date.now() - started, timedOut })
    })
  })
}

function listSofficeProcesses() {
  return new Promise((resolveRun) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "(Get-Process soffice -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id) -join ','",
      ],
      { windowsHide: true },
    )
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.on('close', () => {
      const value = output.trim()
      resolveRun(value === '' ? [] : value.split(',').map(Number).filter(Number.isFinite))
    })
    child.on('error', () => resolveRun([]))
  })
}

function killProcesses(pids) {
  if (pids.length === 0) return Promise.resolve()
  return runCommand(
    'powershell.exe',
    ['-NoProfile', '-Command', `Stop-Process -Id ${pids.join(',')} -Force -ErrorAction SilentlyContinue`],
    30_000,
  )
}

const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))

async function waitForFile(path, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (existsSync(path)) return true
    await delay(200)
  }
  return existsSync(path)
}

async function main() {
  const soffice = findSoffice()
  if (soffice === null) {
    console.log('LibreOffice not found (set SOFFICE_PATH or install LibreOffice from libreoffice.org).')
    process.exit(3)
  }
  if (!existsSync(MANIFEST_PATH)) {
    console.error(`missing ${MANIFEST_PATH}; run build-cases.mjs first`)
    process.exit(1)
  }
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
  const preExisting = await listSofficeProcesses()
  console.log(`LibreOffice: ${soffice}`)
  console.log(`pre-existing soffice processes: ${preExisting.length === 0 ? 'none' : preExisting.join(',')}`)

  const version = await runCommand(soffice, ['--version'], 60_000)
  const versionLine = version.stdout.split(/\r?\n/).find((line) => line.trim() !== '') ?? ''
  console.log(`version: ${versionLine.trim()}`)

  const profileDir = mkdtempSync(join(tmpdir(), 'cleansheet-lo-profile-'))
  const outDir = mkdtempSync(join(tmpdir(), 'cleansheet-lo-out-'))
  const cases = []

  for (const entry of manifest.cases) {
    const csvPath = join(CACHE, entry.fileName)
    const fodsPath = join(outDir, `${basename(entry.fileName, '.csv')}.fods`)
    const args = [
      '--headless',
      '--norestore',
      `-env:UserInstallation=${toFileUri(profileDir)}`,
      '--convert-to',
      'fods',
      '--outdir',
      outDir,
      csvPath,
    ]
    console.log(`converting ${entry.fileName}…`)
    const run = await runCommand(soffice, args, TIMEOUT_MS)
    const produced = await waitForFile(fodsPath, 10_000)
    const result = {
      id: entry.id,
      fileName: entry.fileName,
      command: [basename(soffice), ...args],
      durationMs: run.durationMs,
      exitCode: run.code,
      timedOut: run.timedOut,
      stdout: run.stdout.trim(),
      stderr: run.stderr.trim(),
    }
    if (!produced) {
      result.error = 'no fods output was produced'
      cases.push(result)
      console.error(`  failed: ${result.error}`)
      continue
    }
    const fods = readFileSync(fodsPath, 'utf8').replace(/^\uFEFF/, '')
    const grid = parseFods(fods)
    const { differences, apostrophe } = compareGrid(entry, grid)
    result.grid = grid
    result.differences = differences
    result.apostrophe = apostrophe
    cases.push(result)
    console.log(
      `  ${grid.rowCount} rows x ${grid.columnCount} cols, ${differences.length} difference(s), ` +
        `${apostrophe.length} mitigated cell(s)`,
    )
  }

  const remaining = await listSofficeProcesses()
  const started = remaining.filter((pid) => !preExisting.includes(pid))
  if (started.length > 0) {
    console.log(`stopping soffice processes started by this run: ${started.join(',')}`)
    await killProcesses(started)
    await delay(1000)
  }
  const finalProcesses = await listSofficeProcesses()
  const leftover = finalProcesses.filter((pid) => !preExisting.includes(pid))

  let cleanupOk = true
  for (const directory of [profileDir, outDir]) {
    try {
      rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch (error) {
      cleanupOk = false
      console.error(`could not delete ${directory}: ${String(error)}`)
    }
  }

  const failures = cases.filter((entry) => entry.error !== undefined).length
  const results = {
    application: {
      name: 'LibreOffice',
      path: soffice,
      versionLine: versionLine.trim(),
      versionExitCode: version.code,
    },
    generatedAt: new Date().toISOString(),
    node: process.version,
    preExistingProcesses: preExisting,
    cases,
    cleanup: { profileDir, outDir, deleted: cleanupOk },
    remainingProcesses: leftover,
    failures,
  }
  writeFileSync(RESULTS_PATH, `${JSON.stringify(results, null, 2)}\n`)
  console.log(`results: ${RESULTS_PATH}`)
  console.log(
    leftover.length === 0
      ? 'no soffice process remains that this run started'
      : `WARNING: soffice processes still running: ${leftover.join(',')}`,
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(String(error))
  process.exit(1)
})
