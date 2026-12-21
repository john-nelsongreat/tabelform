import { useMemo, useState } from 'react'

import type { ExcelWorksheetDatasetProjection, ExcelWorkbook, ExcelWorksheet } from '../../core/excel/model'
import {
  previewExcelWorksheetOperation,
  type ExcelWorksheetOperation,
  type ExcelWorksheetOperationPreview,
} from '../../core/excel/operations'
import { BTN_SECONDARY, CARD, FIELD, PROSE, SECTION_TITLE } from '../styles'
import type { ExcelWorksheetOperationHistoryEntry } from './excel-session-context'

type OperationType = ExcelWorksheetOperation['type']
type FormulaPolicy = Extract<ExcelWorksheetOperation, { type: 'convertColumn' }>['formulaPolicy']

interface BuilderState {
  type: OperationType
  columnId: string
  columnIds: string[]
  sourceRows: string
  orderRows: string
  orderColumns: string
  name: string
  expression: string
  value: string
  delimiter: string
  formulaPolicy: FormulaPolicy
  missingPolicy: 'blank-only' | 'blank-and-empty-string' | 'blank-empty-string-and-whitespace'
  missingAction: 'fill' | 'drop-rows'
  missingMatch: 'any' | 'all'
  keep: 'first' | 'last'
  caseSensitive: boolean
  trimValues: boolean
  skipEmptyValues: boolean
  targetKind: 'text' | 'identifier' | 'numeric' | 'date' | 'boolean'
  onInvalid: 'keep-original' | 'fail'
  decimalSeparator: '.' | ','
  groupSeparator: ',' | '.' | ' ' | '_' | 'none'
  dateOrder: 'ymd' | 'mdy' | 'dmy'
  allowExcelSerial: boolean
  textAction: 'trim' | 'case' | 'replace'
  trimMode: 'both' | 'start' | 'end'
  collapseWhitespace: boolean
  caseMode: 'upper' | 'lower' | 'title'
  find: string
  replace: string
  replaceAll: boolean
  conditionKind: 'equals' | 'contains' | 'starts-with' | 'ends-with' | 'is-blank' | 'is-empty-string' | 'is-whitespace'
  conditionValue: string
  conditionalAction: 'set-value' | 'replace-text'
  splitNames: string
  remainder: 'last' | 'discard'
  keepSource: boolean
  filterConditions: Array<{ columnId: string; kind: 'equals' | 'not-equals' | 'contains' | 'starts-with' | 'ends-with' | 'greater-than' | 'greater-or-equal' | 'less-than' | 'less-or-equal' | 'is-blank' | 'is-not-blank' | 'is-empty-string' | 'is-whitespace'; value: string; dataType: 'text' | 'number' | 'date' | 'boolean' }>
  filterMatch: 'all' | 'any'
  filterKeepMatches: boolean
  sortDirection: 'ascending' | 'descending'
  sortDataType: 'text' | 'number' | 'date' | 'boolean'
  sortEmpty: 'first' | 'last'
}

interface Props {
  projection: ExcelWorksheetDatasetProjection
  workbook: ExcelWorkbook
  worksheet: ExcelWorksheet
  version: number
  history: readonly ExcelWorksheetOperationHistoryEntry[]
  historyLength: number
  historyCursor: number
  pendingPreview: ExcelWorksheetOperationPreview | null
  onPreview: (version: number, preview: ExcelWorksheetOperationPreview) => void
  onConfirm: (version: number) => void
  onCancelPreview: () => void
  onUndo: () => void
  onRedo: () => void
  onReset: () => void
}

function parseNumberList(value: string): number[] {
  const result: number[] = []
  for (const token of value.split(',').map((item) => item.trim()).filter(Boolean)) {
    const range = /^(\d+)\s*-\s*(\d+)$/.exec(token)
    if (range !== null) {
      const start = Number(range[1])
      const end = Number(range[2])
      if (!Number.isInteger(start) || !Number.isInteger(end) || end < start || end - start > 100_000) {
        return [Number.NaN]
      }
      for (let value = start; value <= end; value += 1) result.push(value)
    } else {
      const number = Number(token)
      result.push(Number.isInteger(number) ? number : Number.NaN)
    }
    if (result.length > 100_000) return [Number.NaN]
  }
  return result
}

