import { Component, type ErrorInfo, type ReactNode } from 'react'

type ErrorBoundaryProps = {
  children: ReactNode
  fallbackTitle?: string
}

type ErrorBoundaryState = {
  error: Error | null
  componentStack: string
}

// Catches render crashes so a single bad component can't unmount the whole
// app onto a blank dark screen — the error surfaces in place with a retry.
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, componentStack: '' }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error, componentStack: '' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
    this.setState({ componentStack: info.componentStack ?? '' })
  }

  render() {
    if (this.state.error) {
      return (
        <div className="panel empty" role="alert">
          <strong>{this.props.fallbackTitle ?? 'Something went wrong.'}</strong>
          <span style={{ fontSize: '0.85rem', color: 'var(--text-muted)', maxWidth: '40rem', wordBreak: 'break-word' }}>
            {this.state.error.message}
          </span>
          {this.state.componentStack ? (
            <code style={{ display: 'block', fontSize: '0.68rem', color: 'var(--text-muted)', maxWidth: '40rem', maxHeight: '8rem', overflow: 'auto', whiteSpace: 'pre-wrap', textAlign: 'left' }}>
              {this.state.componentStack.split('\n').slice(0, 10).join('\n')}
            </code>
          ) : null}
          <button
            type="button"
            className="secondary"
            style={{ marginTop: '0.75rem' }}
            onClick={() => this.setState({ error: null, componentStack: '' })}
          >
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
