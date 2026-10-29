import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'

// Vitest runs with globals: false, so testing-library cannot auto-register its cleanup.
afterEach(() => {
  cleanup()
})
