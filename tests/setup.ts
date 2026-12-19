import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'

// Waits poll until the condition is true, so a longer limit never slows a passing test; it
// only keeps a loaded machine from failing one.
configure({ asyncUtilTimeout: 10_000 })

// Vitest runs with globals: false, so testing-library cannot auto-register its cleanup.
afterEach(() => {
  cleanup()
})
