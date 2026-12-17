import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { clearAllBrowserCache } from '../street/offlineCache';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string | null;
  clearingCache: boolean;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorStack: null,
    clearingCache: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected application error occurred.',
      errorStack: error?.stack || null,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[TerraOSM] Uncaught render error:', error, info);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleClearCacheAndReload = async () => {
    this.setState({ clearingCache: true });
    try {
      await clearAllBrowserCache();
    } catch {
      // ignore cache cleanup failures before reload
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-[100dvh] w-full bg-[#060913] text-slate-100 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#0d1424]/95 p-6 shadow-2xl">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-100">Unable to display TerraOSM</h1>
              <p className="mt-1 text-sm text-slate-400">
                A runtime error prevented the 3D map from rendering. Try reloading or clearing saved browser cache.
              </p>
            </div>
          </div>

          <div className="mt-4 max-h-32 overflow-y-auto rounded-lg border border-white/10 bg-[#060913] p-3 font-mono text-xs text-rose-300 thin-scroll">
            <div className="font-semibold">{this.state.errorMessage}</div>
            {this.state.errorStack && (
              <pre className="mt-1.5 whitespace-pre-wrap break-words text-[11px] text-slate-400">
                {this.state.errorStack}
              </pre>
            )}
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reload App
            </button>
            <button
              type="button"
              disabled={this.state.clearingCache}
              onClick={() => void this.handleClearCacheAndReload()}
              className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {this.state.clearingCache ? 'Clearing...' : 'Clear Cache & Reload'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
