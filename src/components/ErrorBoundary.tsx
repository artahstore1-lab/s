import React from 'react';
import { Link } from 'react-router-dom';
import { reportClientError } from '../lib/errorReporting';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'حدث خطأ غير متوقع' };
  }

  componentDidCatch(error: Error): void {
    reportClientError('ui-boundary', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FCFBFD] flex items-center justify-center p-6 text-center">
          <div className="max-w-md w-full bg-white border border-[#E9DFF5] rounded-2xl p-8">
            <h1 className="text-2xl font-bold text-[#1E162B] mb-3">عذراً، حدث خلل مؤقت</h1>
            <p className="text-sm text-[#5A4E6E] mb-6 leading-relaxed">
              واجهنا مشكلة تقنية أثناء تحميل الصفحة. يمكنك تحديث الصفحة أو العودة إلى الرئيسية.
            </p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-medium hover:bg-[#5B3A8C]"
              >
                تحديث الصفحة
              </button>
              <Link
                to="/"
                onClick={() => this.setState({ hasError: false, message: '' })}
                className="px-5 py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-medium hover:bg-[#F4EFF9]"
              >
                الرئيسية
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
