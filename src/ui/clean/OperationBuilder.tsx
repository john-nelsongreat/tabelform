import type { Column } from '../../core/types'
import { ColumnChecklist } from './ColumnChecklist'
import {
  OPERATION_DESCRIPTIONS,
  type DuplicateKeysChoice,
  type KeepChoice,
  type MissingActionChoice,
  type MissingMatchChoice,
  type OperationChoice,
  type TrimScopeChoice,
} from './descriptions'

interface OperationBuilderProps {
  columns: readonly Column[]
  displayNames: readonly string[]
  choice: OperationChoice
  onChoiceChange: (choice: OperationChoice) => void
  trimScope: TrimScopeChoice
  onTrimScopeChange: (scope: TrimScopeChoice) => void
  trimColumnIds: readonly string[]
  onToggleTrimColumn: (id: string, checked: boolean) => void
  duplicateKeys: DuplicateKeysChoice
  onDuplicateKeysChange: (choice: DuplicateKeysChoice) => void
  duplicateKeyIds: readonly string[]
  onToggleDuplicateKey: (id: string, checked: boolean) => void
  duplicateKeep: KeepChoice
  onDuplicateKeepChange: (keep: KeepChoice) => void
  duplicateCaseSensitive: boolean
  onDuplicateCaseSensitiveChange: (checked: boolean) => void
  duplicateCompareAfterTrim: boolean
  onDuplicateCompareAfterTrimChange: (checked: boolean) => void
  missingAction: MissingActionChoice
  onMissingActionChange: (action: MissingActionChoice) => void
  missingColumnIds: readonly string[]
  onToggleMissingColumn: (id: string, checked: boolean) => void
  missingMatch: MissingMatchChoice
  onMissingMatchChange: (match: MissingMatchChoice) => void
  fillValue: string
  onFillValueChange: (value: string) => void
  fillError: string | null
  canBuild: boolean
  isPreviewOutOfDate: boolean
  onPreview: () => void
  onAddStep: () => void
  onCancel: () => void
}