function initialBuilder(projection: ExcelWorksheetDatasetProjection): BuilderState {
  const ids = projection.view.kinds.map((kind) => kind.columnId)
  return {
    type: 'transformText',
    columnId: ids[0] ?? '',
    columnIds: ids.slice(0, Math.min(2, ids.length)),
    sourceRows: '',
    orderRows: '',
    orderColumns: ids.map((_, index) => index + 1).join(', '),
    name: '',
    expression: '',
    value: '',
    delimiter: ',',
    formulaPolicy: 'exclude-formula-cells',
    missingPolicy: 'blank-and-empty-string',
    missingAction: 'drop-rows',
    missingMatch: 'any',
    keep: 'first',
    caseSensitive: true,
    trimValues: true,
    skipEmptyValues: true,
    targetKind: 'numeric',
    onInvalid: 'keep-original',
    decimalSeparator: '.',
    groupSeparator: 'none',
    dateOrder: 'ymd',
    allowExcelSerial: false,
    textAction: 'trim',
    trimMode: 'both',
    collapseWhitespace: true,
    caseMode: 'upper',
    find: '',
    replace: '',
    replaceAll: true,
    conditionKind: 'equals',
    conditionValue: '',
    conditionalAction: 'set-value',
    splitNames: 'Part 1, Part 2',
    remainder: 'last',
    keepSource: true,
    filterConditions: [{ columnId: ids[0] ?? '', kind: 'equals', value: '', dataType: 'text' }],
    filterMatch: 'all',
    filterKeepMatches: true,
    sortDirection: 'ascending',
    sortDataType: 'text',
    sortEmpty: 'last',
  }
}

