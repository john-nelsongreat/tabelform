import { useState, type ReactNode } from 'react'

import type { ExcelEngine } from '../../compute/excel-engine'
import { ExcelWorkerEngine } from '../../compute/ExcelWorkerEngine'
import { ExcelEngineContext } from './excel-engine-context'

interface ExcelEngineProviderProps {
  /** Test seam: use this engine instead of the dedicated Worker engine. */
  engine?: ExcelEngine
  /** Test seam: replace the worker constructor. */
  createWorker?: () => Worker
  children: ReactNode
}

/**
 * Provides the Excel engine. Unlike the CSV engine, this provider has no fallback:
 * inspection and cell extraction are only ever performed by the dedicated Worker.
 */
export function ExcelEngineProvider({
  engine,
  createWorker,
  children,
}: ExcelEngineProviderProps) {
  const [workerEngine] = useState<ExcelEngine>(() =>
    engine ?? new ExcelWorkerEngine(createWorker === undefined ? {} : { createWorker }),
  )
  return (
    <ExcelEngineContext.Provider value={engine ?? workerEngine}>
      {children}
    </ExcelEngineContext.Provider>
  )
}
