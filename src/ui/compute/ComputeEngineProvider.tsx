import { useState, type ReactNode } from 'react'

import type { ComputeEngine } from '../../compute/compute-engine'
import { WorkerEngine, type WorkerEngineOptions } from '../../compute/WorkerEngine'
import { ComputeEngineContext } from './compute-engine-context'

export const FALLBACK_NOTICE =
  'Background processing is unavailable; CleanSheet is running on the main page, which may freeze on large files.'

interface ComputeEngineProviderProps {
  /** Test seam: use this engine instead of a worker engine. */
  engine?: ComputeEngine
  /** Test seam: replace the worker constructor. */
  createWorker?: () => Worker
  children: ReactNode
}

export function ComputeEngineProvider({
  engine,
  createWorker,
  children,
}: ComputeEngineProviderProps) {
  const [fallback, setFallback] = useState(
    () => engine === undefined && createWorker === undefined && typeof Worker === 'undefined',
  )
  const [workerEngine] = useState<ComputeEngine>(() => {
    const options: WorkerEngineOptions = { onFallback: () => setFallback(true) }
    if (createWorker !== undefined) options.createWorker = createWorker
    return new WorkerEngine(options)
  })

  return (
    <ComputeEngineContext.Provider value={engine ?? workerEngine}>
      {fallback && (
        <div
          aria-live="polite"
          className="border-b border-warning-border-mid bg-warning-soft px-6 py-3 text-center text-sm font-medium text-warning"
        >
          {FALLBACK_NOTICE}
        </div>
      )}
      {children}
    </ComputeEngineContext.Provider>
  )
}
