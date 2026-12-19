import { describe, expect, it } from 'vitest'
import { decodeEntities, parseFods } from '../../scripts/spreadsheet-verification/fods.mjs'

function wrap(tableMarkup) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">
  <office:body><office:spreadsheet>
    <table:table table:name="Sheet1">
${tableMarkup}
    </table:table>
  </office:spreadsheet></office:body>
</office:document>`
}

describe('decodeEntities', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeEntities('&amp;&lt;&gt;&quot;&apos;')).toBe('&<>"\'')
    expect(decodeEntities('&#65;&#x42;')).toBe('AB')
    expect(decodeEntities('unknown &nope; stays')).toBe('unknown &nope; stays')
  })
})

describe('parseFods', () => {
  it('reads string, number and formula cells', () => {
    const xml = wrap(`
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>id</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>value</text:p></table:table-cell>
      </table:table-row>
      <table:table-row>
        <table:table-cell office:value-type="float" office:value="2"><text:p>2</text:p></table:table-cell>
        <table:table-cell table:formula="of:=1+1" office:value-type="float" office:value="2"><text:p>2</text:p></table:table-cell>
      </table:table-row>`)
    const grid = parseFods(xml)
    expect(grid.rowCount).toBe(2)
    expect(grid.columnCount).toBe(2)
    expect(grid.rows[0][0]).toMatchObject({ classification: 'string', text: 'id' })
    expect(grid.rows[1][0]).toMatchObject({ classification: 'number', value: '2', text: '2' })
    expect(grid.rows[1][1]).toMatchObject({ classification: 'formula', formula: 'of:=1+1', text: '2' })
  })

  it('keeps apostrophes, quotes and spaces and expands text:s, tab and line-break', () => {
    const xml = wrap(`
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>'=1+1</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>say &quot;hi&quot; &amp; <text:s text:c="2"/>x</text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p> padded </text:p></table:table-cell>
        <table:table-cell office:value-type="string"><text:p>line one<text:line-break/>line two<text:tab/>end</text:p></table:table-cell>
      </table:table-row>`)
    const grid = parseFods(xml)
    expect(grid.rows[0][0].text).toBe("'=1+1")
    expect(grid.rows[0][1].text).toBe('say "hi" &   x')
    expect(grid.rows[0][2].text).toBe(' padded ')
    expect(grid.rows[0][3].text).toBe('line one\nline two\tend')
  })

  it('joins multiple paragraphs with a newline', () => {
    const xml = wrap(`
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>line one</text:p><text:p>line two</text:p></table:table-cell>
      </table:table-row>`)
    const grid = parseFods(xml)
    expect(grid.rows[0][0].text).toBe('line one\nline two')
  })

  it('expands repeated cells and rows and reads empty cells', () => {
    const xml = wrap(`
      <table:table-row table:number-rows-repeated="2">
        <table:table-cell table:number-columns-repeated="3" office:value-type="string"><text:p>a</text:p></table:table-cell>
        <table:table-cell/>
      </table:table-row>`)
    const grid = parseFods(xml)
    expect(grid.rowCount).toBe(2)
    expect(grid.columnCount).toBe(4)
    expect(grid.rows[0].map((cell) => cell.text)).toEqual(['a', 'a', 'a', ''])
    expect(grid.rows[0][3].classification).toBe('empty')
    expect(grid.rows[1].map((cell) => cell.text)).toEqual(['a', 'a', 'a', ''])
  })

  it('classifies date and boolean value types as number and keeps their value', () => {
    const xml = wrap(`
      <table:table-row>
        <table:table-cell office:value-type="date" office:date-value="2024-01-02"><text:p>01/02/2024</text:p></table:table-cell>
        <table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>TRUE</text:p></table:table-cell>
      </table:table-row>`)
    const grid = parseFods(xml)
    expect(grid.rows[0][0]).toMatchObject({
      classification: 'number',
      valueType: 'date',
      value: '2024-01-02',
      text: '01/02/2024',
    })
    expect(grid.rows[0][1]).toMatchObject({ classification: 'number', valueType: 'boolean', value: 'true' })
  })

  it('ignores unrelated markup and tolerates whitespace between elements', () => {
    const xml = wrap(`
      <table:table-column table:number-columns-repeated="2"/>
      <table:table-row>
        <table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell>
      </table:table-row>`)
    const grid = parseFods(xml)
    expect(grid.rowCount).toBe(1)
    expect(grid.rows[0]).toHaveLength(1)
    expect(grid.rows[0][0].text).toBe('x')
  })
})
