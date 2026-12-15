import { writeXlsxStreamSheets } from 'hucre';

const MAX_CELL_TEXT = 32_767;

function assertCellText(value, location) {
  if (typeof value === 'string' && value.length > MAX_CELL_TEXT) {
    throw new Error(
      \`\${location} has \${value.length} characters; Excel's cell text limit is \${MAX_CELL_TEXT}.\`
    );
  }
  if (value && typeof value === 'object') {
    if (typeof value.value === 'string') {
      assertCellText(value.value, location);
    }
    if (typeof value.text === 'string') {
      assertCellText(value.text, location);
    }
    if (Array.isArray(value.richText)) {
      const combined = value.richText.map(run => String(run.text ?? '')).join('');
      assertCellText(combined, location + ' rich text');
    }
  }
}

async function* guardedRows(rows, sheetName) {
  for await (const row of rows) {
    if (Array.isArray(row)) {
      row.forEach((cell, index) => assertCellText(cell, \`\${sheetName} column \${index + 1}\`));
    } else if (row && typeof row === 'object') {
      for (const [key, cell] of Object.entries(row)) {
        assertCellText(cell, \`\${sheetName}.\${key}\`);
      }
    }
    yield row;
  }
}

export function safeWriteXlsxStreamSheets(sheets, options) {
  const guarded = sheets.map(sheet => {
    for (const [index, column] of (sheet.columns ?? []).entries()) {
      assertCellText(column.header, \`\${sheet.name} header \${index + 1}\`);
    }
    return {
      ...sheet,
      rows: guardedRows(sheet.rows, sheet.name)
    };
  });
  return writeXlsxStreamSheets(guarded, options);
}