export function ExcelWorksheetOperationsPanel({
  projection,
  workbook,
  worksheet,
  version,
  history,
  historyLength,
  historyCursor,
  pendingPreview,
  onPreview,
  onConfirm,
  onCancelPreview,
  onUndo,
  onRedo,
  onReset,
}: Props) {
  const [form, setForm] = useState(() => initialBuilder(projection))
  const [error, setError] = useState<string | null>(null)
  const [previewMessage, setPreviewMessage] = useState<string | null>(null)



  const columnOptions = useMemo(
    () => projection.view.kinds.map((kind, index) => ({
      id: kind.columnId,
      label: String(index + 1) + '. ' + (projection.view.columns[index] ?? kind.columnId),
    })),
    [projection],
  )

  function update<K extends keyof BuilderState>(key: K, value: BuilderState[K]): void {
    onCancelPreview()
    setError(null)
    setPreviewMessage(null)
    setForm((current) => ({ ...current, [key]: value }))
  }

  function toggleColumn(id: string, checked: boolean): void {
    update('columnIds', checked
      ? [...form.columnIds, id]
      : form.columnIds.filter((candidate) => candidate !== id))
  }

  function buildOperation(): ExcelWorksheetOperation {
    const sourceRows = parseNumberList(form.sourceRows)
    const orderedRows = parseNumberList(form.orderRows)
    const orderedColumnIds = parseNumberList(form.orderColumns)
      .map((index) => projection.view.kinds[index - 1]?.columnId ?? '')
    const groupSeparator = form.groupSeparator === 'none' ? null : form.groupSeparator
    switch (form.type) {
      case 'addCalculatedColumn':
        return { type: 'addCalculatedColumn', outputColumnName: form.name, expression: form.expression, formulaPolicy: form.formulaPolicy }
      case 'selectRows':
      case 'removeRows':
        return { type: form.type, sourceRows }
      case 'reorderRows':
        return { type: 'reorderRows', sourceRows: orderedRows }
      case 'filterRows':
        return {
          type: 'filterRows',
          conditions: form.filterConditions.map((item) => ({
            columnId: item.columnId,
            condition: ['is-blank', 'is-not-blank', 'is-empty-string', 'is-whitespace'].includes(item.kind)
              ? { kind: item.kind }
              : { kind: item.kind as 'equals' | 'not-equals' | 'contains' | 'starts-with' | 'ends-with' | 'greater-than' | 'greater-or-equal' | 'less-than' | 'less-or-equal', value: item.value, dataType: item.dataType, caseSensitive: form.caseSensitive, trimValues: form.trimValues },
          })),
          match: form.filterMatch,
          formulaPolicy: form.formulaPolicy,
          keepMatches: form.filterKeepMatches,
        }
      case 'sortRows':
        return {
          type: 'sortRows',
          formulaPolicy: form.formulaPolicy,
          keys: form.columnIds.map((columnId) => ({
            columnId,
            direction: form.sortDirection,
            dataType: form.sortDataType,
            caseSensitive: form.caseSensitive,
            empty: form.sortEmpty,
          })),
        }
      case 'selectColumns':
      case 'removeColumns':
        return { type: form.type, columnIds: form.columnIds }
      case 'reorderColumns':
        return { type: 'reorderColumns', columnIds: orderedColumnIds }
      case 'renameColumn':
        return { type: 'renameColumn', columnId: form.columnId, name: form.name }
      case 'handleMissingValues':
        return {
          type: 'handleMissingValues',
          columnIds: form.columnIds,
          missingPolicy: form.missingPolicy,
          formulaPolicy: form.formulaPolicy,
          action: form.missingAction === 'fill'
            ? { kind: 'fill', value: form.value }
            : { kind: 'drop-rows', match: form.missingMatch },
        }
      case 'removeDuplicates':
        return {
          type: 'removeDuplicates',
          columnIds: form.columnIds,
          keep: form.keep,
          caseSensitive: form.caseSensitive,
          trimValues: form.trimValues,
          formulaPolicy: form.formulaPolicy,
        }
      case 'convertColumn':
        return {
          type: 'convertColumn',
          columnId: form.columnId,
          targetKind: form.targetKind,
          formulaPolicy: form.formulaPolicy,
          onInvalid: form.onInvalid,
          decimalSeparator: form.decimalSeparator,
          groupSeparator,
          dateOrder: form.dateOrder,
          allowExcelSerial: form.allowExcelSerial,
        }
      case 'transformText':
        return {
          type: 'transformText',
          columnIds: form.columnIds,
          formulaPolicy: form.formulaPolicy,
          action: form.textAction === 'trim'
            ? { kind: 'trim', mode: form.trimMode, collapseWhitespace: form.collapseWhitespace }
            : form.textAction === 'case'
              ? { kind: 'case', mode: form.caseMode }
              : {
                  kind: 'replace',
                  find: form.find,
                  replace: form.replace,
                  caseSensitive: form.caseSensitive,
                  replaceAll: form.replaceAll,
                },
        }
      case 'conditionalTransform':
        return {
          type: 'conditionalTransform',
          columnId: form.columnId,
          formulaPolicy: form.formulaPolicy,
          condition: ['is-blank', 'is-empty-string', 'is-whitespace'].includes(form.conditionKind)
            ? { kind: form.conditionKind as 'is-blank' | 'is-empty-string' | 'is-whitespace' }
            : {
                kind: form.conditionKind as 'equals' | 'contains' | 'starts-with' | 'ends-with',
                value: form.conditionValue,
                caseSensitive: form.caseSensitive,
              },
          action: form.conditionalAction === 'set-value'
            ? { kind: 'set-value', value: form.value }
            : {
                kind: 'replace-text',
                find: form.find,
                replace: form.replace,
                caseSensitive: form.caseSensitive,
                replaceAll: form.replaceAll,
              },
        }
      case 'splitColumn':
        return {
          type: 'splitColumn',
          columnId: form.columnId,
          delimiter: form.delimiter,
          outputColumnNames: form.splitNames.split(',').map((name) => name.trim()),
          remainder: form.remainder,
          keepSourceColumn: form.keepSource,
          formulaPolicy: form.formulaPolicy,
        }
      case 'combineColumns':
        return {
          type: 'combineColumns',
          columnIds: form.columnIds,
          outputColumnName: form.name,
          delimiter: form.delimiter,
          trimValues: form.trimValues,
          skipEmptyValues: form.skipEmptyValues,
          keepSourceColumns: form.keepSource,
          formulaPolicy: form.formulaPolicy,
        }
    }
  }

  function previewOperation(): void {
    const operation = buildOperation()
    const result = previewExcelWorksheetOperation(projection, operation, workbook, worksheet)
    if (!result.ok) {
      setError(result.errors.map((item) => item.message).join(' '))
      setPreviewMessage(null)
      return
    }
    setError(null)
    setPreviewMessage('Preview ready. Review the candidate and impact report before applying it.')
    onPreview(version, result.preview)
  }

  const selectedColumns = new Set(form.columnIds)
  const hasValueCondition = !['is-blank', 'is-empty-string', 'is-whitespace'].includes(form.conditionKind)

  return (
    <section aria-labelledby="excel-operations-heading" className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="excel-operations-heading" className={SECTION_TITLE}>Worksheet operations</h2>
          <p className={PROSE}>Build a transformation, preview the candidate, then explicitly apply it. The original workbook remains unchanged.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={BTN_SECONDARY} onClick={onUndo} disabled={historyCursor === 0}>Undo</button>
          <button type="button" className={BTN_SECONDARY} onClick={onRedo} disabled={historyCursor >= historyLength}>Redo</button>
          <button type="button" className={BTN_SECONDARY} onClick={onReset} disabled={historyLength === 0}>Reset</button>
        </div>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          Operation
          <select className={FIELD} value={form.type} onChange={(event) => update('type', event.target.value as OperationType)}>
            <optgroup label="Rows and columns">
              <option value="selectRows">Keep selected rows</option>
              <option value="removeRows">Remove selected rows</option>
              <option value="reorderRows">Reorder rows</option>
              <option value="filterRows">Filter rows by a condition</option>
              <option value="sortRows">Sort rows by one or more columns</option>
              <option value="addCalculatedColumn">Add calculated column</option>
              <option value="selectColumns">Keep selected columns</option>
              <option value="removeColumns">Remove selected columns</option>
              <option value="renameColumn">Rename a column</option>
              <option value="reorderColumns">Reorder columns</option>
            </optgroup>
            <optgroup label="Data cleaning">
              <option value="handleMissingValues">Handle missing values</option>
              <option value="removeDuplicates">Remove duplicates</option>
              <option value="convertColumn">Convert a column type</option>
              <option value="transformText">Transform text</option>
              <option value="conditionalTransform">Conditional transformation</option>
              <option value="splitColumn">Split a column</option>
              <option value="combineColumns">Combine columns</option>
            </optgroup>
          </select>
        </label>

        {['selectRows', 'removeRows', 'reorderRows'].includes(form.type) && (
          <label className="flex flex-col gap-1 text-sm">
            Worksheet row numbers (comma-separated)
            <input className={FIELD} value={form.type === 'reorderRows' ? form.orderRows : form.sourceRows}
              onChange={(event) => update(form.type === 'reorderRows' ? 'orderRows' : 'sourceRows', event.target.value)} />
            <span className={PROSE}>Use worksheet row numbers or ranges, e.g. 2-20, 25. Reordering requires every current source row exactly once.</span>
          </label>
        )}

        {form.type === 'reorderColumns' && (
          <label className="flex flex-col gap-1 text-sm">
            Column positions in the new order
            <input className={FIELD} value={form.orderColumns} onChange={(event) => update('orderColumns', event.target.value)} />
            <span className={PROSE}>Enter every current 1-based column position exactly once, e.g. 2, 1, 3.</span>
          </label>
        )}

        {['selectColumns', 'removeColumns', 'handleMissingValues', 'removeDuplicates', 'transformText', 'combineColumns', 'sortRows'].includes(form.type) && (
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="font-medium">Columns</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {columnOptions.map((column) => (
                <label key={column.id} className="flex items-center gap-2">
                  <input type="checkbox" checked={selectedColumns.has(column.id)} onChange={(event) => toggleColumn(column.id, event.target.checked)} />
                  <span>{column.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {['renameColumn', 'convertColumn', 'conditionalTransform', 'splitColumn'].includes(form.type) && (
          <label className="flex flex-col gap-1 text-sm">
            Column
            <select className={FIELD} value={form.columnId} onChange={(event) => update('columnId', event.target.value)}>
              {columnOptions.map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}
            </select>
          </label>
        )}


        {form.type === 'filterRows' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Match conditions
              <select className={FIELD} value={form.filterMatch} onChange={(event) => update('filterMatch', event.target.value as BuilderState['filterMatch'])}>
                <option value="all">All conditions (AND)</option><option value="any">Any condition (OR)</option>
              </select>
            </label>
            {form.filterConditions.map((item, index) => (
              <fieldset key={index} className="flex flex-col gap-2 rounded-md border border-line p-2 text-sm">
                <legend className="font-medium">Condition {index + 1}</legend>
                <label className="flex flex-col gap-1">Column
                  <select className={FIELD} value={item.columnId} onChange={(event) => update('filterConditions', form.filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, columnId: event.target.value } : condition))}>
                    {columnOptions.map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1">Condition
                  <select className={FIELD} value={item.kind} onChange={(event) => update('filterConditions', form.filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, kind: event.target.value as BuilderState['filterConditions'][number]['kind'] } : condition))}>
                    <option value="equals">Equals</option><option value="not-equals">Does not equal</option><option value="contains">Contains</option><option value="starts-with">Starts with</option><option value="ends-with">Ends with</option>
                    <option value="greater-than">Greater than</option><option value="greater-or-equal">At least</option><option value="less-than">Less than</option><option value="less-or-equal">At most</option>
                    <option value="is-blank">Is blank</option><option value="is-not-blank">Is not blank</option><option value="is-empty-string">Is empty string</option><option value="is-whitespace">Is whitespace</option>
                  </select>
                </label>
                {!['is-blank', 'is-not-blank', 'is-empty-string', 'is-whitespace'].includes(item.kind) && (
                  <>
                    <label className="flex flex-col gap-1">Comparison type
                      <select className={FIELD} value={item.dataType} onChange={(event) => update('filterConditions', form.filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, dataType: event.target.value as BuilderState['filterConditions'][number]['dataType'] } : condition))}>
                        <option value="text">Text</option><option value="number">Number</option><option value="date">ISO date</option><option value="boolean">Boolean</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">Compare value
                      <input className={FIELD} value={item.value} onChange={(event) => update('filterConditions', form.filterConditions.map((condition, conditionIndex) => conditionIndex === index ? { ...condition, value: event.target.value } : condition))} maxLength={1000} />
                    </label>
                  </>
                )}
                {form.filterConditions.length > 1 && <button type="button" className={BTN_SECONDARY} onClick={() => update('filterConditions', form.filterConditions.filter((_, conditionIndex) => conditionIndex !== index))}>Remove condition</button>}
              </fieldset>
            ))}
            <button type="button" className={BTN_SECONDARY} disabled={form.filterConditions.length >= 16 || columnOptions.length === 0} onClick={() => update('filterConditions', [...form.filterConditions, { columnId: columnOptions[0]?.id ?? '', kind: 'equals', value: '', dataType: 'text' }])}>Add condition</button>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.filterKeepMatches} onChange={(event) => update('filterKeepMatches', event.target.checked)} /> Keep matching rows (uncheck to keep non-matching rows)</label>
          </>
        )}

        {form.type === 'sortRows' && (
          <>
            <p className={PROSE}>Select two or more columns for multi-key sorting. Their current selected order is the sort priority.</p>
            <label className="flex flex-col gap-1 text-sm">Value type
              <select className={FIELD} value={form.sortDataType} onChange={(event) => update('sortDataType', event.target.value as BuilderState['sortDataType'])}>
                <option value="text">Text</option><option value="number">Number</option><option value="date">ISO date</option><option value="boolean">Boolean</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">Direction (all selected keys)
              <select className={FIELD} value={form.sortDirection} onChange={(event) => update('sortDirection', event.target.value as BuilderState['sortDirection'])}>
                <option value="ascending">Ascending</option><option value="descending">Descending</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">Empty / invalid values
              <select className={FIELD} value={form.sortEmpty} onChange={(event) => update('sortEmpty', event.target.value as BuilderState['sortEmpty'])}>
                <option value="last">Last</option><option value="first">First</option>
              </select>
            </label>
          </>
        )}

        {form.type === 'addCalculatedColumn' && (
          <>
            <label className="flex flex-col gap-1 text-sm">New column name
              <input className={FIELD} value={form.name} onChange={(event) => update('name', event.target.value)} maxLength={255} />
            </label>
            <label className="flex flex-col gap-1 text-sm">Expression
              <textarea className={FIELD} rows={3} value={form.expression} onChange={(event) => update('expression', event.target.value)} maxLength={1000} placeholder="NUMBER(COL(&quot;Amount&quot;)) * 1.2" />
            </label>
            <p className={PROSE}>Use COL("Header", occurrence) for duplicate headers. Functions include NUMBER, BOOLEAN, DATE, TEXT, CONCAT, UPPER, LOWER, TRIM, LEN, ABS, ROUND, MIN, MAX, IF, COALESCE, ISBLANK, YEAR, MONTH, DAY and DAYS_BETWEEN.</p>
          </>
        )}

        {form.type === 'renameColumn' && (
          <label className="flex flex-col gap-1 text-sm">New column name
            <input className={FIELD} value={form.name} onChange={(event) => update('name', event.target.value)} />
          </label>
        )}

        {form.type === 'handleMissingValues' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Missing-value definition
              <select className={FIELD} value={form.missingPolicy} onChange={(event) => update('missingPolicy', event.target.value as BuilderState['missingPolicy'])}>
                <option value="blank-only">Blank cells only</option>
                <option value="blank-and-empty-string">Blank and explicit empty strings</option>
                <option value="blank-empty-string-and-whitespace">Blank, empty strings and whitespace</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">Action
              <select className={FIELD} value={form.missingAction} onChange={(event) => update('missingAction', event.target.value as BuilderState['missingAction'])}>
                <option value="drop-rows">Drop rows</option><option value="fill">Fill missing cells</option>
              </select>
            </label>
            {form.missingAction === 'drop-rows'
              ? <label className="flex flex-col gap-1 text-sm">Drop when
                  <select className={FIELD} value={form.missingMatch} onChange={(event) => update('missingMatch', event.target.value as BuilderState['missingMatch'])}>
                    <option value="any">Any selected column is missing</option><option value="all">All selected columns are missing</option>
                  </select>
                </label>
              : <label className="flex flex-col gap-1 text-sm">Fill value
                  <input className={FIELD} value={form.value} onChange={(event) => update('value', event.target.value)} />
                </label>}
          </>
        )}

        {form.type === 'removeDuplicates' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Keep
              <select className={FIELD} value={form.keep} onChange={(event) => update('keep', event.target.value as BuilderState['keep'])}>
                <option value="first">First occurrence</option><option value="last">Last occurrence</option>
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.caseSensitive} onChange={(event) => update('caseSensitive', event.target.checked)} /> Case-sensitive comparison</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.trimValues} onChange={(event) => update('trimValues', event.target.checked)} /> Trim values before comparison</label>
          </>
        )}

        {form.type === 'convertColumn' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Target type
              <select className={FIELD} value={form.targetKind} onChange={(event) => update('targetKind', event.target.value as BuilderState['targetKind'])}>
                <option value="text">Text</option><option value="identifier">Identifier</option><option value="numeric">Numeric</option><option value="date">Date / time</option><option value="boolean">Boolean</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">Invalid values
              <select className={FIELD} value={form.onInvalid} onChange={(event) => update('onInvalid', event.target.value as BuilderState['onInvalid'])}>
                <option value="keep-original">Keep and report</option><option value="fail">Fail without changes</option>
              </select>
            </label>
            {form.targetKind === 'numeric' && (
              <>
                <label className="flex flex-col gap-1 text-sm">Decimal separator
                  <select className={FIELD} value={form.decimalSeparator} onChange={(event) => update('decimalSeparator', event.target.value as BuilderState['decimalSeparator'])}><option value=".">Dot</option><option value=",">Comma</option></select>
                </label>
                <label className="flex flex-col gap-1 text-sm">Group separator
                  <select className={FIELD} value={form.groupSeparator} onChange={(event) => update('groupSeparator', event.target.value as BuilderState['groupSeparator'])}><option value="none">None</option><option value=",">Comma</option><option value=".">Dot</option><option value=" ">Space</option><option value="_">Underscore</option></select>
                </label>
              </>
            )}
            {form.targetKind === 'date' && (
              <>
                <label className="flex flex-col gap-1 text-sm">Date order
                  <select className={FIELD} value={form.dateOrder} onChange={(event) => update('dateOrder', event.target.value as BuilderState['dateOrder'])}><option value="ymd">Year / month / day</option><option value="mdy">Month / day / year</option><option value="dmy">Day / month / year</option></select>
                </label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.allowExcelSerial} onChange={(event) => update('allowExcelSerial', event.target.checked)} /> Allow Excel serial dates</label>
              </>
            )}
          </>
        )}

        {form.type === 'transformText' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Text action
              <select className={FIELD} value={form.textAction} onChange={(event) => update('textAction', event.target.value as BuilderState['textAction'])}><option value="trim">Trim / normalize whitespace</option><option value="case">Change case</option><option value="replace">Find and replace</option></select>
            </label>
            {form.textAction === 'trim' && (
              <>
                <label className="flex flex-col gap-1 text-sm">Trim mode
                  <select className={FIELD} value={form.trimMode} onChange={(event) => update('trimMode', event.target.value as BuilderState['trimMode'])}><option value="both">Both ends</option><option value="start">Start only</option><option value="end">End only</option></select>
                </label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.collapseWhitespace} onChange={(event) => update('collapseWhitespace', event.target.checked)} /> Collapse repeated whitespace</label>
              </>
            )}
            {form.textAction === 'case' && (
              <label className="flex flex-col gap-1 text-sm">Case
                <select className={FIELD} value={form.caseMode} onChange={(event) => update('caseMode', event.target.value as BuilderState['caseMode'])}><option value="upper">Uppercase</option><option value="lower">Lowercase</option><option value="title">Title case</option></select>
              </label>
            )}
            {form.textAction === 'replace' && (
              <>
                <label className="flex flex-col gap-1 text-sm">Find literal text<input className={FIELD} value={form.find} onChange={(event) => update('find', event.target.value)} /></label>
                <label className="flex flex-col gap-1 text-sm">Replace with<input className={FIELD} value={form.replace} onChange={(event) => update('replace', event.target.value)} /></label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.caseSensitive} onChange={(event) => update('caseSensitive', event.target.checked)} /> Case-sensitive</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.replaceAll} onChange={(event) => update('replaceAll', event.target.checked)} /> Replace all occurrences</label>
              </>
            )}
          </>
        )}

        {form.type === 'conditionalTransform' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Condition
              <select className={FIELD} value={form.conditionKind} onChange={(event) => update('conditionKind', event.target.value as BuilderState['conditionKind'])}>
                <option value="equals">Equals</option><option value="contains">Contains</option><option value="starts-with">Starts with</option><option value="ends-with">Ends with</option><option value="is-blank">Is blank</option><option value="is-empty-string">Is explicit empty string</option><option value="is-whitespace">Is whitespace</option>
              </select>
            </label>
            {hasValueCondition && <label className="flex flex-col gap-1 text-sm">Condition match text<input className={FIELD} value={form.conditionValue} onChange={(event) => update('conditionValue', event.target.value)} /></label>}
            <label className="flex flex-col gap-1 text-sm">Action
              <select className={FIELD} value={form.conditionalAction} onChange={(event) => update('conditionalAction', event.target.value as BuilderState['conditionalAction'])}><option value="set-value">Set value</option><option value="replace-text">Replace text</option></select>
            </label>
            {form.conditionalAction === 'set-value'
              ? <label className="flex flex-col gap-1 text-sm">New value<input className={FIELD} value={form.value} onChange={(event) => update('value', event.target.value)} /></label>
              : <><label className="flex flex-col gap-1 text-sm">Find literal text<input className={FIELD} value={form.find} onChange={(event) => update('find', event.target.value)} /></label>
                  <label className="flex flex-col gap-1 text-sm">Replace with<input className={FIELD} value={form.replace} onChange={(event) => update('replace', event.target.value)} /></label>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.replaceAll} onChange={(event) => update('replaceAll', event.target.checked)} /> Replace all occurrences</label></>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.caseSensitive} onChange={(event) => update('caseSensitive', event.target.checked)} /> Case-sensitive</label>
          </>
        )}

        {form.type === 'splitColumn' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Delimiter<input className={FIELD} value={form.delimiter} onChange={(event) => update('delimiter', event.target.value)} /></label>
            <label className="flex flex-col gap-1 text-sm">Output column names (comma-separated)<input className={FIELD} value={form.splitNames} onChange={(event) => update('splitNames', event.target.value)} /></label>
            <label className="flex flex-col gap-1 text-sm">Remainder
              <select className={FIELD} value={form.remainder} onChange={(event) => update('remainder', event.target.value as BuilderState['remainder'])}><option value="last">Put remaining text in final column</option><option value="discard">Discard remaining text</option></select>
            </label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.keepSource} onChange={(event) => update('keepSource', event.target.checked)} /> Keep source column</label>
          </>
        )}

        {form.type === 'combineColumns' && (
          <>
            <label className="flex flex-col gap-1 text-sm">Output column name<input className={FIELD} value={form.name} onChange={(event) => update('name', event.target.value)} /></label>
            <label className="flex flex-col gap-1 text-sm">Delimiter<input className={FIELD} value={form.delimiter} onChange={(event) => update('delimiter', event.target.value)} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.trimValues} onChange={(event) => update('trimValues', event.target.checked)} /> Trim source values</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.skipEmptyValues} onChange={(event) => update('skipEmptyValues', event.target.checked)} /> Skip empty values</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.keepSource} onChange={(event) => update('keepSource', event.target.checked)} /> Keep source columns</label>
          </>
        )}
      </div>

      {['handleMissingValues', 'removeDuplicates', 'convertColumn', 'transformText', 'conditionalTransform', 'splitColumn', 'combineColumns', 'filterRows', 'sortRows', 'addCalculatedColumn'].includes(form.type) && (
        <label className="mt-3 flex max-w-md flex-col gap-1 text-sm">Formula handling
          <select className={FIELD} value={form.formulaPolicy} onChange={(event) => update('formulaPolicy', event.target.value as FormulaPolicy)}>
            <option value="exclude-formula-cells">Exclude formula cells (safe default)</option>
            <option value="include-cached-values">Include cached formula values explicitly</option>
          </select>
        </label>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_SECONDARY} onClick={previewOperation}>Preview operation</button>
        <span className={PROSE}>History: {historyCursor} applied / {historyLength} recorded</span>
      </div>

      <div className="mt-4 border-t border-line pt-3">
        <h3 className="font-semibold">Operation history</h3>
        <p className={PROSE}>History is held in this open session. Reopening the workbook starts a new operation history; it does not change or rewrite the source XLSX.</p>
        {history.length === 0 ? (
          <p className="mt-2 text-sm text-muted">No operations applied yet.</p>
        ) : (
          <ol className="mt-2 flex flex-col gap-2" aria-label="Applied worksheet operation history">
            {history.map((entry, index) => (
              <li key={index} className="rounded-md border border-line p-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>{entry.operation.type}</strong>
                  <span className={index < historyCursor ? 'text-success' : 'text-muted'}>
                    {index < historyCursor ? 'Applied' : 'Undone'}
                  </span>
                </div>
                <p className={PROSE}>
                  Dataset version {entry.resultingVersion} · source revision {entry.sourceRevision} · worksheet {entry.worksheetId}.
                </p>
                <p className={PROSE}>
                  {entry.report.rowsBefore.toLocaleString('en-US')} → {entry.report.rowsAfter.toLocaleString('en-US')} rows;{' '}
                  {entry.report.columnsBefore.toLocaleString('en-US')} → {entry.report.columnsAfter.toLocaleString('en-US')} columns;{' '}
                  {entry.report.cellsAffected.toLocaleString('en-US')} affected cells.
                </p>
                <details className="mt-1">
                  <summary className="cursor-pointer">Operation parameters</summary>
                  <pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-xs">{JSON.stringify(entry.operation, null, 2)}</pre>
                </details>
              </li>
            ))}
          </ol>
        )}
      </div>

      {error !== null && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      {previewMessage !== null && <p role="status" className="mt-3 text-sm text-success">{previewMessage}</p>}
      {pendingPreview !== null && (
        <div className="mt-3 rounded-md border border-line p-3">
          <h3 className="font-semibold">Candidate preview</h3>
          <p className={PROSE}>
            {pendingPreview.report.rowsBefore.toLocaleString('en-US')} → {pendingPreview.report.rowsAfter.toLocaleString('en-US')} rows;{' '}
            {pendingPreview.report.columnsBefore.toLocaleString('en-US')} → {pendingPreview.report.columnsAfter.toLocaleString('en-US')} columns;{' '}
            {pendingPreview.report.cellsAffected.toLocaleString('en-US')} affected cells.
          </p>
          {pendingPreview.report.calculationErrorCount !== undefined && pendingPreview.report.calculationErrorCount > 0 && (
            <section role="status" className="mt-2 text-sm text-warning">
              <p>{pendingPreview.report.calculationErrorCount.toLocaleString('en-US')} calculated cell error(s); affected cells are left blank.</p>
              <ul className="mt-1 list-disc pl-5">
                {pendingPreview.report.calculationErrors?.map((error, index) => <li key={index}>Worksheet row {error.rowSource} · {error.columnName}: {error.message}</li>)}
              </ul>
            </section>
          )}
          {pendingPreview.requiresConfirmation && <p className="mt-1 text-sm text-warning">This operation requires explicit confirmation before the derived dataset changes.</p>}
          {pendingPreview.report.warnings.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-sm text-warning">
              {pendingPreview.report.warnings.map((warning, index) => <li key={index}>{warning}</li>)}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={BTN_SECONDARY} onClick={() => onConfirm(version)} disabled={historyLength >= 50}>Apply operation</button>
            <button type="button" className={BTN_SECONDARY} onClick={onCancelPreview}>Cancel preview</button>
          </div>
        </div>
      )}
      {historyLength >= 50 && <p role="status" className="mt-2 text-sm text-warning">The 50-entry undo history limit has been reached. Reset the operation history to start a new sequence.</p>}
    </section>
  )
}
