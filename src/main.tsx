import React from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class TacticalErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Error inesperado en el motor táctico ARES-X',
    };
  }

  componentDidCatch(error: Error) {
    try {
      (window as any).__aresBootError = error?.stack || error?.message || String(error);
    } catch {
      // ignore
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#04070b] text-slate-100 flex items-center justify-center p-6 font-mono-military">
          <div className="max-w-md w-full bg-[#09121e] border border-rose-500/70 rounded p-5 space-y-3">
            <div className="text-rose-400 font-bold text-sm uppercase tracking-wider">
              ⚠️ RECUPERACIÓN TÁCTICA ARES-X
            </div>
            <p className="text-xs text-slate-300 break-words">{this.state.message}</p>
            <button
              onClick={() => window.location.reload()}
              className="w-full py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs uppercase cursor-pointer"
            >
              REINICIAR TERMINAL
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Register PWA Service Worker on HTTPS or localhost (never inside file:// native WebView)
if (
  typeof window !== 'undefined' &&
  (window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1') &&
  'serviceWorker' in navigator
) {
  try {
    registerSW({ immediate: true });
  } catch {
    // Non-fatal if SW unsupported
  }
}

try {
  createRoot(document.getElementById('root')!).render(
    <TacticalErrorBoundary>
      <App />
    </TacticalErrorBoundary>
  );
  (window as any).__aresMounted = true;
} catch (err: any) {
  (window as any).__aresBootError = err?.message || String(err);
}
