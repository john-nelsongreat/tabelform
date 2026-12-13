import { createContext, useContext } from 'react'

import type { ExcelEngine } from '../../compute/excel-engine'

export const ExcelEngineContext = createContext<ExcelEngine | null>(null)

export function useExcelEngine(): ExcelEngine {
  const engine = useContext(ExcelEngineContext)
  if (engine === null) {
    throw new Error('useExcelEngine must be used inside an ExcelEngineProvider')
  }
  return engine
}
