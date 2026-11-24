import type { Column } from '../../core/types'
import { BTN_PRIMARY, BTN_SECONDARY, FIELD, FOCUS_RING, PROSE_SMALL } from '../styles'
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
      <h2 id="add-step-heading" className="text-lg font-semibold text-ink">
        Add a step
      </h2>

      <div className="flex flex-col gap-1">
        <label htmlFor="operation" className="text-sm font-medium text-ink">
          Operation
        </label>
        <select
          id="operation"
          value={choice}
          onChange={(event) => onChoiceChange(event.target.value as OperationChoice)}
          className={`sm:w-auto ${FIELD}`}
        >
          <option value="trim">Trim whitespace</option>
          <option value="removeEmptyRows">Remove empty rows</option>
          <option value="removeDuplicates">Remove duplicates</option>
          <option value="handleMissingValues">Handle missing values</option>
        </select>
        <p className={PROSE_SMALL}>{OPERATION_DESCRIPTIONS[choice]}</p>
      </div>

      {choice === 'trim' && (
        <>
          <fieldset className="flex flex-col gap-2">
            <legend className="text-sm font-medium text-ink">Trim scope</legend>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="trim-scope"
                value="all"
                checked={trimScope === 'all'}
                onChange={() => onTrimScopeChange('all')}
                className={FOCUS_RING}
              />
              All columns
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="trim-scope"
                value="columns"
                checked={trimScope === 'columns'}
                onChange={() => onTrimScopeChange('columns')}
                className={FOCUS_RING}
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
            <legend className="text-sm font-medium text-ink">Compare</legend>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="duplicates-keys"
                value="all"
                checked={duplicateKeys === 'all'}
                onChange={() => onDuplicateKeysChange('all')}
                className={FOCUS_RING}
              />
              All columns
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="duplicates-keys"
                value="columns"
                checked={duplicateKeys === 'columns'}
                onChange={() => onDuplicateKeysChange('columns')}
                className={FOCUS_RING}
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
            <legend className="text-sm font-medium text-ink">Keep</legend>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="duplicates-keep"
                value="first"
                checked={duplicateKeep === 'first'}
                onChange={() => onDuplicateKeepChange('first')}
                className={FOCUS_RING}
              />
              First row
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="radio"
                name="duplicates-keep"
                value="last"
                checked={duplicateKeep === 'last'}
                onChange={() => onDuplicateKeepChange('last')}
                className={FOCUS_RING}
              />
              Last row
            </label>
          </fieldset>

          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={duplicateCaseSensitive}
                onChange={(event) => onDuplicateCaseSensitiveChange(event.target.checked)}
                className={FOCUS_RING}
              />
              Case sensitive
            </label>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={duplicateCompareAfterTrim}
                onChange={(event) => onDuplicateCompareAfterTrimChange(event.target.checked)}
                className={FOCUS_RING}
              />
              Ignore leading and trailing spaces when comparing
            </label>
          </div>

          <p className={PROSE_SMALL}>
            Only the key columns decide duplicates. Other columns are not compared, and no cell is
            changed.
          </p>
        </>
      )}

      {choice === 'handleMissingValues' && (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor="missing-action" className="text-sm font-medium text-ink">
              Action
            </label>
            <select
              id="missing-action"
              value={missingAction}
              onChange={(event) =>
                onMissingActionChange(event.target.value as MissingActionChoice)
              }
              className={`sm:w-auto ${FIELD}`}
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
              <legend className="text-sm font-medium text-ink">Remove a row when</legend>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="radio"
                  name="missing-match"
                  value="any"
                  checked={missingMatch === 'any'}
                  onChange={() => onMissingMatchChange('any')}
                  className={FOCUS_RING}
                />
                Any selected column is missing
              </label>
              <label className="flex items-center gap-2 text-sm text-ink">
                <input
                  type="radio"
                  name="missing-match"
                  value="all"
                  checked={missingMatch === 'all'}
                  onChange={() => onMissingMatchChange('all')}
                  className={FOCUS_RING}
                />
                All selected columns are missing
              </label>
            </fieldset>
          )}

          {missingAction === 'fill' && (
            <div className="flex flex-col gap-1">
              <label htmlFor="fill-value" className="text-sm font-medium text-ink">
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
                className={`sm:w-auto ${FIELD}`}
              />
              <p
                id="fill-value-message"
                className={`text-sm ${fillError === null ? 'text-ink-muted' : 'text-danger'}`}
              >
                {fillError ?? '1 to 1000 characters. The value is stored as plain text.'}
              </p>
            </div>
          )}

          <p className={PROSE_SMALL}>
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
          className={BTN_SECONDARY}
        >
          Preview effect
        </button>
        <button
          type="button"
          disabled={!canBuild || isPreviewOutOfDate}
          onClick={onAddStep}
          className={BTN_PRIMARY}
        >
          Add step
        </button>
        <button
          type="button"
          onClick={onCancel}
          className={BTN_SECONDARY}
        >
          Cancel
        </button>
      </div>
    </section>
  )
}
