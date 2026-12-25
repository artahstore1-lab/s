import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { User as SupabaseAuthUser } from '@supabase/supabase-js';
import {
  DEFAULT_STORE_SETTINGS,
  INITIAL_FAQS,
  INITIAL_PACKAGES,
  INITIAL_SERVICES,
} from '../data/seedCatalog';
import {
  initSupabaseClient,
  ROOT_ADMIN_EMAIL,
} from '../lib/supabase';
import {
  mapAvailabilityRow,
  mapFaqRow,
  mapNotificationRow,
  mapPackageRow,
  mapPackageServiceRow,
  mapProfileRow,
  mapReviewRow,
  mapServiceRow,
  mapSettingsRow,
  syncCartToDatabase,
  syncUserAccount,
} from '../lib/storeApi';
import { safeInternalPath } from '../lib/safeUrl';
import type {
  AppNotification,
  AvailabilityDay,
  CartItem,
  CityCode,
  CustomerProfile,
  FaqItem,
  PackageItem,
  PackageServiceLink,
  ReviewItem,
  ServiceItem,
  StoreSettings,
} from '../types/ertah';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
}

function toAuthUser(sbUser: SupabaseAuthUser | null): AuthUser | null {
  if (!sbUser) return null;
  const meta = (sbUser.user_metadata || {}) as Record<string, unknown>;
  const displayName =
    (typeof meta.full_name === 'string' && meta.full_name) ||
    (typeof meta.name === 'string' && meta.name) ||
    (sbUser.email ? sbUser.email.split('@')[0] : 'عميل ارتاح');
  return {
    uid: sbUser.id,
    email: sbUser.email || '',
    displayName,
    emailVerified: Boolean(sbUser.email_confirmed_at),
  };
}

