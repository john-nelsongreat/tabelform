import {
  Unzip,
  UnzipInflate,
  UnzipPassThrough,
  type UnzipFile,
} from 'fflate'
import { Parser as SAXParser } from 'saxen'

import { inspectZipArchive } from '../import/detect-format'
import {
  MAX_XLSX_ENTRY_EXPANDED_BYTES,
  MAX_XLSX_EXPANDED_BYTES,
} from './validate'
import type {
  ExcelWorkbookMetadata,
  ExcelWorkbookMetadataInput,
  ExcelWorkbookMetadataReader,
} from './inspect'
import type {
  ExcelCellRange,
  ExcelDefinedName,
  ExcelFidelityRecord,
  ExcelPackagePart,
  ExcelWorksheet,
} from './model'

interface Relationship {
  id: string
  type: string
  target: string
  targetMode: 'external' | 'internal'
  resolvedTarget: string | null
}

interface SheetDescriptor {
  name: string
  sheetId: string
  state: 'visible' | 'hidden' | 'very-hidden'
  relationshipId: string
}

interface WorkbookXmlInfo {
  sheets: SheetDescriptor[]
  extensionListCount: number
  definedNames: Array<{
    name: string
    formulaText: string
    localSheetId: number | null
    hidden: boolean
  }>
  dateSystem: '1900' | '1904'
  calculationMode: 'automatic' | 'manual' | 'auto-no-table' | null
}

interface WorksheetXmlInfo {
  dimensionReference: string | null
  mergedReferences: string[]
  tableRelationshipIds: string[]
  drawingRelationshipIds: string[]
  formulaCount: number
  cachedValueCount: number
  booleanCellCount: number
  extensionListCount: number
  headerFooterCount: number
  validationCount: number
  hyperlinkCount: number
  maxRow: number
  maxColumn: number
  cellCount: number
  formulaCellAddresses: string[]
  emptyStringCellAddresses: string[]
  cellSemanticsComplete: boolean
}

interface ContentTypeInfo {
  overrides: Map<string, string>
  defaults: Map<string, string>
}

interface ExtractedPart {
  bytes: Uint8Array
}

function calculateCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

const MAX_XML_PART_BYTES = MAX_XLSX_ENTRY_EXPANDED_BYTES
const MAX_TRACKED_CELL_SEMANTICS = 250_000
const REQUIRED_INITIAL_PARTS = [
  '[Content_Types].xml',
  'xl/workbook.xml',
  'xl/_rels/workbook.xml.rels',
] as const

function localName(name: string): string {
  const separator = name.lastIndexOf(':')
  return separator < 0 ? name : name.slice(separator + 1)
}

function attribute(attributes: Record<string, string>, name: string): string | undefined {
  if (attributes[name] !== undefined) return attributes[name]
  const colon = name.indexOf(':')
  if (colon >= 0) {
    const suffix = name.slice(colon + 1)
    if (attributes[suffix] !== undefined) return attributes[suffix]
  }
  return undefined
}

function parseXml(
  bytes: Uint8Array,
  handlers: {
    open?: (name: string, attributes: Record<string, string>) => void
    text?: (value: string) => void
    close?: (name: string) => void
  },
): void {
  const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (/<\s*!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new Error('DTD and entity declarations are not accepted in workbook XML.')
  }

  const parser = new SAXParser()
  parser.on('openTag', (name, getAttributes, decodeEntities) => {
    const attributes = getAttributes()
    for (const attributeName of Object.keys(attributes)) {
      attributes[attributeName] = decodeEntities(attributes[attributeName] ?? '')
    }
    handlers.open?.(localName(name), attributes)
  })
  parser.on('text', (value, decodeEntities) => handlers.text?.(decodeEntities(value)))
  parser.on('closeTag', (name) => handlers.close?.(localName(name)))
  parser.on('error', (error) => {
    throw error
  })
  parser.write(xml)
  parser.end()
}

