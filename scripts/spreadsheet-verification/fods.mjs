// Tolerant reader for the flat-ODS XML that LibreOffice writes with --convert-to fods.
// No dependency: it scans tags and reads only the table/cell markup the evidence needs.

const TAG_PATTERN = /<[^>]*>/g
const ATTRIBUTE_PATTERN = /([A-Za-z_][-A-Za-z0-9_.:]*)\s*=\s*"([^"]*)"/g
// A sheet can repeat empty rows to the sheet height; the evidence never needs that many.
const MAX_REPEAT = 200

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

export function decodeEntities(text) {
  return text.replace(/&(#x?[0-9A-Fa-f]+|[A-Za-z]+);/g, (match, body) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const codePoint = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match
    }
    if (body.startsWith('#')) {
      const codePoint = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match
    }
    return NAMED_ENTITIES[body] ?? match
  })
}

function parseAttributes(tag) {
  const attributes = {}
  ATTRIBUTE_PATTERN.lastIndex = 0
  let match
  while ((match = ATTRIBUTE_PATTERN.exec(tag)) !== null) {
    const name = match[1]
    const value = match[2]
    if (name !== undefined && value !== undefined) attributes[name] = decodeEntities(value)
  }
  return attributes
}

function repeatCount(attributes, name) {
  const raw = attributes[name]
  if (raw === undefined) return 1
  const value = Number.parseInt(raw, 10)
  if (!Number.isFinite(value) || value < 1) return 1
  return Math.min(value, MAX_REPEAT)
}

function classifyCell(attributes, text) {
  const formula = attributes['table:formula'] ?? ''
  if (formula !== '') return { classification: 'formula', formula }
  const valueType = attributes['office:value-type'] ?? ''
  if (valueType === 'string') return { classification: 'string', formula: '' }
  if (valueType !== '' && valueType !== 'void') return { classification: 'number', formula: '' }
  if (text !== '') return { classification: 'string', formula: '' }
  return { classification: 'empty', formula: '' }
}

function cellValue(attributes) {
  return (
    attributes['office:value'] ??
    attributes['office:date-value'] ??
    attributes['office:time-value'] ??
    attributes['office:boolean-value'] ??
    ''
  )
}

/**
 * Parses table markup into rows of cell records:
 * { classification: 'formula'|'number'|'string'|'empty', valueType, value, formula, text }.
 */
export function parseFods(xml) {
  const rows = []
  let row = null
  let rowRepeat = 1
  let cell = null
  let cellRepeat = 1
  let paragraphs = []
  let paragraph = null

  const finishParagraph = () => {
    if (paragraph !== null) {
      paragraphs.push(paragraph)
      paragraph = null
    }
  }

  const finishCell = () => {
    if (cell === null) return
    finishParagraph()
    if (row === null) row = { cells: [] }
    const text = paragraphs.join('\n')
    const attributes = cell.attributes
    const { classification, formula } = classifyCell(attributes, text)
    const record = {
      classification,
      valueType: attributes['office:value-type'] ?? '',
      value: cellValue(attributes),
      formula,
      text,
    }
    for (let index = 0; index < cellRepeat; index += 1) row.cells.push(record)
    cell = null
    cellRepeat = 1
    paragraphs = []
  }

  const finishRow = () => {
    if (row === null) return
    finishCell()
    for (let index = 0; index < rowRepeat; index += 1) rows.push({ cells: [...row.cells] })
    row = null
    rowRepeat = 1
  }

  TAG_PATTERN.lastIndex = 0
  let lastIndex = 0
  let match
  while ((match = TAG_PATTERN.exec(xml)) !== null) {
    const tag = match[0]
    const between = xml.slice(lastIndex, match.index)
    if (between !== '' && paragraph !== null) paragraph += decodeEntities(between)
    lastIndex = TAG_PATTERN.lastIndex

    const nameMatch = /^<\/?([A-Za-z_][-A-Za-z0-9_.:]*)/.exec(tag)
    if (nameMatch === null) continue
    const name = nameMatch[1]
    const closing = tag.startsWith('</')
    const selfClosing = /\/\s*>$/.test(tag)
    const attributes = parseAttributes(tag)

    if (name === 'table:table-row') {
      if (closing) {
        finishRow()
      } else if (selfClosing) {
        row = { cells: [] }
        rowRepeat = repeatCount(attributes, 'table:number-rows-repeated')
        finishRow()
      } else {
        row = { cells: [] }
        rowRepeat = repeatCount(attributes, 'table:number-rows-repeated')
      }
    } else if (name === 'table:table-cell' || name === 'table:covered-table-cell') {
      if (closing) {
        finishCell()
      } else if (selfClosing) {
        if (row === null) row = { cells: [] }
        cell = { attributes }
        cellRepeat = repeatCount(attributes, 'table:number-columns-repeated')
        paragraphs = []
        finishCell()
      } else {
        if (row === null) row = { cells: [] }
        cell = { attributes }
        cellRepeat = repeatCount(attributes, 'table:number-columns-repeated')
        paragraphs = []
        paragraph = null
      }
    } else if (name === 'text:p' || name === 'text:h') {
      if (closing) {
        finishParagraph()
      } else if (selfClosing) {
        if (cell !== null) {
          finishParagraph()
          paragraphs.push('')
        }
      } else if (cell !== null) {
        finishParagraph()
        paragraph = ''
      }
    } else if (name === 'text:line-break') {
      if (!closing && paragraph !== null) paragraph += '\n'
    } else if (name === 'text:tab') {
      if (!closing && paragraph !== null) paragraph += '\t'
    } else if (name === 'text:s') {
      if (!closing && paragraph !== null) {
        const count = Number.parseInt(attributes['text:c'] ?? '1', 10)
        paragraph += ' '.repeat(Number.isFinite(count) && count > 0 ? count : 1)
      }
    }
  }
  if (row !== null) finishRow()

  let columnCount = 0
  for (const entry of rows) columnCount = Math.max(columnCount, entry.cells.length)
  return { rows: rows.map((entry) => entry.cells), rowCount: rows.length, columnCount }
}