interface AppContextValue {
  supabaseReady: boolean;
  user: AuthUser | null;
  profile: CustomerProfile | null;
  authReady: boolean;
  isAdmin: boolean;
  adminRole: 'staff' | 'manager' | 'super_admin' | null;
  isManagerOrAbove: boolean;
  isSuperAdmin: boolean;
  packages: PackageItem[];
  packageServices: PackageServiceLink[];
  services: ServiceItem[];
  faqs: FaqItem[];
  reviews: ReviewItem[];
  availability: AvailabilityDay[];
  settings: StoreSettings;
  cart: CartItem[];
  cartTotal: number;
  cartHasUnavailable: boolean;
  notifications: AppNotification[];
  unreadCount: number;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  loginWithGoogle: (redirectPath?: string) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (fullName: string, email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  selectedCity: CityCode;
  setSelectedCity: (city: CityCode) => void;
  addToCart: (item: CartItem) => void;
  updateCartQty: (key: string, qty: number) => void;
  removeFromCart: (key: string) => void;
  clearCart: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [supabaseReady, setSupabaseReady] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [adminRole, setAdminRole] = useState<'staff' | 'manager' | 'super_admin' | null>(null);
  const isAdmin = adminRole !== null;
  const isManagerOrAbove = adminRole === 'manager' || adminRole === 'super_admin';
  const isSuperAdmin = adminRole === 'super_admin';

  const [packages, setPackages] = useState<PackageItem[]>(INITIAL_PACKAGES as PackageItem[]);
  const [packageServices, setPackageServices] = useState<PackageServiceLink[]>([]);
  const [services, setServices] = useState<ServiceItem[]>(INITIAL_SERVICES as ServiceItem[]);
  const [faqs, setFaqs] = useState<FaqItem[]>(INITIAL_FAQS as FaqItem[]);
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [availability, setAvailability] = useState<AvailabilityDay[]>([]);
  const [settings, setSettings] = useState<StoreSettings>(DEFAULT_STORE_SETTINGS);

  const [selectedCity, setSelectedCityState] = useState<CityCode>(() => {
    try {
      const saved = window.localStorage.getItem('ertah_city');
      if (saved === 'makkah' || saved === 'jeddah') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'makkah';
  });

  const [cart, setCart] = useState<CartItem[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const setSelectedCity = useCallback((city: CityCode) => {
    setSelectedCityState(city);
    try {
      window.localStorage.setItem('ertah_city', city);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3600);
  }, []);

  const fetchPublicCatalog = useCallback(async () => {
    const supabase = await initSupabaseClient();
    if (!supabase) return;

    const [pkgRes, pkgSvcRes, svcRes, faqRes, revRes, availRes, setRpcRes] = await Promise.all([
      supabase.from('packages').select('*').order('sort_order', { ascending: true }),
      supabase.from('package_services').select('*').order('sort_order', { ascending: true }),
      supabase.from('services').select('*').order('sort_order', { ascending: true }),
      supabase.from('faqs').select('*').order('sort_order', { ascending: true }),
      supabase.from('reviews').select('*'),
      supabase.rpc('get_public_availability'),
      supabase.rpc('get_public_store_settings'),
    ]);

    if (pkgRes.data && pkgRes.data.length > 0) {
      setPackages(pkgRes.data.map(mapPackageRow));
    }
    if (pkgSvcRes.data) {
      setPackageServices(pkgSvcRes.data.map(mapPackageServiceRow));
    }
    if (svcRes.data && svcRes.data.length > 0) {
      setServices(svcRes.data.map(mapServiceRow));
    }
    if (faqRes.data && faqRes.data.length > 0) {
      setFaqs(faqRes.data.map(mapFaqRow));
    }
    if (revRes.data && revRes.data.length > 0) {
      setReviews(revRes.data.map(mapReviewRow));
    }
    if (availRes.data) {
      setAvailability(availRes.data.map(mapAvailabilityRow));
    }
    if (setRpcRes.data && typeof setRpcRes.data === 'object' && Object.keys(setRpcRes.data).length > 0) {
      setSettings((prev) => ({
        ...mapSettingsRow(setRpcRes.data),
        bankName: prev.bankName,
        bankAccountName: prev.bankAccountName,
        bankAccountNumber: prev.bankAccountNumber,
        bankIban: prev.bankIban,
      }));
    }
  }, []);

  const hydrateUserSession = useCallback(async (sbUser: SupabaseAuthUser | null) => {
    const mapped = toAuthUser(sbUser);
    setUser(mapped);

    if (!mapped) {
      setProfile(null);
      setAdminRole(null);
      setNotifications([]);
      setAuthReady(true);
      return;
    }

    const supabase = await initSupabaseClient();
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    try {
      const prof = await syncUserAccount(mapped.uid, mapped.email, mapped.displayName);
      setProfile(prof);

      let resolvedAdminRole: 'staff' | 'manager' | 'super_admin' | null =
        mapped.email.toLowerCase() === ROOT_ADMIN_EMAIL && mapped.emailVerified
          ? 'super_admin'
          : null;
      if (!resolvedAdminRole && mapped.emailVerified) {
        const { data: roleRow } = await supabase
          .from('admin_roles')
          .select('active, role')
          .eq('uid', mapped.uid)
          .maybeSingle();
        if (
          roleRow?.active &&
          (roleRow.role === 'staff' ||
            roleRow.role === 'manager' ||
            roleRow.role === 'super_admin')
        ) {
          resolvedAdminRole = roleRow.role;
        }
      }
      setAdminRole(resolvedAdminRole);

      if (resolvedAdminRole === 'manager' || resolvedAdminRole === 'super_admin') {
        try {
          const { data: bankData } = await supabase.rpc('get_bank_transfer_details', {
            p_booking_id: null,
          });
          if (bankData && typeof bankData === 'object') {
            const b = bankData as Record<string, string>;
            setSettings((prev) => ({
              ...prev,
              bankName: b.bank_name ?? prev.bankName,
              bankAccountName: b.bank_account_name ?? prev.bankAccountName,
              bankAccountNumber: b.bank_account_number ?? prev.bankAccountNumber,
              bankIban: b.bank_iban ?? prev.bankIban,
            }));
          }
        } catch {
          // Non-critical bank details sync
        }
      }

      const { data: cartRow } = await supabase
        .from('carts')
        .select('items')
        .eq('user_id', mapped.uid)
        .maybeSingle();

      if (cartRow?.items && Array.isArray(cartRow.items)) {
        const remoteItems = cartRow.items as CartItem[];
        setCart((localItems) => {
          if (!localItems.length) return remoteItems;
          const merged = [...remoteItems];
          for (const item of localItems) {
            if (!merged.some((m) => m.key === item.key)) {
              merged.push(item);
            }
          }
          void syncCartToDatabase(mapped.uid, merged);
          return merged;
        });
      }
    } catch (err) {
      console.error('Supabase session hydration error:', err);
    } finally {
      setAuthReady(true);
    }
  }, []);

  // Initialize Supabase client, auth listener, and Realtime public catalog subscriptions
  useEffect(() => {
    let active = true;
    let cleanupSub: (() => void) | null = null;

    void (async () => {
      const supabase = await initSupabaseClient();
      if (!active) return;

      if (!supabase) {
        setSupabaseReady(false);
        setAuthReady(true);
        return;
      }

      setSupabaseReady(true);
      await fetchPublicCatalog();

      const { data: sessionData } = await supabase.auth.getSession();
      if (!active) return;
      await hydrateUserSession(sessionData.session?.user ?? null);

      const {
        data: { subscription: authSub },
      } = supabase.auth.onAuthStateChange((_event, session) => {
        void hydrateUserSession(session?.user ?? null);
      });

      const channel = supabase
        .channel('ertah-public-catalog')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'packages' }, () => {
          void fetchPublicCatalog();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'package_services' }, () => {
          void fetchPublicCatalog();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'services' }, () => {
          void fetchPublicCatalog();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'faqs' }, () => {
          void fetchPublicCatalog();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'reviews' }, () => {
          void fetchPublicCatalog();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'availability' }, () => {
          void fetchPublicCatalog();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'store_settings' }, () => {
          void fetchPublicCatalog();
        })
        .subscribe();

      cleanupSub = () => {
        authSub.unsubscribe();
        void supabase.removeChannel(channel);
      };
    })();

    return () => {
      active = false;
      cleanupSub?.();
    };
  }, [fetchPublicCatalog, hydrateUserSession]);

  // Notifications fetch + Realtime subscription
  useEffect(() => {
    if (!supabaseReady || !authReady || !user) {
      setNotifications([]);
      return;
    }

    let cancelled = false;
    let cleanupChannel: (() => void) | null = null;

    const loadNotifications = async () => {
      const supabase = await initSupabaseClient();
      if (!supabase || cancelled) return;

      const queryBuilder = isAdmin
        ? supabase
            .from('notifications')
            .select('*')
            .eq('target_role', 'admin')
            .order('created_at', { ascending: false })
        : supabase
            .from('notifications')
            .select('*')
            .eq('target_role', 'user')
            .eq('user_id', user.uid)
            .order('created_at', { ascending: false });

      const { data } = await queryBuilder;
      if (!cancelled && data) {
        setNotifications(data.map(mapNotificationRow));
      }
    };

    void (async () => {
      await loadNotifications();
      const supabase = await initSupabaseClient();
      if (!supabase || cancelled) return;

      const channel = supabase
        .channel(`ertah-notifs-${user.uid}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
          void loadNotifications();
        })
        .subscribe();

      cleanupChannel = () => {
        void supabase.removeChannel(channel);
      };
    })();

    return () => {
      cancelled = true;
      cleanupChannel?.();
    };
  }, [supabaseReady, authReady, user, isAdmin]);

  const loginWithGoogle = useCallback(async (redirectPath = '/account') => {
    const supabase = await initSupabaseClient();
    if (!supabase) {
      throw new Error('لم يتم تفعيل مفاتيح Supabase بعد.');
    }
    // OAuth leaves the site: remember where to land after the session is
    // established. Nothing here means "signed in" yet, so callers must not
    // toast or navigate after awaiting this.
    try {
      window.sessionStorage.setItem(
        'ertah:google-pending-redirect',
        safeInternalPath(redirectPath, '/account')
      );
    } catch {
      // Storage unavailable: Supabase still returns to /account.
    }
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        // Only /account is allowlisted in Supabase; the stored path above
        // is applied once the session exists (see effect below). No
        // prompt=select_account, so Google does not force re-choosing.
        redirectTo: `${window.location.origin}/account`,
      },
    });
    if (error) {
      try {
        window.sessionStorage.removeItem('ertah:google-pending-redirect');
      } catch {
        // ignore
      }
      throw new Error(error.message);
    }
  }, []);

  // After returning from Google, the PKCE session is exchanged by
  // supabase-js (detectSessionInUrl). Only then confirm success once and
  // land on the page the user originally wanted.
  useEffect(() => {
    if (!authReady || !user) return;
    let pending: string | null = null;
    try {
      pending = window.sessionStorage.getItem('ertah:google-pending-redirect');
      if (pending) window.sessionStorage.removeItem('ertah:google-pending-redirect');
    } catch {
      return;
    }
    if (!pending) return;
    showToast('تم تسجيل الدخول بنجاح، مرحباً بك في ارتاح');
    const target = safeInternalPath(pending, '/account');
    if (target !== window.location.pathname) {
      window.location.replace(target);
    }
  }, [authReady, user, showToast]);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    const supabase = await initSupabaseClient();
    if (!supabase) {
      throw new Error('لم يتم تفعيل مفاتيح Supabase بعد.');
    }
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw new Error(error.message);
  }, []);

  const registerWithEmail = useCallback(
    async (fullName: string, email: string, password: string) => {
      const supabase = await initSupabaseClient();
      if (!supabase) {
        throw new Error('لم يتم تفعيل مفاتيح Supabase بعد.');
      }
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { full_name: fullName.trim() },
          emailRedirectTo: `${window.location.origin}/account`,
        },
      });
      if (error) throw new Error(error.message);
      if (data.user && data.session) {
        await syncUserAccount(data.user.id, email.trim(), fullName.trim());
      }
    },
    []
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    const supabase = await initSupabaseClient();
    if (!supabase) {
      throw new Error('لم يتم تفعيل مفاتيح Supabase بعد.');
    }
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/login`,
    });
    if (error) throw new Error(error.message);
  }, []);

  const logout = useCallback(async () => {
    const supabase = await initSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut();
    }
    setCart([]);
  }, []);

  const refreshProfile = useCallback(async () => {
    const supabase = await initSupabaseClient();
    if (!supabase || !user) return;
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('uid', user.uid)
      .maybeSingle();
    if (data) {
      setProfile(mapProfileRow(data));
    }
  }, [user]);

  const persistCart = useCallback(
    (nextCart: CartItem[]) => {
      if (user) {
        void syncCartToDatabase(user.uid, nextCart);
      }
    },
    [user]
  );

  const addToCart = useCallback(
    (item: CartItem) => {
      setCart((prev) => {
        const existingIdx = prev.findIndex((i) => i.key === item.key);
        let next: CartItem[];
        if (existingIdx > -1) {
          if (!item.allowQuantity) {
            showToast(`"${item.name}" مضافة بالفعل إلى سلة الطلبات`);
            return prev;
          }
          next = prev.map((i, idx) =>
            idx === existingIdx
              ? {
                  ...i,
                  quantity: Math.min(i.quantity + item.quantity, item.maxQuantity || 100),
                }
              : i
          );
        } else {
          next = [...prev, item];
        }
        persistCart(next);
        showToast(`تمت إضافة "${item.name}" إلى سلة الطلبات`);
        return next;
      });
    },
    [persistCart, showToast]
  );

  const updateCartQty = useCallback(
    (key: string, qty: number) => {
      setCart((prev) => {
        const next = prev
          .map((item) =>
            item.key === key
              ? { ...item, quantity: Math.max(1, Math.min(qty, item.maxQuantity || 100)) }
              : item
          )
          .filter((item) => item.quantity > 0);
        persistCart(next);
        return next;
      });
    },
    [persistCart]
  );

  const removeFromCart = useCallback(
    (key: string) => {
      setCart((prev) => {
        const next = prev.filter((item) => item.key !== key);
        persistCart(next);
        return next;
      });
    },
    [persistCart]
  );

  const clearCart = useCallback(() => {
    setCart([]);
    persistCart([]);
  }, [persistCart]);

  const hydratedCart = useMemo(() => {
    return cart.map((item) => {
      if (item.itemType === 'package') {
        const livePkg = packages.find((p) => p.id === item.refId);
        if (!livePkg) return item;
        return {
          ...item,
          name: livePkg.name,
          unitPrice: livePkg.price ?? 0,
          imageUrl: livePkg.imageUrl || item.imageUrl,
        };
      }
      const liveSvc = services.find((s) => s.id === item.refId);
      if (!liveSvc) return item;
      return {
        ...item,
        name: liveSvc.name,
        unitPrice: liveSvc.price ?? 0,
        allowQuantity: liveSvc.allowQuantity,
        maxQuantity: liveSvc.maxQuantity,
        imageUrl: liveSvc.imageUrl || item.imageUrl,
      };
    });
  }, [cart, packages, services]);

  const cartHasUnavailable = useMemo(() => {
    return hydratedCart.some((item) => {
      if (item.itemType === 'package') {
        const live = packages.find((p) => p.id === item.refId);
        return !live || !live.isActive || live.price === null || live.price <= 0;
      }
      const live = services.find((s) => s.id === item.refId);
      return !live || !live.isActive || live.price === null || live.price <= 0;
    });
  }, [hydratedCart, packages, services]);

  const cartTotal = useMemo(
    () => hydratedCart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    [hydratedCart]
  );

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  return (
    <AppContext.Provider
      value={{
        supabaseReady,
        user,
        profile,
        authReady,
        isAdmin,
        adminRole,
        isManagerOrAbove,
        isSuperAdmin,
        packages,
        packageServices,
        services,
        faqs,
        reviews,
        availability,
        settings,
        cart: hydratedCart,
        cartTotal,
        cartHasUnavailable,
        notifications,
        unreadCount,
        toastMessage,
        showToast,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
        sendPasswordReset,
        logout,
        refreshProfile,
        refreshCatalog: fetchPublicCatalog,
        selectedCity,
        setSelectedCity,
        addToCart,
        updateCartQty,
        removeFromCart,
        clearCart,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
