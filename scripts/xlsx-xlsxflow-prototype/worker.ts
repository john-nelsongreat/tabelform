import { SheetWriter } from '@xlsxflow/core';

async function* generateRows(count: number): AsyncGenerator<unknown[]> {
  yield [
    { value: 'ID', style: { font: { bold: true } } },
    { value: 'Account', style: { font: { bold: true } } },
    { value: 'Region', style: { font: { bold: true } } },
    { value: 'Units', style: { font: { bold: true } } },
    { value: 'UnitPrice', style: { font: { bold: true } } },
    { value: 'Status', style: { font: { bold: true } } }
  ];
  const regions = ['North', 'South', 'East', 'West'];
  for (let id = 1; id <= count; id += 1) {
    yield [
      id,
      'ACCT-' + String(id).padStart(6, '0'),
      regions[id % 4],
      id % 1000,
      { value: (id % 100) * 1.17, style: { numFmt: '#,##0.00' } },
      id % 3 ? 'Open' : 'Closed'
    ];
  }
}

self.addEventListener('message', async (event: MessageEvent<{ rows: number }>) => {
  try {
    const rows = event.data.rows;
    if (!Number.isSafeInteger(rows) || rows < 1 || rows > 100_000) {
      throw new Error('Row count is outside the prototype limit');
    }
    const started = performance.now();
    const writer = new SheetWriter({ sharedStrings: false });
    writer.addSheet('Data', generateRows(rows), {
      freezePanes: { row: 1 },
      tables: [{
        name: 'AccountTable',
        ref: 'A1:F' + (rows + 1),
        columns: ['ID', 'Account', 'Region', 'Units', 'UnitPrice', 'Status'],
        style: 'TableStyleMedium2'
      }],
      dataValidations: [{
        sqref: 'D2:D' + (rows + 1),
        type: 'whole',
        operator: 'greaterThan',
        formula1: 0
      }]
    });
    writer.addSheet('Audit', [['Created by XlsxFlow streaming writer']], {
      state: 'veryHidden'
    });
    const stream = writer.write();
    const buffer = await new Response(stream).arrayBuffer();
    const elapsedMs = performance.now() - started;
    const bytes = new Uint8Array(buffer);
    const signature = new Uint8Array([0x50, 0x4b, 0x06, 0x07]);
    let zip64 = false;
    for (let index = 0; index <= bytes.length - signature.length; index += 1) {
      if (signature.every((value, offset) => bytes[index + offset] === value)) {
        zip64 = true;
        break;
      }
    }
    self.postMessage({
      buffer,
      rows,
      outputBytes: bytes.byteLength,
      elapsedMs,
      zip64
    }, [buffer]);
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : String(error)
    });
  }
});
