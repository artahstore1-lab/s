import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, CalendarCheck2, CheckCircle2, Loader2, Lock, Mail, ReceiptText, ShieldCheck, Sparkles, User as UserIcon } from 'lucide-react';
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

const GoogleMark: React.FC = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
    <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>
  </svg>
);

const AuthPerks: React.FC = () => (
  <div className="auth-perks">
    <span><ShieldCheck className="w-4 h-4" /> خصوصية مضمونة</span>
    <span><CalendarCheck2 className="w-4 h-4" /> متابعة الحجوزات</span>
    <span><ReceiptText className="w-4 h-4" /> رفع الإيصالات بسهولة</span>
  </div>
);

export const LoginPage: React.FC = () => {
  const { loginWithGoogle, loginWithEmail, showToast } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = safeInternalPath((location.state as { from?: string } | null)?.from, '/account');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [googleBusy, setGoogleBusy] = useState(false);
  const handleGoogle = async () => {
    // OAuth redirects the browser to Google; success is confirmed only
    // after returning with a session (AppContext), so no toast/navigate
    // here and the button stays in its loading state.
    setGoogleBusy(true);
    setError(null);
    try {
      await loginWithGoogle(redirectTo);
    } catch (err) {
      setError(translateAuthError(err));
      setGoogleBusy(false);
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
    <div className="auth-shell">
      <div className="auth-card space-y-6">
        <div className="text-center space-y-3">
          <div className="auth-emblem">
            <Sparkles className="w-7 h-7" />
          </div>
          <p className="text-[11px] font-bold tracking-[.25em] text-[#A67F31]">ERTAH · ارتاح</p>
          <h1 className="auth-title">أهلاً بعودتك</h1>
          <p className="auth-subtitle">
            سجّلي الدخول لمتابعة حجوزاتك، رفع إيصالات التحويل، وإدارة بياناتك في ارتاح.
          </p>
        </div>

        <button type="button" disabled={googleBusy || busy} onClick={handleGoogle} className="auth-google">
          {googleBusy ? <Loader2 className="w-5 h-5 animate-spin text-[#6D4C9E]" /> : <GoogleMark />}
          {googleBusy ? 'جارٍ التحويل إلى Google…' : 'المتابعة عبر حساب Google'}
        </button>

        <div className="auth-divider"><span>أو عبر البريد الإلكتروني</span></div>

        <form onSubmit={handleEmail} className="space-y-4">
          <div>
            <label className="auth-label">
              البريد الإلكتروني
            </label>
            <div className="relative">
              <Mail className="w-4.5 h-4.5 text-[#A67F31] absolute right-4 top-3.5" />
              <input
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="auth-input text-right"
              />
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label className="auth-label" style={{marginBottom:0}}>كلمة المرور</label>
              <Link to="/forgot-password" className="text-xs text-[#6D4C9E] hover:underline">
                نسيت كلمة المرور؟
              </Link>
            </div>
            <div className="relative">
              <Lock className="w-4.5 h-4.5 text-[#A67F31] absolute right-4 top-3.5" />
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="auth-input"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button type="submit" disabled={busy || googleBusy} className="auth-primary">
            {busy ? 'جارٍ تسجيل الدخول…' : 'دخول بالبريد الإلكتروني'}
          </button>
        </form>

        <p className="text-center text-xs text-[#5A4E6E]">
          ليس لديك حساب؟{' '}
          <Link to="/register" className="text-[#6D4C9E] font-semibold hover:underline">
            إنشاء حساب جديد
          </Link>
        </p>
        <AuthPerks />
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
  const [googleBusy, setGoogleBusy] = useState(false);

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
    <div className="auth-shell">
      <div className="auth-card space-y-6">
        <div className="text-center space-y-3">
          <div className="auth-emblem"><Sparkles className="w-7 h-7" /></div>
          <p className="text-[11px] font-bold tracking-[.25em] text-[#A67F31]">ERTAH · ارتاح</p>
          <h1 className="auth-title">انضمي إلى ارتاح</h1>
          <p className="auth-subtitle">أنشئي حسابك لإدارة طلباتك وحجوزاتك وتجربة مناسبة تليق بك.</p>
        </div>

        <button
          type="button"
          disabled={busy || googleBusy}
          onClick={async () => {
            setGoogleBusy(true);
            setError(null);
            try {
              await loginWithGoogle('/account');
            } catch (err) {
              setError(translateAuthError(err));
              setGoogleBusy(false);
            }
          }}
          className="auth-google"
        >
          {googleBusy ? <Loader2 className="w-5 h-5 animate-spin text-[#6D4C9E]" /> : <GoogleMark />}
          {googleBusy ? 'جارٍ التحويل إلى Google…' : 'التسجيل السريع بحساب Google'}
        </button>
        <div className="auth-divider"><span>أو أنشئي حساباً بالبريد</span></div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="auth-label">
              الاسم الكامل
            </label>
            <div className="relative">
              <UserIcon className="w-4.5 h-4.5 text-[#A67F31] absolute right-4 top-3.5" />
              <input
                type="text"
                required
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="auth-input"
              />
            </div>
          </div>

          <div>
            <label className="auth-label">
              البريد الإلكتروني
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="auth-input auth-input-plain text-right"
            />
          </div>

          <div>
            <label className="auth-label">
              كلمة المرور
            </label>
            <input
              type="password"
              required
              autoComplete="new-password"
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="auth-input auth-input-plain"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
              {error}
            </div>
          )}

          <button type="submit" disabled={busy || googleBusy} className="auth-primary">
            {busy ? 'جارٍ إنشاء الحساب…' : 'إنشاء الحساب'}
          </button>
        </form>

        <p className="text-center text-xs text-[#5A4E6E]">
          لديك حساب بالفعل؟{' '}
          <Link to="/login" className="text-[#6D4C9E] font-semibold hover:underline">
            تسجيل الدخول
          </Link>
        </p>
        <AuthPerks />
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
    <div className="auth-shell">
      <div className="auth-card space-y-6">
        <div className="text-center space-y-3">
          <div className="auth-emblem"><Mail className="w-7 h-7" /></div>
          <p className="text-[11px] font-bold tracking-[.25em] text-[#A67F31]">ERTAH · ارتاح</p>
          <h1 className="auth-title">استعادة كلمة المرور</h1>
          <p className="auth-subtitle">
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
              <label className="auth-label">
                البريد الإلكتروني
              </label>
              <input
                type="email"
                required
                autoComplete="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="auth-input auth-input-plain text-right"
              />
            </div>
            {error && (
              <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-800">
                {error}
              </div>
            )}
            <button
              type="submit"
              className="auth-primary"
            >
              إرسال رابط الاستعادة
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
