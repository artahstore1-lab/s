import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Lock, Mail, Shield, User as UserIcon } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { safeInternalPath } from '../lib/safeUrl';

function translateAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (lower.includes('email not confirmed')) {
    return 'يرجى تأكيد البريد الإلكتروني عبر الرابط المرسل إلى بريدك أولاً.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'تعذر إنشاء الحساب بهذه البيانات. جرّبي تسجيل الدخول أو استعادة كلمة المرور.';
  }
  if (lower.includes('password should be at least')) {
    return 'كلمة المرور يجب أن تكون 12 حرفاً على الأقل.';
  }
  if (lower.includes('provider is not enabled')) {
    return 'طريقة تسجيل الدخول هذه غير متاحة حالياً.';
  }
  return /[\u0600-\u06FF]/.test(msg) ? msg : 'تعذر إتمام العملية، يرجى المحاولة مرة أخرى.';
}

export const LoginPage: React.FC = () => {
  const { loginWithGoogle, loginWithEmail, showToast } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = safeInternalPath((location.state as { from?: string } | null)?.from, '/account');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogle = async () => {
    setBusy(true);
    setError(null);
    try {
      await loginWithGoogle();
      showToast('تم تسجيل الدخول بنجاح');
      navigate(redirectTo);
    } catch (err) {
      setError(translateAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await loginWithEmail(email, password);
      showToast('مرحباً بك في ارتاح');
      navigate(redirectTo);
    } catch (err) {
      setError(translateAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-white rounded-3xl border border-[#E9DFF5] p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#F4EFF9] text-[#6D4C9E] flex items-center justify-center mx-auto">
            <Shield className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-[#1E162B]">تسجيل الدخول</h1>
          <p className="text-sm text-[#5A4E6E]">
            سجّلي الدخول لمتابعة حجوزاتك، رفع إيصالات التحويل، وإدارة بياناتك في ارتاح.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleGoogle}
          className="w-full py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C] disabled:opacity-50"
        >
          تسجيل الدخول عبر حساب Google
        </button>

        <div className="flex items-center gap-3 text-xs text-[#6E6282]">
          <span className="flex-1 h-px bg-[#E9DFF5]" />
          <span>أو عبر البريد الإلكتروني</span>
          <span className="flex-1 h-px bg-[#E9DFF5]" />
        </div>

        <form onSubmit={handleEmail} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
              البريد الإلكتروني
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#6E6282] absolute right-3.5 top-3" />
              <input
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full pr-10 pl-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label className="text-xs font-semibold text-[#1E162B]">كلمة المرور</label>
              <Link to="/forgot-password" className="text-xs text-[#6D4C9E] hover:underline">
                نسيت كلمة المرور؟
              </Link>
            </div>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#6E6282] absolute right-3.5 top-3" />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pr-10 pl-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9]"
          >
            دخول بالبريد الإلكتروني
          </button>
        </form>

        <p className="text-center text-xs text-[#5A4E6E]">
          ليس لديك حساب؟{' '}
          <Link to="/register" className="text-[#6D4C9E] font-semibold hover:underline">
            إنشاء حساب جديد
          </Link>
        </p>
      </div>
    </div>
  );
};

export const RegisterPage: React.FC = () => {
  const { registerWithEmail, loginWithGoogle, showToast } = useApp();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await registerWithEmail(fullName, email, password);
      showToast('تم إنشاء الحساب بنجاح');
      navigate('/account');
    } catch (err) {
      setError(translateAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-white rounded-3xl border border-[#E9DFF5] p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold text-[#1E162B]">إنشاء حساب عميل جديد</h1>
          <p className="text-sm text-[#5A4E6E]">سجّلي بياناتك لإدارة طلباتك وحجوزاتك في ارتاح.</p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await loginWithGoogle();
              navigate('/account');
            } catch (err) {
              setError(translateAuthError(err));
            } finally {
              setBusy(false);
            }
          }}
          className="w-full py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
        >
          التسجيل السريع بحساب Google
        </button>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
              الاسم الكامل
            </label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-[#6E6282] absolute right-3.5 top-3" />
              <input
                type="text"
                required
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full pr-10 pl-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
              البريد الإلكتروني
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm text-right"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
              كلمة المرور
            </label>
            <input
              type="password"
              required
              autoComplete="new-password"
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9]"
          >
            إنشاء الحساب
          </button>
        </form>

        <p className="text-center text-xs text-[#5A4E6E]">
          لديك حساب بالفعل؟{' '}
          <Link to="/login" className="text-[#6D4C9E] font-semibold hover:underline">
            تسجيل الدخول
          </Link>
        </p>
      </div>
    </div>
  );
};

export const ForgotPasswordPage: React.FC = () => {
  const { sendPasswordReset } = useApp();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await sendPasswordReset(email);
      setSent(true);
    } catch (err) {
      setError(translateAuthError(err));
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-14">
      <div className="bg-white rounded-3xl border border-[#E9DFF5] p-7 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold text-[#1E162B]">استعادة كلمة المرور</h1>
          <p className="text-sm text-[#5A4E6E]">
            أدخلي بريدك الإلكتروني وسنرسل لك رابطاً لإعادة تعيين كلمة المرور.
          </p>
        </div>

        {sent ? (
          <div className="rounded-2xl bg-[#F4EFF9] border border-[#D4C2EB] p-5 text-center space-y-3">
            <CheckCircle2 className="w-8 h-8 text-[#6D4C9E] mx-auto" />
            <p className="text-sm font-medium text-[#1E162B]">
              تم إرسال رابط استعادة كلمة المرور إلى بريدك الإلكتروني.
            </p>
            <Link to="/login" className="inline-block text-xs font-semibold text-[#6D4C9E] hover:underline">
              العودة إلى تسجيل الدخول
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
                البريد الإلكتروني
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
            </div>
            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
                {error}
              </div>
            )}
            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
            >
              إرسال رابط الاستعادة
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