function concatenate(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  const result = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

function shouldExtractPart(path: string): boolean {
  if (REQUIRED_INITIAL_PARTS.includes(path as (typeof REQUIRED_INITIAL_PARTS)[number])) return true
  if (path.endsWith('.rels')) return true
  if (path === 'xl/styles.xml') return true
  if (path === 'xl/sharedStrings.xml') return true
  if (path.startsWith('xl/worksheets/') && path.endsWith('.xml')) return true
  if (path.startsWith('xl/tables/') && path.endsWith('.xml')) return true
  if (path.startsWith('xl/drawings/') && path.endsWith('.xml')) return true
  if (path.startsWith('xl/comments') && path.endsWith('.xml')) return true
  if (path.startsWith('xl/threadedComments/') && path.endsWith('.xml')) return true
  if (path.startsWith('xl/externalLinks/') && path.endsWith('.xml')) return true
  return false
}

/**
 * Extract only metadata-bearing XML parts. The ZIP structure and declared budgets
 * are checked by B5.2 first. This second boundary enforces actual per-part and total
 * output limits and verifies the expanded size and CRC against the central directory.
 */
function extractMetadataParts(
  bytes: Uint8Array,
  entries: ReturnType<typeof inspectZipArchive>['entries'],
): Map<string, ExtractedPart> {
  const entriesByPath = new Map(entries.map((entry) => [entry.path, entry]))
  const wanted = new Set(entries.filter((entry) => shouldExtractPart(entry.path)).map((entry) => entry.path))
  const pending = new Set(wanted)
  const extracted = new Map<string, ExtractedPart>()
  let totalExpandedBytes = 0
  let failure: Error | null = null

  const unzip = new Unzip((file: UnzipFile) => {
    if (failure || !wanted.has(file.name)) return
    const summary = entriesByPath.get(file.name)
    if (!summary) {
      failure = new Error('The ZIP reader returned a part absent from the validated central directory.')
      return
    }

    const chunks: Uint8Array[] = []
    let actualBytes = 0
    file.ondata = (error, chunk, final) => {
      if (failure) return
      if (error) {
        failure = error
        return
      }

      actualBytes += chunk.byteLength
      totalExpandedBytes += chunk.byteLength
      if (actualBytes > MAX_XML_PART_BYTES || actualBytes > summary.expandedBytes) {
        failure = new Error('An OOXML metadata part exceeded its declared or actual expansion limit.')
        file.terminate()
        return
      }
      if (totalExpandedBytes > MAX_XLSX_EXPANDED_BYTES) {
        failure = new Error('The extracted OOXML metadata exceeded the aggregate expansion limit.')
        file.terminate()
        return
      }

      chunks.push(chunk)
      if (!final) return

      if (actualBytes !== summary.expandedBytes) {
        failure = new Error('An OOXML metadata part did not match its declared expanded size.')
        return
      }
      const partBytes = concatenate(chunks, actualBytes)
      if (calculateCrc32(partBytes) !== (summary.crc32 >>> 0)) {
        failure = new Error('An OOXML metadata part failed its CRC check.')
        return
      }

      extracted.set(file.name, { bytes: partBytes })
      pending.delete(file.name)
    }

    try {
      file.start()
    } catch (error) {
      failure = error instanceof Error ? error : new Error('An OOXML metadata part could not be decompressed.')
    }
  })

  unzip.register(UnzipPassThrough)
  unzip.register(UnzipInflate)
  try {
    unzip.push(bytes, true)
  } catch (error) {
    failure = error instanceof Error ? error : new Error('The workbook ZIP stream could not be read.')
  }

  if (failure) throw failure
  if (pending.size > 0) {
    throw new Error('One or more metadata-bearing OOXML parts could not be extracted.')
  }
  return extracted
}

function parseContentTypes(bytes: Uint8Array): ContentTypeInfo {
  const overrides = new Map<string, string>()
  const defaults = new Map<string, string>()
  parseXml(bytes, {
    open(name, attributes) {
      if (name === 'Override') {
        const partName = attributes.PartName?.replace(/^\/+/, '')
        if (partName && attributes.ContentType) overrides.set(partName, attributes.ContentType)
      } else if (name === 'Default' && attributes.Extension && attributes.ContentType) {
        defaults.set(attributes.Extension.toLowerCase(), attributes.ContentType)
      }
    },
  })
  return { overrides, defaults }
}

function parseWorkbookXml(bytes: Uint8Array): WorkbookXmlInfo {
  const sheets: SheetDescriptor[] = []
  const definedNames: WorkbookXmlInfo['definedNames'] = []
  let dateSystem: '1900' | '1904' = '1900'
  let calculationMode: WorkbookXmlInfo['calculationMode'] = null
  let extensionListCount = 0
  let currentDefinedName: WorkbookXmlInfo['definedNames'][number] | null = null

  parseXml(bytes, {
    open(name, attributes) {
      if (name === 'extLst') {
        extensionListCount += 1
      } else if (name === 'workbookPr') {
        const date1904 = attributes.date1904?.toLowerCase()
        if (date1904 === '1' || date1904 === 'true') dateSystem = '1904'
      } else if (name === 'calcPr') {
        const mode = attributes.calcMode
        calculationMode =
          mode === 'auto' ? 'automatic' :
          mode === 'manual' ? 'manual' :
          mode === 'autoNoTable' ? 'auto-no-table' : null
      } else if (name === 'sheet') {
        const sheetId = attributes.sheetId
        const relationshipId = attribute(attributes, 'r:id')
        if (!attributes.name || !sheetId || !relationshipId) {
          throw new Error('A workbook sheet is missing its name, ID, or relationship reference.')
        }
        const state = attributes.state
        sheets.push({
          name: attributes.name,
          sheetId,
          state: state === 'hidden' ? 'hidden' : state === 'veryHidden' ? 'very-hidden' : 'visible',
          relationshipId,
        })
      } else if (name === 'definedName') {
        const localSheetId = attributes.localSheetId
        currentDefinedName = {
          name: attributes.name ?? '',
          formulaText: '',
          localSheetId: localSheetId === undefined ? null : Number(localSheetId),
          hidden: attributes.hidden === '1' || attributes.hidden?.toLowerCase() === 'true',
        }
      }
    },
    text(value) {
      if (currentDefinedName) currentDefinedName.formulaText += value
    },
    close(name) {
      if (name === 'definedName' && currentDefinedName) {
        if (!currentDefinedName.name) throw new Error('A workbook defined name is missing its name.')
        definedNames.push(currentDefinedName)
        currentDefinedName = null
      }
    },
  })

  if (sheets.length === 0) throw new Error('The workbook contains no worksheet declarations.')
  return { sheets, definedNames, dateSystem, calculationMode, extensionListCount }
}

function parseRelationships(bytes: Uint8Array): Array<Omit<Relationship, 'resolvedTarget'>> {
  const relationships: Array<Omit<Relationship, 'resolvedTarget'>> = []
  parseXml(bytes, {
    open(name, attributes) {
      if (name !== 'Relationship') return
      const id = attributes.Id
      const type = attributes.Type
      const target = attributes.Target
      if (!id || !type || target === undefined) {
        throw new Error('A package relationship is missing a required attribute.')
      }
      relationships.push({
        id,
        type,
        target,
        targetMode: attributes.TargetMode?.toLowerCase() === 'external' ? 'external' : 'internal',
      })
    },
  })
  return relationships
}

function relationshipSourcePath(relsPath: string): string {
  if (relsPath === '_rels/.rels') return ''
  const match = /^(.*)\/_rels\/([^/]+)\.rels$/.exec(relsPath)
  if (!match) throw new Error('A package relationships part has an invalid path.')
  return match[1] ? match[1] + '/' + match[2] : match[2]!
}

function resolveInternalTarget(sourcePartPath: string, target: string, packagePaths: Set<string>): string {
  let decoded: string
  try {
    decoded = decodeURIComponent(target)
  } catch {
    throw new Error('A package relationship contains an invalid encoded target.')
  }
  if (decoded.includes('\\') || decoded.includes('\0') || decoded.includes('://') || decoded.includes('#') || decoded.includes('?')) {
    throw new Error('A package relationship contains an unsafe internal target.')
  }

  const segments = decoded.startsWith('/')
    ? []
    : sourcePartPath.includes('/')
      ? sourcePartPath.slice(0, sourcePartPath.lastIndexOf('/')).split('/')
      : []
  const targetSegments = decoded.replace(/^\/+/, '').split('/')
  for (const segment of targetSegments) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (segments.length === 0) throw new Error('A package relationship escapes the OOXML package root.')
      segments.pop()
    } else {
      segments.push(segment)
    }
  }
  const resolved = segments.join('/')
  if (!resolved || !packagePaths.has(resolved)) {
    throw new Error('A package relationship points to a missing internal part.')
  }
  return resolved
}

