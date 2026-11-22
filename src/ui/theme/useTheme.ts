import { createContext, useContext } from 'react'

export type Theme = 'light' | 'dark'

/** D4: the theme owns this key and only this key. */
export const THEME_STORAGE_KEY = 'cleansheet:theme:v1'

export type ThemeContextValue = {
  theme: Theme
  setTheme: (theme: Theme) => void
  toggleTheme: () => void
}

export const ThemeContext = createContext<ThemeContextValue | null>(null)

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (value === null) throw new Error('useTheme must be used inside ThemeProvider')
  return value
}

export function readStoredTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (stored === 'light' || stored === 'dark') return stored
  } catch {
    // Storage can be unavailable (private mode, disabled cookies). Light is the default.
  }
  return 'light'
}

export function storeTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // A failed write must not break the session; the theme still applies for this page.
  }
}
