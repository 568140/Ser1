import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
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
      message: error.message || 'حدث خطأ غير متوقع.',
    };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="flex min-h-screen items-center justify-center bg-[#0F1114] p-6 text-[#F2F4F7]"
        >
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#16191E] p-6 text-center">
            <h1 className="text-lg font-semibold">حدث خطأ مؤقت</h1>
            <p className="mt-2 text-sm text-[#8E96A4]">
              تعذر عرض الصفحة بشكل صحيح. يرجى إعادة المحاولة.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 w-full rounded-xl bg-[#E07A2F] px-4 py-2.5 text-sm font-semibold text-[#0F1114] transition hover:bg-[#EE893F]"
            >
              إعادة التحميل
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