function parseAllRelationships(
  parts: Map<string, ExtractedPart>,
  packagePaths: Set<string>,
): {
  bySource: Map<string, Map<string, Relationship>>
  relationshipTypeByTarget: Map<string, string>
  externalTargets: string[]
} {
  const bySource = new Map<string, Map<string, Relationship>>()
  const relationshipTypeByTarget = new Map<string, string>()
  const externalTargets: string[] = []

  for (const [relsPath, part] of parts) {
    if (!relsPath.endsWith('.rels')) continue
    const source = relationshipSourcePath(relsPath)
    const relationships = parseRelationships(part.bytes)
    const map = new Map<string, Relationship>()
    for (const relationship of relationships) {
      const resolvedTarget = relationship.targetMode === 'external'
        ? null
        : resolveInternalTarget(source, relationship.target, packagePaths)
      const resolved: Relationship = { ...relationship, resolvedTarget }
      if (map.has(relationship.id)) throw new Error('A relationships part contains duplicate relationship IDs.')
      map.set(relationship.id, resolved)
      if (resolvedTarget) relationshipTypeByTarget.set(resolvedTarget, relationship.type)
      if (relationship.targetMode === 'external') externalTargets.push(relationship.target)
    }
    bySource.set(source, map)
  }

  return { bySource, relationshipTypeByTarget, externalTargets }
}

