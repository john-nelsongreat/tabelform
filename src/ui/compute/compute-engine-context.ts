import { createContext, useContext } from 'react'

import { MainThreadEngine } from '../../compute/MainThreadEngine'
import type { ComputeEngine } from '../../compute/compute-engine'

export const mainThreadEngine = new MainThreadEngine()

/**
 * Sessions default to the main-thread engine so a component tree without a
 * provider (including most tests) keeps working. The app provides a worker
 * engine higher up.
 */
export const ComputeEngineContext = createContext<ComputeEngine>(mainThreadEngine)

export function useComputeEngine(): ComputeEngine {
  return useContext(ComputeEngineContext)
}
