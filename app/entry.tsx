import { Component, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import Home from './page';
import './globals.css';

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="crash">
          <h2>Relay hit an interface error</h2>
          <p>
            {this.state.error.message || 'An unexpected interface error occurred.'}
          </p>
          <button
            className="primary"
            onClick={() => window.location.reload()}
          >
            Reload Relay
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <Home />
  </ErrorBoundary>,
);