function parseCellReference(reference: string): { row: number; column: number } {
  const normalized = reference.replace(/\$/g, '')
  const match = /^([A-Z]{1,3})([1-9]\d*)$/i.exec(normalized)
  if (!match) throw new Error('A worksheet contains an invalid cell reference.')
  let column = 0
  for (const character of match[1]!.toUpperCase()) {
    column = column * 26 + character.charCodeAt(0) - 64
  }
  const row = Number(match[2])
  if (row > 1_048_576 || column > 16_384) throw new Error('A worksheet cell reference exceeds Excel limits.')
  return { row, column }
}

function parseRangeReference(reference: string, sheetId: string): ExcelCellRange {
  const [startReference, endReference = startReference] = reference.split(':')
  if (!startReference || !endReference) throw new Error('A worksheet contains an invalid range reference.')
  const start = parseCellReference(startReference)
  const end = parseCellReference(endReference)
  return {
    sheetId,
    startRow: start.row,
    startColumn: start.column,
    endRow: end.row,
    endColumn: end.column,
  }
}

function parseEmptySharedStringIndexes(bytes: Uint8Array | undefined): Set<number> {
  const emptyIndexes = new Set<number>()
  if (!bytes) return emptyIndexes
  let currentIndex = -1
  let currentValue = ''
  let insideString = false
  let insideText = false
  parseXml(bytes, {
    open(name) {
      if (name === 'si') {
        currentIndex += 1
        currentValue = ''
        insideString = true
      } else if (name === 't' && insideString) {
        insideText = true
      }
    },
    text(value) {
      if (insideString && insideText) currentValue += value
    },
    close(name) {
      if (name === 't') insideText = false
      if (name === 'si' && insideString) {
        if (currentValue === '') emptyIndexes.add(currentIndex)
        insideString = false
      }
    },
  })
  return emptyIndexes
}

