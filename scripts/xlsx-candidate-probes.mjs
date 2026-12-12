#!/usr/bin/env node
/**
 * Scratch-only B1.4 candidate evaluation. Candidate packages are installed into isolated
 * /tmp prefixes by the workflow. This never changes the application manifest or lockfile.
 */
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(process.cwd())
const outDir = process.env.XLSX_PROBE_DIR || '/tmp/tabelform-xlsx-probes'
const reportPath = join(outDir, 'candidate-report.json')
const fixturePath = join(outDir, 'feature-rich.xlsx')
const drawingsFixturePath = join(outDir, 'feature-rich-drawings.xlsx')
const commentsFixturePath = join(outDir, 'feature-rich-comments.xlsx')
const libreOfficeFixturePath = join(outDir, 'feature-rich-libreoffice.xlsx')
const variants = ['ratio', 'traversal', 'external', 'external-entity', 'dtd', 'oversized', 'underdeclared', 'entries']
let externalRelationshipRequests = 0
const candidates = [
  { id: 'exceljs-community', packageName: 'exceljs-community', version: '5.3.0', writable: true },
  { id: 'exceljs-hardened', packageName: 'exceljs-hardened', version: '5.1.1', writable: true },
  { id: 'read-excel-file', packageName: 'read-excel-file/node', version: '9.3.25', writable: false },
]

