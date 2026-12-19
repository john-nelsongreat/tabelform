/* global self */
import {
  inspectWorkbookArchiveFromBlob,
  openWorkbookFromBlob,
  writeWorkbookToBlobSafely,
} from '@ironsheet/browser';

type Request = { id: number; name: string; bytes: ArrayBuffer };
const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.addEventListener('message', async (event: MessageEvent<Request>) => {
  const { id, name, bytes } = event.data;
  try {
    const input = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const archive = await inspectWorkbookArchiveFromBlob(input);
    if (!archive.accepted) {
      scope.postMessage({
        id, name, valid: false,
        error: archive.issues.map(issue => issue.message).join('; ') || 'archive preflight refused',
        archive,
      });
      return;
    }

    const workbook = await openWorkbookFromBlob(input);
    await workbook.patchCell('Data', 'B2', 'TABELFORM_B66_EDITED_CELL_20261215');
    const result = await writeWorkbookToBlobSafely(workbook);
    if (!result.wrote) {
      scope.postMessage({
        id, name, valid: false,
        error: 'safe write refused validation',
        archive,
        validation: result.validation,
        diff: result.diff,
      });
      return;
    }

    const output = await result.blob.arrayBuffer();
    scope.postMessage({
      id, name, valid: true,
      archive,
      validation: result.validation,
      diff: result.diff,
      output,
    }, [output]);
  } catch (error) {
    scope.postMessage({
      id, name, valid: false,
      error: String(error instanceof Error ? error.message : error),
    });
  }
});