function parseWorksheetXml(
  bytes: Uint8Array,
  emptySharedStringIndexes: ReadonlySet<number>,
  hasSharedStringsPart: boolean,
): WorksheetXmlInfo {
  const info: WorksheetXmlInfo = {
    dimensionReference: null,
    mergedReferences: [],
    tableRelationshipIds: [],
    drawingRelationshipIds: [],
    formulaCount: 0,
    cachedValueCount: 0,
    booleanCellCount: 0,
    extensionListCount: 0,
    headerFooterCount: 0,
    validationCount: 0,
    hyperlinkCount: 0,
    maxRow: 0,
    maxColumn: 0,
    cellCount: 0,
    formulaCellAddresses: [],
    emptyStringCellAddresses: [],
    cellSemanticsComplete: true,
  }

  let currentCell: {
    reference: string | null
    type: string | null
    formula: boolean
    valueText: string
    inlineText: string
    readingValue: boolean
    readingInlineText: boolean
  } | null = null

  parseXml(bytes, {
    open(name, attributes) {
      if (name === 'dimension' && attributes.ref) {
        info.dimensionReference = attributes.ref
      } else if (name === 'mergeCell' && attributes.ref) {
        info.mergedReferences.push(attributes.ref)
      } else if (name === 'tablePart') {
        const id = attribute(attributes, 'r:id')
        if (id) info.tableRelationshipIds.push(id)
      } else if (name === 'drawing') {
        const id = attribute(attributes, 'r:id')
        if (id) info.drawingRelationshipIds.push(id)
      } else if (name === 'extLst') {
        info.extensionListCount += 1
      } else if (name === 'headerFooter') {
        info.headerFooterCount += 1
      } else if (name === 'dataValidation') {
        info.validationCount += 1
      } else if (name === 'hyperlink') {
        info.hyperlinkCount += 1
      } else if (name === 'row' && attributes.r) {
        const row = Number(attributes.r)
        if (Number.isSafeInteger(row) && row > 0 && row <= 1_048_576) {
          info.maxRow = Math.max(info.maxRow, row)
        }
      } else if (name === 'c') {
        info.cellCount += 1
        currentCell = {
          reference: attributes.r?.replace(/\$/g, '').toUpperCase() ?? null,
          type: attributes.t ?? null,
          formula: false,
          valueText: '',
          inlineText: '',
          readingValue: false,
          readingInlineText: false,
        }
        if (attributes.t === 'b') info.booleanCellCount += 1
        if (attributes.r) {
          const cell = parseCellReference(attributes.r)
          info.maxRow = Math.max(info.maxRow, cell.row)
          info.maxColumn = Math.max(info.maxColumn, cell.column)
        }
      } else if (name === 'f') {
        info.formulaCount += 1
        if (currentCell) currentCell.formula = true
      } else if (name === 'v') {
        info.cachedValueCount += 1
        if (currentCell) currentCell.readingValue = true
      } else if (name === 't' && currentCell?.type === 'inlineStr') {
        currentCell.readingInlineText = true
      }
    },
    text(value) {
      if (!currentCell) return
      if (currentCell.readingValue) currentCell.valueText += value
      if (currentCell.readingInlineText) currentCell.inlineText += value
    },
    close(name) {
      if (!currentCell) return
      if (name === 'v') currentCell.readingValue = false
      if (name === 't') currentCell.readingInlineText = false
      if (name !== 'c') return

      const reference = currentCell.reference
      if (reference && currentCell.formula) {
        if (info.formulaCellAddresses.length < MAX_TRACKED_CELL_SEMANTICS) {
          info.formulaCellAddresses.push(reference)
        } else {
          info.cellSemanticsComplete = false
        }
      }

      let emptyString = currentCell.type === 'inlineStr' && currentCell.inlineText === ''
      if (currentCell.type === 'str' && currentCell.valueText === '') emptyString = true
      if (currentCell.type === 's') {
        if (!hasSharedStringsPart) {
          info.cellSemanticsComplete = false
        } else if (currentCell.valueText !== '') {
          const sharedIndex = Number(currentCell.valueText)
          if (Number.isSafeInteger(sharedIndex) && emptySharedStringIndexes.has(sharedIndex)) {
            emptyString = true
          }
        }
      }
      if (reference && emptyString) {
        if (info.emptyStringCellAddresses.length < MAX_TRACKED_CELL_SEMANTICS) {
          info.emptyStringCellAddresses.push(reference)
        } else {
          info.cellSemanticsComplete = false
        }
      }
      currentCell = null
    },
  })

  return info
}

function parseTableName(bytes: Uint8Array): string {
  let name: string | null = null
  parseXml(bytes, {
    open(tagName, attributes) {
      if (tagName === 'table') name = attributes.displayName ?? attributes.name ?? null
    },
  })
  if (!name) throw new Error('A table part is missing its name.')
  return name
}

function parseStyles(bytes: Uint8Array | undefined): number {
  if (!bytes) return 0
  let numberFormatCount = 0
  parseXml(bytes, {
    open(name) {
      if (name === 'numFmt') numberFormatCount += 1
    },
  })
  return numberFormatCount
}

function contentTypeFor(path: string, contentTypes: ContentTypeInfo): string | null {
  const override = contentTypes.overrides.get(path)
  if (override) return override
  const dot = path.lastIndexOf('.')
  const extension = dot < 0 ? '' : path.slice(dot + 1).toLowerCase()
  return contentTypes.defaults.get(extension) ?? null
}

function fidelityRecord(
  feature: ExcelFidelityRecord['feature'],
  paths: string[],
  detail: string,
  status: ExcelFidelityRecord['status'] = paths.length > 0 ? 'preserved' : 'not-inspected',
): ExcelFidelityRecord {
  return {
    feature,
    status,
    detail,
    affectedPartPaths: [...new Set(paths)].slice(0, 500),
  }
}