function runPython(args) {
  return execFileSync('python3', [join(root, 'scripts/xlsx-candidate-fixtures.py'), ...args], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
}

function loadCandidate(candidate) {
  const key = 'CANDIDATE_' + candidate.id.replaceAll('-', '_').toUpperCase()
  const prefix = process.env[key]
  if (!prefix) throw new Error('missing isolated prefix for ' + candidate.id)
  const requireFromPrefix = createRequire(join(prefix, 'package.json'))
  return { moduleValue: requireFromPrefix(candidate.packageName) }
}

function getWorkbookConstructor(moduleValue) {
  const value = moduleValue && moduleValue.default ? moduleValue.default : moduleValue
  if (typeof value?.Workbook === 'function') return value.Workbook
  if (typeof value === 'function' && value.prototype?.xlsx) return value
  throw new Error('candidate does not expose an ExcelJS-compatible Workbook constructor')
}

function readFeatures(workbook) {
  const sheets = workbook.worksheets || []
  return {
    sheetNames: sheets.map((sheet) => sheet.name),
    sheetStates: Object.fromEntries(sheets.map((sheet) => [sheet.name, sheet.state || 'unknown'])),
    mergedRanges: sheets.map((sheet) => ({
      sheet: sheet.name,
      ranges: sheet.model?.merges || Object.keys(sheet._merges || {}),
    })),
    tableNames: sheets.map((sheet) => ({ sheet: sheet.name, names: Object.keys(sheet.tables || {}) })),
    validationCounts: sheets.map((sheet) => ({
      sheet: sheet.name,
      count: sheet.dataValidations?.model?.length || Object.keys(sheet.dataValidations?.model || {}).length,
    })),
    comments: sheets.map((sheet) => ({ sheet: sheet.name, a2: Boolean(sheet.getCell?.('A2')?.note) })),
    hyperlinks: sheets.map((sheet) => ({
      sheet: sheet.name,
      a2: sheet.getCell?.('A2')?.hyperlink?.hyperlink || sheet.getCell?.('A2')?.hyperlink?.target || null,
    })),
    definedNames: workbook.definedNames?.model || null,
    chartCounts: sheets.map((sheet) => ({ sheet: sheet.name, count: sheet._charts?.length || 0 })),
    imageCounts: sheets.map((sheet) => ({ sheet: sheet.name, count: sheet.getImages?.().length || 0 })),
    formulaC2: sheets.find((sheet) => sheet.name === 'Data')?.getCell?.('C2')?.value ?? null,
    leadingZeroId: sheets.find((sheet) => sheet.name === 'Data')?.getCell?.('A2')?.value ?? null,
  }
}

async function probeAdversarial(Workbook) {
  const results = []
  for (const kind of variants) {
    const path = join(outDir, 'adversarial-' + kind + '.xlsx')
    const started = performance.now()
    try {
      const workbook = new Workbook()
      await workbook.xlsx.load(readFileSync(path))
      results.push({
        kind,
        accepted: true,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        sheetNames: (workbook.worksheets || []).map((sheet) => sheet.name),
      })
    } catch (error) {
      results.push({
        kind,
        accepted: false,
        durationMs: Math.round((performance.now() - started) * 100) / 100,
        errorName: error?.name || 'Error',
        error: String(error?.message || error).slice(0, 500),
      })
    }
  }
  return results
}

async function probeUnsafeNote(Workbook) {
  const key = '__tabelform_candidate_probe__'
  delete Object.prototype[key]
  const workbook = new Workbook()
  const sheet = workbook.addWorksheet('NoteProbe')
  const unsafe = JSON.parse('{"texts":[{"text":"harmless note"}],"__proto__":{"' + key + '":true},"constructor":{"prototype":{"' + key + '":true}}}')
  let accepted = false
  let error = null
  try {
    sheet.getCell('A1').note = unsafe
    await workbook.xlsx.writeBuffer()
    accepted = true
  } catch (cause) {
    error = String(cause?.message || cause).slice(0, 500)
  }
  const polluted = Object.prototype[key] === true
  delete Object.prototype[key]
  return { accepted, polluted, error }
}

async function evaluateExcelJs(candidate) {
  const started = performance.now()
  const loaded = loadCandidate(candidate)
  const Workbook = getWorkbookConstructor(loaded.moduleValue)
  let sourcePath = fixturePath
  let coreLoadError = null
  let workbook = new Workbook()
  try {
    await workbook.xlsx.load(readFileSync(sourcePath))
  } catch (error) {
    coreLoadError = String(error?.message || error).slice(0, 700)
    sourcePath = libreOfficeFixturePath
    workbook = new Workbook()
    await workbook.xlsx.load(readFileSync(sourcePath))
  }
  const readMs = performance.now() - started
  const before = readFeatures(workbook)
  let outputBytes = null
  let outputSha256 = null
  let outputPath = null
  let afterReopen = null
  let packageComparison = null
  let writeError = null
  try {
    const outputBuffer = await workbook.xlsx.writeBuffer()
    outputPath = join(outDir, candidate.id + '-roundtrip.xlsx')
    writeFileSync(outputPath, Buffer.from(outputBuffer))
    outputBytes = Buffer.byteLength(outputBuffer)
    outputSha256 = createHash('sha256').update(outputBuffer).digest('hex')
    const reopened = new Workbook()
    await reopened.xlsx.load(readFileSync(outputPath))
    afterReopen = readFeatures(reopened)
    packageComparison = JSON.parse(runPython(['compare', sourcePath, outputPath]))
  } catch (error) {
    writeError = { errorName: error?.name || 'Error', error: String(error?.stack || error).slice(0, 2000) }
  }
  const optionalFixtures = {}
  for (const entry of [['comments', commentsFixturePath], ['drawings', drawingsFixturePath]]) {
    try {
      const optionalWorkbook = new Workbook()
      await optionalWorkbook.xlsx.load(readFileSync(entry[1]))
      optionalFixtures[entry[0]] = { accepted: true, features: readFeatures(optionalWorkbook) }
    } catch (error) {
      optionalFixtures[entry[0]] = { accepted: false, errorName: error?.name || 'Error', error: String(error?.message || error).slice(0, 700) }
    }
  }
  return {
    package: candidate.packageName,
    version: candidate.version,
    sourceFixture: sourcePath,
    coreLoadError,
    readMs: Math.round(readMs * 100) / 100,
    writeSucceeded: writeError === null,
    outputBytes,
    outputSha256,
    before,
    afterReopen,
    packageComparison,
    writeError,
    optionalFixtures,
    adversarial: await probeAdversarial(Workbook),
    unsafeNoteSerialization: await probeUnsafeNote(Workbook),
  }
}
async function evaluateReadExcelFile(candidate) {
  const started = performance.now()
  const loaded = loadCandidate(candidate)
  let readModule = loaded.moduleValue
  if (typeof readModule !== 'function') readModule = readModule?.default
  if (typeof readModule !== 'function') throw new Error('read-excel-file did not expose a callable default reader')
  const input = readFileSync(fixturePath)
  const firstSheet = await readModule(input)
  const readMs = performance.now() - started
  let allSheets = null
  let allSheetsError = null
  try {
    allSheets = await readModule(input, { getSheets: true })
  } catch (error) {
    allSheetsError = String(error?.message || error).slice(0, 500)
  }
  const optionalFixtures = {}
  for (const entry of [['comments', commentsFixturePath], ['drawings', drawingsFixturePath]]) {
    try {
      optionalFixtures[entry[0]] = await readModule(readFileSync(entry[1]), { getSheets: true })
    } catch (error) {
      optionalFixtures[entry[0]] = { error: String(error?.message || error).slice(0, 500) }
    }
  }
  const adversarial = []
  for (const kind of variants) {
    const path = join(outDir, 'adversarial-' + kind + '.xlsx')
    const probeStart = performance.now()
    try {
      const parsed = await readModule(readFileSync(path))
      const first = Array.isArray(parsed) ? parsed[0] : null
      const rows = first?.data || []
      const cellValue = rows[4]?.[0] ?? null
      const allStrings = Array.isArray(parsed)
        ? parsed.flatMap((sheet) => (sheet?.data || []).flat()).filter((value) => typeof value === 'string')
        : []
      adversarial.push({
        kind,
        accepted: true,
        durationMs: Math.round((performance.now() - probeStart) * 100) / 100,
        fifthRowFirstCellPreview: typeof cellValue === 'string' ? cellValue.slice(0, 80) : cellValue,
        fifthRowFirstCellLength: typeof cellValue === 'string' ? cellValue.length : null,
        externalEntityMarkerObserved: allStrings.some((value) => value.includes('TABELFORM_EXTERNAL_ENTITY_SHOULD_NOT_BE_READ')),
        internalEntityExpanded: allStrings.some((value) => value.includes('TABELFORM_DTD_SENTINEL')),
        firstSheetCount: Array.isArray(parsed) ? parsed.length : null,
      })
    } catch (error) {
      adversarial.push({
        kind,
        accepted: false,
        durationMs: Math.round((performance.now() - probeStart) * 100) / 100,
        errorName: error?.name || 'Error',
        error: String(error?.message || error).slice(0, 500),
      })
    }
  }
  return {
    package: candidate.packageName,
    version: candidate.version,
    readMs: Math.round(readMs * 100) / 100,
    firstSheetRows: Array.isArray(firstSheet) ? firstSheet.length : null,
    firstSheetFirstRows: Array.isArray(firstSheet) ? firstSheet.slice(0, 4) : null,
    allSheetsResult: allSheets,
    allSheetsError,
    optionalFixtures,
    adversarial,
    writeSupport: false,
    note: 'Read-only candidate; no write/round-trip claim is possible.',
  }
}

async function main() {
  if (!existsSync(fixturePath)) runPython(['build'])
  const trap = createServer((request, response) => {
    externalRelationshipRequests += 1
    response.writeHead(200, { 'content-type': 'text/plain' })
    response.end('external relationship should not be fetched')
  })
  await new Promise((resolveListen) => trap.listen(8765, '127.0.0.1', resolveListen))
  const report = {
    generatedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform + ' ' + process.arch,
    fixture: fixturePath,
    candidates: [],
    errors: [],
    scope: 'Scratch-only; no production dependency, package.json or lockfile mutation.',
  }
  for (const candidate of candidates) {
    try {
      console.log('Evaluating ' + candidate.packageName + '@' + candidate.version + '...')
      const result = candidate.writable
        ? await evaluateExcelJs(candidate)
        : await evaluateReadExcelFile(candidate)
      report.candidates.push({ id: candidate.id, status: 'evaluated', ...result })
      console.log(candidate.id + ': evaluated')
    } catch (error) {
      report.errors.push({
        candidate: candidate.id,
        errorName: error?.name || 'Error',
        error: String(error?.stack || error).slice(0, 3000),
      })
      console.error(candidate.id + ': failed to evaluate: ' + String(error?.message || error))
    }
  }
  await new Promise((resolveClose) => trap.close(resolveClose))
  report.externalRelationshipRequests = externalRelationshipRequests
  const readCandidate = report.candidates.find((candidate) => candidate.id === 'read-excel-file')
  const externalEntityProbe = readCandidate?.adversarial?.find((probe) => probe.kind === 'external-entity')
  const internalEntityProbe = readCandidate?.adversarial?.find((probe) => probe.kind === 'dtd')
  const underdeclaredProbe = readCandidate?.adversarial?.find((probe) => probe.kind === 'underdeclared')
  report.securityAssertions = {
    externalRelationshipNotFetched: externalRelationshipRequests === 0,
    externalEntityNotResolved: externalEntityProbe?.externalEntityMarkerObserved !== true,
    internalEntityNotExpanded: internalEntityProbe?.internalEntityExpanded !== true,
    underdeclaredExpansionRejected: underdeclaredProbe?.accepted !== true,
  }
  writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
  console.log('Candidate report: ' + reportPath)
  console.log('Evaluated ' + report.candidates.length + '/' + candidates.length + ' candidates; ' + report.errors.length + ' evaluation error(s).')
  if (
    report.candidates.length === 0 ||
    !report.securityAssertions.externalRelationshipNotFetched ||
    !report.securityAssertions.externalEntityNotResolved ||
    !report.securityAssertions.internalEntityNotExpanded ||
    !report.securityAssertions.underdeclaredExpansionRejected
  ) process.exitCode = 1
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