export function OperationBuilder({
  columns,
  displayNames,
  choice,
  onChoiceChange,
  trimScope,
  onTrimScopeChange,
  trimColumnIds,
  onToggleTrimColumn,
  duplicateKeys,
  onDuplicateKeysChange,
  duplicateKeyIds,
  onToggleDuplicateKey,
  duplicateKeep,
  onDuplicateKeepChange,
  duplicateCaseSensitive,
  onDuplicateCaseSensitiveChange,
  duplicateCompareAfterTrim,
  onDuplicateCompareAfterTrimChange,
  missingAction,
  onMissingActionChange,
  missingColumnIds,
  onToggleMissingColumn,
  missingMatch,
  onMissingMatchChange,
  fillValue,
  onFillValueChange,
  fillError,
  canBuild,
  isPreviewOutOfDate,
  onPreview,
  onAddStep,
  onCancel,
}: OperationBuilderProps) {
  return (
    <section aria-labelledby="add-step-heading" className="flex flex-col gap-3">
      <h2 id="add-step-heading" className="text-lg font-semibold text-slate-900">
        Add a step
      </h2>

      <div className="flex flex-col gap-1">
        <label htmlFor="operation" className="text-sm font-medium text-slate-700">
          Operation
        </label>
        <select
          id="operation"
          value={choice}
          onChange={(event) => onChoiceChange(event.target.value as OperationChoice)}
          className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 sm:w-auto"
        >
          <option value="trim">Trim whitespace</option>
          <option value="removeEmptyRows">Remove empty rows</option>
          <option value="removeDuplicates">Remove duplicates</option>
          <option value="handleMissingValues">Handle missing values</option>
        </select>
        <p className="text-sm text-slate-600">{OPERATION_DESCRIPTIONS[choice]}</p>
      </div>

      {choice === 'trim' && (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-slate-700">Trim scope</legend>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="trim-scope"
                value="all"
                checked={trimScope === 'all'}
                onChange={() => onTrimScopeChange('all')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              All columns
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="trim-scope"
                value="columns"
                checked={trimScope === 'columns'}
                onChange={() => onTrimScopeChange('columns')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              Selected columns
            </label>
          </fieldset>

          {trimScope === 'columns' && (
            <ColumnChecklist
              idPrefix="scope-column"
              legend="Columns to trim"
              columns={columns}
              displayNames={displayNames}
              selectedIds={trimColumnIds}
              emptyMessage="Choose at least one column to trim."
              onToggle={onToggleTrimColumn}
            />
          )}
        </>
      )}

      {choice === 'removeDuplicates' && (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-slate-700">Compare</legend>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="duplicates-keys"
                value="all"
                checked={duplicateKeys === 'all'}
                onChange={() => onDuplicateKeysChange('all')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              All columns
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="duplicates-keys"
                value="columns"
                checked={duplicateKeys === 'columns'}
                onChange={() => onDuplicateKeysChange('columns')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              Selected columns
            </label>
          </fieldset>

          {duplicateKeys === 'columns' && (
            <ColumnChecklist
              idPrefix="duplicate-key-column"
              legend="Columns to compare"
              columns={columns}
              displayNames={displayNames}
              selectedIds={duplicateKeyIds}
              emptyMessage="Choose at least one column to compare."
              onToggle={onToggleDuplicateKey}
            />
          )}

          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-slate-700">Keep</legend>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="duplicates-keep"
                value="first"
                checked={duplicateKeep === 'first'}
                onChange={() => onDuplicateKeepChange('first')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              First row
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="radio"
                name="duplicates-keep"
                value="last"
                checked={duplicateKeep === 'last'}
                onChange={() => onDuplicateKeepChange('last')}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              Last row
            </label>
          </fieldset>

          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={duplicateCaseSensitive}
                onChange={(event) => onDuplicateCaseSensitiveChange(event.target.checked)}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              Case sensitive
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={duplicateCompareAfterTrim}
                onChange={(event) => onDuplicateCompareAfterTrimChange(event.target.checked)}
                className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
              />
              Ignore leading and trailing spaces when comparing
            </label>
          </div>

          <p className="text-sm text-slate-600">
            Only the key columns decide duplicates. Other columns are not compared, and no cell is
            changed.
          </p>
        </>
      )}

      {choice === 'handleMissingValues' && (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor="missing-action" className="text-sm font-medium text-slate-700">
              Action
            </label>
            <select
              id="missing-action"
              value={missingAction}
              onChange={(event) =>
                onMissingActionChange(event.target.value as MissingActionChoice)
              }
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 sm:w-auto"
            >
              <option value="dropRows">Remove rows with missing values</option>
              <option value="fill">Fill missing values</option>
            </select>
          </div>

          <ColumnChecklist
            idPrefix="missing-column"
            legend="Columns"
            columns={columns}
            displayNames={displayNames}
            selectedIds={missingColumnIds}
            emptyMessage="Choose at least one column."
            onToggle={onToggleMissingColumn}
          />

          {missingAction === 'dropRows' && (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-slate-700">Remove a row when</legend>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="missing-match"
                  value="any"
                  checked={missingMatch === 'any'}
                  onChange={() => onMissingMatchChange('any')}
                  className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                />
                Any selected column is missing
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="missing-match"
                  value="all"
                  checked={missingMatch === 'all'}
                  onChange={() => onMissingMatchChange('all')}
                  className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
                />
                All selected columns are missing
              </label>
            </fieldset>
          )}

          {missingAction === 'fill' && (
            <div className="flex flex-col gap-1">
              <label htmlFor="fill-value" className="text-sm font-medium text-slate-700">
                Fill value
              </label>
              <input
                id="fill-value"
                type="text"
                value={fillValue}
                maxLength={1000}
                aria-invalid={fillError !== null}
                aria-describedby="fill-value-message"
                onChange={(event) => onFillValueChange(event.target.value)}
                className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 sm:w-auto"
              />
              <p
                id="fill-value-message"
                className={`text-sm ${fillError === null ? 'text-slate-600' : 'text-red-800'}`}
              >
                {fillError ?? '1 to 1000 characters. The value is stored as plain text.'}
              </p>
            </div>
          )}

          <p className="text-sm text-slate-600">
            A cell is missing only when it is exactly empty. Cells containing only spaces are not
            missing; trim first to make them empty.
          </p>
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!canBuild}
          onClick={onPreview}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Preview effect
        </button>
        <button
          type="button"
          disabled={!canBuild || isPreviewOutOfDate}
          onClick={onAddStep}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Add step
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          Cancel
        </button>
      </div>
    </section>
  )
}
