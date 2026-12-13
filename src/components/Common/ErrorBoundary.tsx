import React from 'react';

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-screen w-screen p-6 bg-[#0F172A] text-[#F8FAFC] font-mono text-xs overflow-auto">
          <h1 className="text-sm font-semibold text-red-400 mb-2">
            XExplorer gặp lỗi giao diện
          </h1>
          <pre className="p-3 rounded bg-[#1B2336] border border-[#475569] whitespace-pre-wrap break-words mb-3">
            {this.state.error.message}
            {'\n\n'}
            {this.state.error.stack}
          </pre>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-3 py-1.5 rounded bg-[#38BDF8] text-slate-950 font-semibold cursor-pointer"
          >
            Tải lại ứng dụng
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