function buildFidelityRecords(input: {
  packagePaths: string[]
  worksheetParts: string[]
  worksheetInfo: WorksheetXmlInfo[]
  definedNameCount: number
  tableParts: string[]
  numberFormatCount: number
  externalTargets: string[]
  hasHiddenSheets: boolean
  extensionListPaths: string[]
  headerFooterPaths: string[]
}): ExcelFidelityRecord[] {
  const all = input.packagePaths
  const worksheetXml = input.worksheetInfo
  const formulas = worksheetXml.reduce((count, sheet) => count + sheet.formulaCount, 0)
  const cachedValues = worksheetXml.reduce((count, sheet) => count + sheet.cachedValueCount, 0)
  const booleanCells = worksheetXml.reduce((count, sheet) => count + sheet.booleanCellCount, 0)
  const validations = worksheetXml.reduce((count, sheet) => count + sheet.validationCount, 0)
  const hyperlinks = worksheetXml.reduce((count, sheet) => count + sheet.hyperlinkCount, 0)
  const partsWhere = (predicate: (sheet: WorksheetXmlInfo) => boolean) =>
    input.worksheetParts.filter((_, index) => {
      const sheet = worksheetXml[index]
      return sheet !== undefined && predicate(sheet)
    })
  const booleanCellParts = partsWhere((sheet) => sheet.booleanCellCount > 0)
  const formulaParts = partsWhere((sheet) => sheet.formulaCount > 0)
  const cachedValueParts = partsWhere((sheet) => sheet.cachedValueCount > 0)
  const mergedParts = partsWhere((sheet) => sheet.mergedReferences.length > 0)
  const validationParts = partsWhere((sheet) => sheet.validationCount > 0)
  const hyperlinkParts = partsWhere((sheet) => sheet.hyperlinkCount > 0)
  const merged = mergedParts.length > 0
  const hiddenSheets = input.hasHiddenSheets
  const pathsMatching = (predicate: (path: string) => boolean) => all.filter(predicate)
  const styleParts = pathsMatching((path) => path === 'xl/styles.xml')
  const chartParts = pathsMatching((path) => path.startsWith('xl/charts/'))
  const commentParts = pathsMatching((path) => /xl\/(threadedComments|comments)/.test(path))
  const imageParts = pathsMatching((path) => path.startsWith('xl/media/'))
  const macroParts = pathsMatching((path) => /(^|\/)vbaProject\.bin$/i.test(path))
  const externalParts = pathsMatching((path) => path.startsWith('xl/externalLinks/'))
  const pivotTableParts = pathsMatching((path) => path.startsWith('xl/pivotTables/'))
  const knownPath = (path: string) =>
    path === '[Content_Types].xml' ||
    path.startsWith('_rels/') ||
    path.startsWith('docProps/') ||
    path.startsWith('xl/_rels/') ||
    path.startsWith('xl/worksheets/') ||
    path.startsWith('xl/tables/') ||
    path.startsWith('xl/drawings/') ||
    path.startsWith('xl/charts/') ||
    path.startsWith('xl/media/') ||
    path.startsWith('xl/theme/') ||
    path.startsWith('xl/externalLinks/') ||
    path.startsWith('xl/comments') ||
    path.startsWith('xl/threadedComments/') ||
    path.startsWith('xl/pivot') ||
    path.startsWith('xl/slicer') ||
    path === 'xl/workbook.xml' ||
    path === 'xl/styles.xml' ||
    path === 'xl/sharedStrings.xml' ||
    path === 'xl/calcChain.xml' ||
    path === 'xl/vbaProject.bin'
  const unknownParts = all.filter((path) => !knownPath(path))

  return [
    fidelityRecord('formulas', formulaParts, formulas > 0 ? formulas + ' formula cells detected; original OOXML parts are retained unchanged.' : 'No formula cells detected; original OOXML parts are retained unchanged.'),
    fidelityRecord('cached-values', cachedValueParts, cachedValues > 0 ? cachedValues + ' cached value elements detected; values are not recalculated.' : 'No cached value elements detected.'),
    fidelityRecord('styles', styleParts, styleParts.length ? 'The workbook style part is retained unchanged.' : 'No workbook style part detected.'),
    fidelityRecord('number-formats', input.numberFormatCount > 0 ? styleParts : [], input.numberFormatCount + ' custom number format declarations detected.'),
    fidelityRecord('merged-cells', mergedParts, merged ? 'Merged-cell references were extracted; original worksheet XML is retained unchanged.' : 'No merged-cell references detected.'),
    fidelityRecord('hidden-sheets', hiddenSheets ? ['xl/workbook.xml'] : [], hiddenSheets ? 'Hidden and very-hidden worksheet states are read from workbook.xml; the original package is retained unchanged.' : 'No hidden or very-hidden worksheets detected.'),
    fidelityRecord('tables', input.tableParts, input.tableParts.length + ' table parts were resolved from worksheet relationships.'),
    fidelityRecord('charts', chartParts, chartParts.length + ' chart parts detected; original chart parts are retained unchanged.'),
    fidelityRecord('validations', validationParts, validations + ' data-validation declarations detected.'),
    fidelityRecord('comments', commentParts, commentParts.length + ' comment-related package parts detected.'),
    fidelityRecord('defined-names', input.definedNameCount > 0 ? ['xl/workbook.xml'] : [], input.definedNameCount + ' defined names detected.'),
    fidelityRecord('hyperlinks', hyperlinkParts, hyperlinks + ' worksheet hyperlink declarations detected.'),
    fidelityRecord('images', imageParts, imageParts.length + ' image parts detected.'),
    fidelityRecord('macros', macroParts, macroParts.length ? 'Macro project parts are present but macro-enabled workbooks are not accepted.' : 'No VBA project part detected.', macroParts.length ? 'unsupported' : 'not-inspected'),
    fidelityRecord('external-links', externalParts.length || input.externalTargets.length ? [...externalParts, 'xl/workbook.xml'] : [], (externalParts.length + input.externalTargets.length) + ' external-link package parts or relationships detected; no target was fetched.'),
    fidelityRecord('boolean-cells', booleanCellParts, booleanCells + ' Boolean-typed worksheet cells detected from OOXML cell type attributes.'),
    fidelityRecord('pivot-tables', pivotTableParts, pivotTableParts.length + ' pivot-table definition parts detected; pivot caches and source relationships remain read-only.'),
    fidelityRecord('extension-lists', input.extensionListPaths, input.extensionListPaths.length + ' OOXML extension-list elements detected in workbook or worksheet XML.'),
    fidelityRecord('headers-footers', input.headerFooterPaths, input.headerFooterPaths.length + ' worksheet header/footer declarations detected.'),
    fidelityRecord('unknown-package-parts', unknownParts, unknownParts.length + ' unclassified package parts remain in the immutable source file.'),
  ]
}

