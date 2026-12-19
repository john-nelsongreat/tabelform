import { useCallback, useEffect, useReducer, useRef } from 'react'

import { nextRevision } from '../../compute/revisions'
import type { ApplyOperationsResult } from '../../core/operations/types'
import { checkCompatibility, type CompatibilityResult } from '../../core/recipes/compatibility'
import type { Recipe } from '../../core/schemas/recipe'
import type { ImportResult, ImportSettings } from '../../core/types'
import { useCleaningSession } from '../cleaning-session-context'
import { useComputeEngine } from '../compute/compute-engine-context'
import {
  useImportSession,
  type SessionSettings,
  type SuccessfulImportResult,
} from '../import-session-context'

export type ReplayStatus =
  | 'idle'
  | 'staging'
  | 'importFailed'
  | 'blocked'
  | 'projecting'
  | 'ready'
  | 'confirming'
  | 'error'

export interface ReplayFile {
  fileName: string
  bytes: Uint8Array
  sizeBytes: number
}

type FailedImportResult = Extract<ImportResult, { ok: false }>

export interface ReplayState {
  status: ReplayStatus
  file: ReplayFile | null
  settings: SessionSettings
  revision: number | null
  staged: SuccessfulImportResult | null
  compatibility: CompatibilityResult | null
  projection: ApplyOperationsResult | null
  failedImport: FailedImportResult | null
  errorMessage: string | null
}

export type ReplayAction =
  | { type: 'start-staging'; file: ReplayFile; settings: SessionSettings; revision: number }
  | { type: 'settings-changed'; settings: SessionSettings }
  | { type: 'restaging'; revision: number }
  | {
      type: 'restaged'
      revision: number
      result: SuccessfulImportResult
      compatibility: CompatibilityResult
    }
  | { type: 'staged-failed'; revision: number; result: FailedImportResult }
  | {
      type: 'staged-blocked'
      revision: number
      result: SuccessfulImportResult
      compatibility: CompatibilityResult
    }
  | {
      type: 'staged-compatible'
      revision: number
      result: SuccessfulImportResult
      compatibility: CompatibilityResult
    }
  | { type: 'projected'; revision: number; projection: ApplyOperationsResult }
  | { type: 'failed'; revision: number; message: string }
  | { type: 'confirming'; revision: number }

export const DEFAULT_REPLAY_SETTINGS: SessionSettings = {
  delimiter: 'auto',
  encoding: 'utf-8',
  headerRecordIndex: 1,
}

export function initialReplayState(
  settings: SessionSettings = DEFAULT_REPLAY_SETTINGS,
): ReplayState {
  return {
    status: 'idle',
    file: null,
    settings,
    revision: null,
    staged: null,
    compatibility: null,
    projection: null,
    failedImport: null,
    errorMessage: null,
  }
}

function isCurrent(state: ReplayState, revision: number): boolean {
  return state.revision === revision
}

export function replayReducer(state: ReplayState, action: ReplayAction): ReplayState {
  switch (action.type) {
    case 'start-staging':
      return {
        status: 'staging',
        file: action.file,
        settings: action.settings,
        revision: action.revision,
        staged: null,
        compatibility: null,
        projection: null,
        failedImport: null,
        errorMessage: null,
      }
    case 'settings-changed':
      return { ...state, settings: action.settings }
    case 'restaging':
      return {
        ...state,
        revision: action.revision,
        staged: null,
        projection: null,
        failedImport: null,
        errorMessage: null,
      }
    case 'restaged':
      if (!isCurrent(state, action.revision)) return state
      return { ...state, staged: action.result, compatibility: action.compatibility }
    case 'staged-failed':
      if (!isCurrent(state, action.revision)) return state
      return {
        ...state,
        status: 'importFailed',
        staged: null,
        compatibility: null,
        projection: null,
        failedImport: action.result,
        errorMessage: null,
      }
    case 'staged-blocked':
      if (!isCurrent(state, action.revision)) return state
      return {
        ...state,
        status: 'blocked',
        staged: action.result,
        compatibility: action.compatibility,
        projection: null,
        failedImport: null,
        errorMessage: null,
      }
    case 'staged-compatible':
      if (!isCurrent(state, action.revision)) return state
      return {
        ...state,
        status: 'projecting',
        staged: action.result,
        compatibility: action.compatibility,
        projection: null,
        failedImport: null,
        errorMessage: null,
      }
    case 'projected':
      if (!isCurrent(state, action.revision)) return state
      return { ...state, status: 'ready', projection: action.projection, errorMessage: null }
    case 'failed':
      if (!isCurrent(state, action.revision)) return state
      return { ...state, status: 'error', errorMessage: action.message }
    case 'confirming':
      if (!isCurrent(state, action.revision) || state.status !== 'ready') return state
      return { ...state, status: 'confirming' }
  }
}

