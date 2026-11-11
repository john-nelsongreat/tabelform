#!/usr/bin/env node
// P13b: opens each generated case in Excel through COM (excel.ps1) and records how Excel
// interpreted it. Excel is never used when it was already running.
// Usage: node scripts/spreadsheet-verification/analyze-excel.mjs
// Exit codes: 0 ok, 1 failure, 4 Excel not available or already running.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareGrid } from './compare.mjs'

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const CACHE = join(ROOT, '.cache', 'spreadsheet-verification')
const MANIFEST_PATH = join(CACHE, 'manifest.json')
const RESULTS_PATH = join(CACHE, 'excel-results.json')
const SCRIPT_PATH = join(ROOT, 'scripts', 'spreadsheet-verification', 'excel.ps1')
const TIMEOUT_MS = 120_000

function runCommand(command, args, timeoutMs, onTimeout) {
  return new Promise((resolveRun) => {
    const started = Date.now()
    const child = spawn(command, args, { windowsHide: true })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
      if (typeof onTimeout === 'function') onTimeout()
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

function listExcelProcesses() {
  return new Promise((resolveRun) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "(Get-Process EXCEL -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id) -join ','",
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

function excelAvailability() {
  return new Promise((resolveRun) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "$t=[type]::GetTypeFromProgID('Excel.Application'); if($t){'progid=present'}else{'progid=absent'}; $p=@(Get-Process EXCEL -ErrorAction SilentlyContinue); if($p.Count -gt 0){'running=' + ($p.Id -join ',')}else{'running=none'}",
      ],
      { windowsHide: true },
    )
    let output = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.on('close', () => resolveRun(output.trim()))
    child.on('error', () => resolveRun('progid=absent\nrunning=none'))
  })
}

function adaptGrid(payload) {
  const rows = []
  let columnCount = 0
  for (const cell of payload.cells) {
    const rowIndex = cell.row - 1
    if (rows[rowIndex] === undefined) rows[rowIndex] = []
    const value2 = cell.value2
    let classification = 'empty'
    // "$cell.Value" is a parameterized COM property and reports PSParameterizedProperty;
    // Value2 is the value actually read, so its .NET type is the meaningful one.
    let valueType = cell.value2Type ?? ''
    if (cell.hasFormula) {
      classification = 'formula'
    } else if (typeof value2 === 'string') {
      classification = 'string'
    } else if (typeof value2 === 'boolean') {
      classification = 'number'
      valueType = 'Boolean'
    } else if (typeof value2 === 'number') {
      classification = 'number'
    } else if (value2 === null || value2 === undefined) {
      classification = cell.text === '' ? 'empty' : 'string'
    }
    rows[rowIndex][cell.column - 1] = {
      classification,
      valueType,
      value: value2 === null || value2 === undefined ? '' : String(value2),
      formula: cell.formula ?? '',
      text: cell.text ?? '',
      numberFormat: cell.numberFormat ?? '',
      value2Type: cell.value2Type ?? '',
    }
    columnCount = Math.max(columnCount, cell.column)
  }
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index] === undefined) rows[index] = []
  }
  return { rows, rowCount: rows.length, columnCount }
}

const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))

async function main() {
  const availability = await excelAvailability()
  console.log(`Excel availability: ${availability.replace(/\n/g, '; ')}`)
  if (!availability.includes('progid=present') || !availability.includes('running=none')) {
    console.log('Excel is not available or was already running; skipping Excel analysis.')
    process.exit(4)
  }
  if (!existsSync(MANIFEST_PATH)) {
    console.error(`missing ${MANIFEST_PATH}; run build-cases.mjs first`)
    process.exit(1)
  }
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'))
  const tempDir = mkdtempSync(join(tmpdir(), 'cleansheet-excel-'))
  const cases = []
  let version = ''
  let build = ''

  for (const entry of manifest.cases) {
    const csvPath = join(CACHE, entry.fileName)
    const jsonPath = join(tempDir, `${entry.id}.json`)
    let timedOutExcelPids = []
    console.log(`opening ${entry.fileName} in Excel…`)
    const run = await runCommand(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SCRIPT_PATH,
        '-CsvPath',
        csvPath,
        '-OutputJson',
        jsonPath,
      ],
      TIMEOUT_MS,
      () => {
        void (async () => {
          const pids = await listExcelProcesses()
          timedOutExcelPids = pids
          await killProcesses(pids)
        })()
      },
    )
    const result = {
      id: entry.id,
      fileName: entry.fileName,
      command: ['powershell.exe -NoProfile -ExecutionPolicy Bypass -File excel.ps1', '-CsvPath', entry.fileName],
      durationMs: run.durationMs,
      exitCode: run.code,
      timedOut: run.timedOut,
      stdout: run.stdout.trim(),
      stderr: run.stderr.trim(),
    }
    if (timedOutExcelPids.length > 0) result.killedExcelProcesses = timedOutExcelPids

    if (!existsSync(jsonPath)) {
      result.error = run.timedOut ? 'Excel did not finish within 120 s' : 'no JSON output was produced'
      cases.push(result)
      console.error(`  failed: ${result.error}`)
      if (run.timedOut) {
        await delay(1000)
        const leftover = await listExcelProcesses()
        if (leftover.length > 0) {
          await killProcesses(leftover)
          result.killedExcelProcesses = [...(result.killedExcelProcesses ?? []), ...leftover]
        }
      }
      continue
    }

    const payload = JSON.parse(readFileSync(jsonPath, 'utf8').replace(/^\uFEFF/, ''))
    if (payload.version) version = payload.version
    if (payload.build) build = payload.build
    const grid = adaptGrid(payload)
    const { differences, apostrophe } = compareGrid(entry, grid)
    result.usedRange = payload.usedRange
    result.grid = grid
    result.differences = differences
    result.apostrophe = apostrophe
    cases.push(result)
    console.log(
      `  ${grid.rowCount} rows x ${grid.columnCount} cols, ${differences.length} difference(s), ` +
        `${apostrophe.length} mitigated cell(s)`,
    )
  }

  const remainingExcel = await listExcelProcesses()
  if (remainingExcel.length > 0) {
    console.log(`stopping EXCEL processes that appeared during this run: ${remainingExcel.join(',')}`)
    await killProcesses(remainingExcel)
    await delay(1000)
  }
  const finalExcel = await listExcelProcesses()

  rmSync(tempDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })

  const failures = cases.filter((entry) => entry.error !== undefined).length
  const results = {
    application: { name: 'Excel', version, build },
    generatedAt: new Date().toISOString(),
    node: process.version,
    cases,
    remainingProcesses: finalExcel,
    failures,
  }
  writeFileSync(RESULTS_PATH, `${JSON.stringify(results, null, 2)}\n`)
  console.log(`results: ${RESULTS_PATH}`)
  console.log(
    finalExcel.length === 0
      ? 'no EXCEL process remains that this run started'
      : `WARNING: EXCEL processes still running: ${finalExcel.join(',')}`,
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(String(error))
  process.exit(1)
})
