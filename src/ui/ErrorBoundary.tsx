import { Component, type ReactNode } from 'react'

import { ErrorScreen } from './ErrorScreen'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

/**
 * Catches render errors from the routed content only. The skip link, header and
 * footer live outside it, so the app shell stays usable when a page crashes.
 * RouteMeta keeps the title on "Error - CleanSheet" while the fallback is mounted.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  override render(): ReactNode {
    if (this.state.error !== null) return <ErrorScreen error={this.state.error} />
    return this.props.children
  }
}