function toImportSettings(settings: SessionSettings): Partial<ImportSettings> {
  const withDefaults = {
    encoding: settings.encoding,
    headerRecordIndex: settings.headerRecordIndex,
  }
  return settings.delimiter === 'auto'
    ? withDefaults
    : { ...withDefaults, delimiter: settings.delimiter }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isSuperseded(error: unknown): boolean {
  return messageOf(error).includes('A newer staged import replaced this one.')
}

function isLostStaged(error: unknown): boolean {
  const message = messageOf(error)
  return (
    message.includes('staged import') ||
    message.includes('background worker') ||
    message.includes('Web Workers are not available')
  )
}

function operationErrorMessage(result: Extract<ApplyOperationsResult, { ok: false }>): string {
  return result.errors[0]?.message ?? 'The recipe could not be applied to this file.'
}

export interface ReplaySessionOptions {
  onAdopted?: (file: ReplayFile, result: SuccessfulImportResult, settings: SessionSettings) => void | Promise<void>
  onCancelled?: () => void
}

export interface ReplaySessionValue {
  status: ReplayStatus
  file: ReplayFile | null
  settings: SessionSettings
  revision: number | null
  staged: SuccessfulImportResult | null
  compatibility: CompatibilityResult | null
  projection: ApplyOperationsResult | null
  failedImport: FailedImportResult | null
  errorMessage: string | null
  chooseFile: (fileName: string, bytes: Uint8Array) => void
  changeSettings: (changes: Partial<SessionSettings>) => void
  retry: () => void
  confirm: () => void
  cancel: () => void
}

export function useReplaySession(
  recipe: Recipe | null,
  options: ReplaySessionOptions = {},
): ReplaySessionValue {
  const engine = useComputeEngine()
  const importSession = useImportSession()
  const cleaningSession = useCleaningSession()

  const initialSettings: SessionSettings = recipe?.importSettings ?? DEFAULT_REPLAY_SETTINGS
  const [state, dispatch] = useReducer(replayReducer, initialSettings, initialReplayState)

  const recipeRef = useRef<Recipe | null>(recipe)
  const optionsRef = useRef(options)
  const settingsRef = useRef<SessionSettings>(initialSettings)
  const fileRef = useRef<ReplayFile | null>(null)
  const tokenRef = useRef(0)
  const recoveredRef = useRef(false)
  const slotTouchedRef = useRef(false)
  const chainRef = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    recipeRef.current = recipe
  }, [recipe])

  useEffect(() => {
    optionsRef.current = options
  }, [options])

  // Engine calls run one at a time, so a newer file choice can never interleave with an
  // older staged import.
  const enqueue = useCallback((task: () => Promise<void>) => {
    chainRef.current = chainRef.current.then(task, task)
  }, [])

  const discardStagedSlot = useCallback(
    (invalidate: boolean) => {
      if (!slotTouchedRef.current) return
      slotTouchedRef.current = false
      if (invalidate) tokenRef.current += 1
      enqueue(async () => {
        try {
          await engine.discardStaged()
        } catch {
          // The staged slot is unreachable; there is nothing else to clean up.
        }
      })
    },
    [engine, enqueue],
  )

  async function runStage(
    token: number,
    file: ReplayFile,
    settings: SessionSettings,
    revision: number,
    recovery: boolean,
  ): Promise<{ revision: number; result: SuccessfulImportResult } | null> {
    const currentRecipe = recipeRef.current
    if (currentRecipe === null) return null

    let result: ImportResult
    try {
      result = await engine.stageImport({
        revision,
        bytes: file.bytes,
        settings: toImportSettings(settings),
      })
    } catch (error) {
      if (token !== tokenRef.current) return null
      if (isSuperseded(error)) return null
      dispatch({ type: 'failed', revision, message: messageOf(error) })
      return null
    }

    if (token !== tokenRef.current) return null
    if (!result.ok) {
      dispatch({ type: 'staged-failed', revision, result })
      return null
    }

    const compatibility = checkCompatibility(currentRecipe, result.dataset, result.warnings)
    if (compatibility.status === 'blocked') {
      dispatch({ type: 'staged-blocked', revision, result, compatibility })
      return null
    }
    if (recovery) {
      dispatch({ type: 'restaged', revision, result, compatibility })
    } else {
      dispatch({ type: 'staged-compatible', revision, result, compatibility })
    }
    return { revision, result }
  }

  async function restage(
    token: number,
  ): Promise<{ revision: number; result: SuccessfulImportResult } | null> {
    const file = fileRef.current
    if (file === null) return null
    const revision = nextRevision()
    dispatch({ type: 'restaging', revision })
    return runStage(token, file, settingsRef.current, revision, true)
  }

  async function projectAt(token: number, revision: number): Promise<void> {
    const currentRecipe = recipeRef.current
    if (currentRecipe === null) return

    let usedRevision = revision
    let projection: ApplyOperationsResult
    try {
      projection = await engine.projectReplay({
        revision: usedRevision,
        operations: currentRecipe.operations,
      })
    } catch (error) {
      if (token !== tokenRef.current) return
      if (isSuperseded(error)) return
      if (recoveredRef.current || !isLostStaged(error)) {
        dispatch({ type: 'failed', revision: usedRevision, message: messageOf(error) })
        return
      }
      const restaged = await restage(token)
      if (restaged === null) return
      recoveredRef.current = true
      usedRevision = restaged.revision
      try {
        projection = await engine.projectReplay({
          revision: usedRevision,
          operations: currentRecipe.operations,
        })
      } catch (secondError) {
        if (token !== tokenRef.current) return
        if (isSuperseded(secondError)) return
        dispatch({ type: 'failed', revision: usedRevision, message: messageOf(secondError) })
        return
      }
    }

    if (token !== tokenRef.current) return
    if (!projection.ok) {
      dispatch({
        type: 'failed',
        revision: usedRevision,
        message: operationErrorMessage(projection),
      })
      return
    }
    dispatch({ type: 'projected', revision: usedRevision, projection })
  }

  function startAttempt(file: ReplayFile, settings: SessionSettings): void {
    if (recipeRef.current === null) return
    const token = tokenRef.current + 1
    tokenRef.current = token
    recoveredRef.current = false
    slotTouchedRef.current = true
    fileRef.current = file
    settingsRef.current = settings
    const revision = nextRevision()
    dispatch({ type: 'start-staging', file, settings, revision })
    enqueue(async () => {
      const staged = await runStage(token, file, settings, revision, false)
      if (staged === null) return
      await projectAt(token, staged.revision)
    })
  }

  function chooseFile(fileName: string, bytes: Uint8Array): void {
    startAttempt(
      { fileName, bytes, sizeBytes: bytes.byteLength },
      settingsRef.current,
    )
  }

  function changeSettings(changes: Partial<SessionSettings>): void {
    const settings = { ...settingsRef.current, ...changes }
    settingsRef.current = settings
    const file = fileRef.current
    if (file === null) {
      dispatch({ type: 'settings-changed', settings })
      return
    }
    startAttempt(file, settings)
  }

  function retry(): void {
    const file = fileRef.current
    if (file === null) return
    startAttempt(file, settingsRef.current)
  }

  function confirm(): void {
    const currentRecipe = recipeRef.current
    if (
      currentRecipe === null ||
      state.status !== 'ready' ||
      state.revision === null ||
      state.staged === null ||
      state.file === null
    ) {
      return
    }

    const token = tokenRef.current
    const file = state.file
    const revision = state.revision
    const stagedResult = state.staged
    dispatch({ type: 'confirming', revision })

    enqueue(async () => {
      let usedRevision = revision
      let usedResult = stagedResult
      try {
        await engine.commitStaged({ revision: usedRevision })
      } catch (error) {
        if (token !== tokenRef.current) return
        if (isSuperseded(error)) return
        if (recoveredRef.current || !isLostStaged(error)) {
          dispatch({ type: 'failed', revision: usedRevision, message: messageOf(error) })
          return
        }
        const restaged = await restage(token)
        if (restaged === null) return
        recoveredRef.current = true
        usedRevision = restaged.revision
        usedResult = restaged.result
        try {
          await engine.commitStaged({ revision: usedRevision })
        } catch (secondError) {
          if (token !== tokenRef.current) return
          if (isSuperseded(secondError)) return
          dispatch({ type: 'failed', revision: usedRevision, message: messageOf(secondError) })
          return
        }
      }

      if (token !== tokenRef.current) return
      slotTouchedRef.current = false
      importSession.adoptImport({
        fileName: file.fileName,
        bytes: file.bytes,
        sizeBytes: file.sizeBytes,
        settings: settingsRef.current,
        result: usedResult,
        revision: usedRevision,
      })
      cleaningSession.adoptSteps(currentRecipe.operations, usedRevision)
      try {
        await optionsRef.current.onAdopted?.(file, usedResult, settingsRef.current)
      } catch (error) {
        if (token === tokenRef.current) {
          dispatch({
            type: 'failed',
            revision: usedRevision,
            message: `The recipe was applied in this session, but the project copy could not be saved: ${messageOf(error)}`,
          })
        }
      }
    })
  }

  function cancel(): void {
    if (state.status === 'confirming') return
    discardStagedSlot(true)
    optionsRef.current.onCancelled?.()
  }

  useEffect(() => {
    return () => {
      discardStagedSlot(false)
    }
  }, [discardStagedSlot])

  return {
    status: state.status,
    file: state.file,
    settings: state.settings,
    revision: state.revision,
    staged: state.staged,
    compatibility: state.compatibility,
    projection: state.projection,
    failedImport: state.failedImport,
    errorMessage: state.errorMessage,
    chooseFile,
    changeSettings,
    retry,
    confirm,
    cancel,
  }
}
