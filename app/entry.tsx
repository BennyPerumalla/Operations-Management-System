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
        <div style={{ padding: 32, maxWidth: 520, margin: '64px auto', fontFamily: "'Inter', 'Noto Sans Devanagari', 'Noto Sans Tamil', system-ui, sans-serif" }}>
          <h2 style={{ marginBottom: 8 }}>Something went wrong</h2>
          <p style={{ color: '#66726f', marginBottom: 16 }}>
            {this.state.error.message || 'An unexpected interface error occurred.'}
          </p>
          <button
            className="primary"
            style={{ padding: '10px 16px', borderRadius: 8, background: '#08765d', color: '#fff', cursor: 'pointer' }}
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