/**
 * Concrete B5.3 metadata adapter. It reads package structure and metadata-bearing
 * XML only; cell grids are not returned or retained. The caller has already run
 * B5.2 preflight, and this adapter independently checks actual expanded sizes/CRC.
 */
export class OoxmlExcelWorkbookMetadataReader implements ExcelWorkbookMetadataReader {
  async inspectWorkbook(
    bytes: Uint8Array,
    input: ExcelWorkbookMetadataInput,
  ): Promise<ExcelWorkbookMetadata> {
    const archive = inspectZipArchive(bytes)
    if (!archive.valid || archive.encrypted) throw new Error('The workbook archive did not pass structural inspection.')
    const packagePaths = new Set(archive.entries.map((entry) => entry.path))
    const parts = extractMetadataParts(bytes, archive.entries)

    for (const required of REQUIRED_INITIAL_PARTS) {
      if (!parts.has(required)) throw new Error('A required OOXML workbook part is missing.')
    }

    const contentTypes = parseContentTypes(parts.get('[Content_Types].xml')!.bytes)
    const workbookInfo = parseWorkbookXml(parts.get('xl/workbook.xml')!.bytes)
    const relationships = parseAllRelationships(parts, packagePaths)
    const workbookRelationships = relationships.bySource.get('xl/workbook.xml')
    if (!workbookRelationships) throw new Error('The workbook relationships part is missing.')

    const worksheetDescriptors = workbookInfo.sheets.map((sheet, index) => {
      const relationship = workbookRelationships.get(sheet.relationshipId)
      if (!relationship || relationship.targetMode !== 'internal' || !relationship.resolvedTarget) {
        throw new Error('A worksheet relationship is missing or external.')
      }
      if (!relationship.type.endsWith('/worksheet')) {
        throw new Error('A workbook sheet relationship does not target a worksheet part.')
      }
      return { ...sheet, index, partPath: relationship.resolvedTarget }
    })

    const sharedStringsPart = parts.get('xl/sharedStrings.xml')
    const emptySharedStringIndexes = parseEmptySharedStringIndexes(sharedStringsPart?.bytes)
    const worksheetInfo = worksheetDescriptors.map((sheet) => {
      const xmlPart = parts.get(sheet.partPath)
      if (!xmlPart) throw new Error('A worksheet XML part referenced by the workbook was not extracted.')
      return parseWorksheetXml(xmlPart.bytes, emptySharedStringIndexes, sharedStringsPart !== undefined)
    })

    const resolvedTableParts: string[] = []
    const worksheetMetadata: ExcelWorksheet[] = worksheetDescriptors.map((sheet, index) => {
      const info = worksheetInfo[index]!
      const sheetRelationships = relationships.bySource.get(sheet.partPath) ?? new Map<string, Relationship>()
      const tablePaths = info.tableRelationshipIds.map((relationshipId) => {
        const relationship = sheetRelationships.get(relationshipId)
        if (!relationship || relationship.targetMode !== 'internal' || !relationship.resolvedTarget || !relationship.type.endsWith('/table')) {
          throw new Error('A worksheet table relationship is missing or invalid.')
        }
        return relationship.resolvedTarget
      })
      const drawingPaths = info.drawingRelationshipIds.map((relationshipId) => {
        const relationship = sheetRelationships.get(relationshipId)
        if (!relationship || relationship.targetMode !== 'internal' || !relationship.resolvedTarget || !relationship.type.endsWith('/drawing')) {
          throw new Error('A worksheet drawing relationship is missing or invalid.')
        }
        return relationship.resolvedTarget
      })
      resolvedTableParts.push(...tablePaths)
      const tableNames = tablePaths.map((tablePath) => {
        const tablePart = parts.get(tablePath)
        if (!tablePart) throw new Error('A worksheet table relationship points to a missing table part.')
        return parseTableName(tablePart.bytes)
      })
      const dimensionFromXml = info.dimensionReference
        ? parseRangeReference(info.dimensionReference, sheet.sheetId)
        : null
      const mergedRanges = info.mergedReferences.map((reference) => parseRangeReference(reference, sheet.sheetId))
      const maxRow = Math.max(
        info.maxRow,
        dimensionFromXml?.endRow ?? 0,
        ...mergedRanges.map((range) => range.endRow),
      )
      const maxColumn = Math.max(
        info.maxColumn,
        dimensionFromXml?.endColumn ?? 0,
        ...mergedRanges.map((range) => range.endColumn),
      )
      const dimension = maxRow > 0 && maxColumn > 0 && (info.cellCount > 0 || mergedRanges.length > 0)
        ? {
            sheetId: sheet.sheetId,
            startRow: Math.min(dimensionFromXml?.startRow ?? 1, 1_048_576),
            startColumn: Math.min(dimensionFromXml?.startColumn ?? 1, 16_384),
            endRow: maxRow,
            endColumn: maxColumn,
          }
        : null

      return {
        id: sheet.sheetId,
        workbookId: input.workbookId,
        name: sheet.name,
        index: sheet.index,
        visibility: sheet.state,
        partPath: sheet.partPath,
        dimension,
        mergedRanges,
        tableNames,
        drawingPartPaths: drawingPaths,
        rowCount: maxRow,
        columnCount: maxColumn,
        formulaCellAddresses: info.formulaCellAddresses,
        emptyStringCellAddresses: info.emptyStringCellAddresses,
        cellSemanticsComplete: info.cellSemanticsComplete,
      }
    })

    const definedNames: ExcelDefinedName[] = workbookInfo.definedNames.map((definedName) => {
      const scopeSheetId = definedName.localSheetId === null
        ? null
        : workbookInfo.sheets[definedName.localSheetId]?.sheetId ?? null
      if (definedName.localSheetId !== null && scopeSheetId === null) {
        throw new Error('A defined name references an invalid worksheet index.')
      }
      return {
        name: definedName.name,
        formulaText: definedName.formulaText,
        scopeSheetId,
        hidden: definedName.hidden,
      }
    })

    const packageParts: ExcelPackagePart[] = archive.entries.map((entry) => ({
      path: entry.path,
      contentType: contentTypeFor(entry.path, contentTypes),
      relationshipType: relationships.relationshipTypeByTarget.get(entry.path) ?? null,
      preservation: 'preserved',
    }))

    const styles = parts.get('xl/styles.xml')?.bytes
    const numberFormatCount = parseStyles(styles)
    const fidelity = buildFidelityRecords({
      packagePaths: archive.entries.map((entry) => entry.path),
      worksheetParts: worksheetDescriptors.map((sheet) => sheet.partPath),
      worksheetInfo,
      definedNameCount: definedNames.length,
      tableParts: resolvedTableParts,
      numberFormatCount,
      externalTargets: relationships.externalTargets,
      hasHiddenSheets: worksheetDescriptors.some((sheet) => sheet.state !== 'visible'),
      extensionListPaths: [
        ...(workbookInfo.extensionListCount > 0 ? ['xl/workbook.xml'] : []),
        ...worksheetDescriptors.flatMap((sheet, index) => worksheetInfo[index]?.extensionListCount ? [sheet.partPath] : []),
      ],
      headerFooterPaths: worksheetDescriptors.flatMap((sheet, index) => worksheetInfo[index]?.headerFooterCount ? [sheet.partPath] : []),
    })

    return {
      format: 'xlsx',
      dateSystem: workbookInfo.dateSystem,
      calculationMode: workbookInfo.calculationMode,
      sheetIds: worksheetDescriptors.map((sheet) => sheet.sheetId),
      definedNames,
      packageParts,
      fidelity,
      worksheets: worksheetMetadata,
    }
  }
}
