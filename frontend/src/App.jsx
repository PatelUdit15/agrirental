import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from './context/ToastContext.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { LanguageProvider } from './context/LanguageContext.jsx';
import { AppRoutes } from './routes/AppRoutes.jsx';

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-app-bg p-6">
          <div className="max-w-lg rounded-card border border-danger/30 bg-card p-6 text-ink shadow-sm">
            <h2 className="text-[18px] font-semibold text-danger">Something went wrong on this screen</h2>
            <p className="mt-1 text-[13px] text-muted">{this.state.error?.message || 'Unexpected UI error'}</p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => this.setState({ error: null })}
                className="rounded-btn border border-border px-3 py-1.5 text-[13px] font-medium hover:bg-app-bg"
              >
                Try Again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-btn bg-primary px-3 py-1.5 text-[13px] font-medium text-white hover:bg-primary-hover"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ToastProvider>
          <AuthProvider>
            <LanguageProvider>
              <AppErrorBoundary>
                <AppRoutes />
              </AppErrorBoundary>
            </LanguageProvider>
          </AuthProvider>
        </ToastProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
