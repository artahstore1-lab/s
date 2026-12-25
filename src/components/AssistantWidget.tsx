import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, Send, Sparkles, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildWhatsappLink, formatPrice, getPackageBundlePricing } from '../lib/storeApi';
import { CITY_LABELS } from '../types/ertah';

/**
 * مساعد ارتاح الذكي المحلي:
 * يجيب بقواعد كلمات مفتاحية عربية من بيانات المتجر الحقيقية (useApp) فقط،
 * دون أي مفاتيح خارجية أو أسعار/سياسات مخترعة.
 */

interface AssistantLink {
  label: string;
  to?: string;
  href?: string;
}

interface AssistantMessage {
  id: number;
  role: 'assistant' | 'user';
  text: string;
  links?: AssistantLink[];
}

interface AssistantReply {
  text: string;
  links?: AssistantLink[];
}

/** تطبيع عربي بسيط لمطابقة الكلمات المفتاحية (همزات/تاء مربوطة/ألف مقصورة/تشكيل). */
function normalizeArabic(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/[إأآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function includesAny(text: string, keywords: string[]): boolean {
  return keywords.some((k) => text.includes(normalizeArabic(k)));
}

const STOP_WORDS = new Set(
  ['ما', 'هي', 'هل', 'في', 'من', 'الى', 'على', 'عن', 'مع', 'او', 'و', 'كم', 'كيف', 'متى', 'اين', 'اريد', 'ابغى', 'ابي', 'عندي', 'لدي'].map(
    normalizeArabic
  )
);

export const AssistantWidget: React.FC = () => {
  const { packages, packageServices, services, faqs, settings } = useApp();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<AssistantMessage[]>([
    {
      id: 0,
      role: 'assistant',
      text: 'أهلاً بك في ارتاح 🌸 أنا مساعدك الذكي، أقدر أساعدك في معرفة الباقات والخدمات وأسعارها وطريقة الطلب في مكة المكرمة وجدة. اسألني أو اختر من الأزرار السريعة بالأسفل.',
    },
  ]);
  const nextId = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const activePackages = useMemo(
    () =>
      packages
        .filter((p) => p.isActive && p.isVisible !== false)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [packages]
  );
  const activeServices = useMemo(
    () =>
      services
        .filter((s) => s.isActive)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [services]
  );
  const activeFaqs = useMemo(
    () =>
      faqs
        .filter((f) => f.isActive && f.question?.trim() && f.answer?.trim())
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [faqs]
  );

  const whatsappHref = settings.whatsapp
    ? buildWhatsappLink(
        settings.whatsapp,
        'السلام عليكم، أرغب بالاستفسار عن خدمات ارتاح للخصوصية والمناسبات.'
      )
    : '';

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    }
  }, [open, messages]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const packagePriceLine = (pkg: (typeof activePackages)[number]): string => {
    const pricing = getPackageBundlePricing(pkg, packageServices, services);
    if (pricing.isPriced && pricing.bundleTotal !== null && pricing.bundleTotal > 0) {
      return formatPrice(pricing.bundleTotal);
    }
    if (pkg.price !== null && pkg.price !== undefined && pkg.price > 0) {
      return formatPrice(pkg.price);
    }
    return 'السعر يُحدَّد من الإدارة';
  };

  const servicePriceLine = (svc: (typeof activeServices)[number]): string => {
    if (svc.price === null || svc.price === undefined) return 'السعر يُحدَّد من الإدارة';
    const prefix = svc.pricingType === 'starting_from' ? 'يبدأ من ' : '';
    const unit = svc.unitLabel ? ` (${svc.unitLabel})` : '';
    return `${prefix}${formatPrice(svc.price)}${unit}`;
  };

  const packagesReply = (): AssistantReply => {
    if (activePackages.length === 0) {
      return {
        text: 'لا توجد باقات مفعّلة حالياً في المتجر. تقدر تتصفح الخدمات المنفردة أو تتواصل معنا واتساب وسنساعدك.',
        links: [
          { label: 'تصفح الخدمات', to: '/services' },
          ...(whatsappHref ? [{ label: 'تواصل واتساب', href: whatsappHref }] : []),
        ],
      };
    }
    const lines = activePackages.map(
      (pkg) => `• ${pkg.name}: ${packagePriceLine(pkg)}${pkg.duration ? ` — ${pkg.duration}` : ''}`
    );
    return {
      text: `هذه باقات ارتاح المفعّلة حالياً:\n${lines.join('\n')}\n\nكل باقة مجموعة خدمات بسعر مخفض عن شرائها منفردة. اضغط على أي باقة لعرض تفاصيلها، أو اطلب مباشرة.`,
      links: [
        ...activePackages.slice(0, 3).map((pkg) => ({
          label: pkg.name,
          to: `/packages/${pkg.id}`,
        })),
        { label: 'كل الباقات', to: '/packages' },
        { label: 'اطلب الآن', to: '/order' },
      ],
    };
  };

  const servicesReply = (): AssistantReply => {
    if (activeServices.length === 0) {
      return {
        text: 'لا توجد خدمات مفعّلة حالياً في المتجر. تابعنا أو تواصل معنا واتساب للاستفسار.',
        links: whatsappHref ? [{ label: 'تواصل واتساب', href: whatsappHref }] : [],
      };
    }
    const shown = activeServices.slice(0, 8);
    const lines = shown.map((svc) => `• ${svc.name}: ${servicePriceLine(svc)}`);
    const more =
      activeServices.length > shown.length
        ? `\n…وغيرها (${activeServices.length} خدمة مفعّلة إجمالاً).`
        : '';
    return {
      text: `هذه خدمات ارتاح المفعّلة حالياً:\n${lines.join('\n')}${more}`,
      links: [
        { label: 'كل الخدمات', to: '/services' },
        { label: 'اطلب الآن', to: '/order' },
      ],
    };
  };

  const citiesReply = (): AssistantReply => {
    const cities = (settings.cities?.length ? settings.cities : ['makkah', 'jeddah'] as const)
      .map((c) => CITY_LABELS[c])
      .join(' و');
    return {
      text: `خدمات ارتاح متوفرة حصرياً في ${cities}. اختر مدينتك من أعلى الصفحة ثم تصفح الباقات والخدمات واطلب مباشرة.`,
      links: [
        { label: 'الباقات', to: '/packages' },
        { label: 'اطلب الآن', to: '/order' },
      ],
    };
  };

  const orderReply = (): AssistantReply => ({
    text: 'لطلب باقة أو خدمة: اختر الباقة أو الخدمة المناسبة من المتجر، أضفها لطلبك، ثم أكمل بيانات المناسبة (المدينة والتاريخ والقاعة) من صفحة الطلب، وسيصل طلبك للإدارة للمراجعة والتأكيد.',
    links: [
      { label: 'ابدأ الطلب الآن', to: '/order' },
      { label: 'تصفح الباقات', to: '/packages' },
      ...(whatsappHref ? [{ label: 'اطلب عبر واتساب', href: whatsappHref }] : []),
    ],
  });

  const contactReply = (): AssistantReply => ({
    text: whatsappHref
      ? `تقدر تتواصل معنا مباشرة عبر واتساب على الرقم ${settings.whatsapp} وسنرد عليك بأسرع وقت.`
      : 'تقدر تتواصل معنا من صفحة تواصل معنا وسنساعدك.',
    links: [
      ...(whatsappHref ? [{ label: 'فتح واتساب', href: whatsappHref }] : []),
      { label: 'صفحة التواصل', to: '/contact' },
    ],
  });

  /** مطابقة سؤال من الأسئلة الشائعة الفعلية في المتجر بتداخل الكلمات. */
  const faqReply = (normalized: string): AssistantReply | null => {
    const queryTokens = new Set(
      normalized.split(' ').filter((t) => t.length >= 3 && !STOP_WORDS.has(t))
    );
    if (queryTokens.size === 0) return null;
    let best: { score: number; answer: string } | null = null;
    for (const faq of activeFaqs) {
      const faqText = normalizeArabic(`${faq.question} ${faq.category || ''}`);
      let score = 0;
      for (const token of queryTokens) {
        if (faqText.includes(token)) score += 1;
      }
      if (!best || score > best.score) best = { score, answer: faq.answer };
    }
    if (best && best.score >= 2) {
      return {
        text: best.answer,
        links: [{ label: 'الأسئلة الشائعة', to: '/faq' }],
      };
    }
    return null;
  };

  const answer = (raw: string): AssistantReply => {
    const q = normalizeArabic(raw);

    // باقة أو خدمة بعينها بالاسم
    const matchedPackage = activePackages.find((pkg) => {
      const name = normalizeArabic(pkg.name);
      return name.length >= 4 && (q.includes(name) || name.split(' ').some((w) => w.length >= 4 && q.includes(w) && includesAny(q, ['باقة', 'باقه'])));
    });
    if (matchedPackage) {
      const features = (matchedPackage.features || []).filter(Boolean).slice(0, 5);
      return {
        text: `${matchedPackage.name}: ${packagePriceLine(matchedPackage)}${matchedPackage.duration ? ` — ${matchedPackage.duration}` : ''}${matchedPackage.description ? `\n${matchedPackage.description}` : ''}${features.length ? `\nتشمل: ${features.join('، ')}` : ''}`,
        links: [
          { label: 'تفاصيل الباقة', to: `/packages/${matchedPackage.id}` },
          { label: 'اطلب الآن', to: '/order' },
        ],
      };
    }
    const matchedService = activeServices.find((svc) => {
      const name = normalizeArabic(svc.name);
      return name.length >= 5 && q.includes(name);
    });
    if (matchedService) {
      return {
        text: `${matchedService.name}: ${servicePriceLine(matchedService)}${matchedService.description ? `\n${matchedService.description}` : ''}`,
        links: [
          { label: 'تفاصيل الخدمة', to: `/services/${matchedService.id}` },
          { label: 'اطلب الآن', to: '/order' },
        ],
      };
    }

    if (includesAny(q, ['سلام', 'مرحبا', 'هلا', 'اهلا', 'صباح', 'مساء'])) {
      return {
        text: 'وعليكم السلام ورحمة الله، أهلاً بك في ارتاح 🌸 كيف أقدر أساعدك؟ اسألني عن الباقات أو الخدمات أو الأسعار أو طريقة الطلب.',
      };
    }
    if (includesAny(q, ['واتساب', 'واتس', 'رقمكم', 'رقم التواصل', 'اتصل', 'تواصل معكم', 'جوالكم'])) {
      return contactReply();
    }
    if (includesAny(q, ['الرياض', 'الدمام', 'المدينه المنوره', 'الطائف', 'ابها', 'الخبر', 'ينبع', 'تبوك'])) {
      return citiesReply();
    }
    if (includesAny(q, ['اطلب', 'احجز', 'حجز', 'طلب', 'كيف اشتري', 'شراء'])) {
      return orderReply();
    }
    if (includesAny(q, ['باقه', 'باقة', 'باقات', 'الباقات'])) {
      return packagesReply();
    }
    if (includesAny(q, ['مدينه', 'مدينة', 'مكه', 'مكة', 'جده', 'جدة', 'تغطون', 'تغطيه', 'وين تخدمون', 'اين تخدمون', 'مناطق'])) {
      return citiesReply();
    }
    if (includesAny(q, ['خدمه', 'خدمة', 'خدمات', 'الخدمات', 'مفتشات', 'جرابات', 'منع التصوير', 'خصوصيه', 'ضيافه', 'وصيفات', 'تنظيم'])) {
      // أسئلة محددة عن خدمة/سياسة قد تجيب عنها الأسئلة الشائعة الفعلية أدق
      return faqReply(q) ?? servicesReply();
    }
    if (includesAny(q, ['سعر', 'اسعار', 'أسعار', 'كم', 'تكلفه', 'تكلفة', 'بكم'])) {
      const pkgLines = activePackages.map((pkg) => `• ${pkg.name}: ${packagePriceLine(pkg)}`);
      return {
        text: pkgLines.length
          ? `أسعار الباقات المفعّلة حالياً:\n${pkgLines.join('\n')}\n\nولمعرفة أسعار الخدمات المنفردة اسألني عن «الخدمات» أو تصفحها من المتجر.`
          : 'لا توجد باقات مفعّلة حالياً. اسألني عن «الخدمات» لعرض الخدمات المفعّلة وأسعارها.',
        links: [
          { label: 'الباقات', to: '/packages' },
          { label: 'الخدمات', to: '/services' },
        ],
      };
    }
    if (includesAny(q, ['دفع', 'كاش', 'تحويل', 'عربون', 'مدى', 'فيزا', 'ابل باي'])) {
      const fromFaq = faqReply(q);
      if (fromFaq) return fromFaq;
      if (settings.cashPaymentPolicy?.trim()) {
        return {
          text: settings.cashPaymentPolicy.trim(),
          links: [{ label: 'الأسئلة الشائعة', to: '/faq' }, ...contactReply().links!],
        };
      }
      return {
        text: 'للتأكد من طرق الدفع المعتمدة حالياً، راجع الأسئلة الشائعة أو تواصل معنا واتساب وسنوضح لك كل التفاصيل قبل تأكيد الطلب.',
        links: [{ label: 'الأسئلة الشائعة', to: '/faq' }, ...contactReply().links!],
      };
    }
    if (includesAny(q, ['الغاء', 'إلغاء', 'استرداد', 'استرجاع'])) {
      if (settings.cancellationPolicy?.trim()) {
        return {
          text: settings.cancellationPolicy.trim(),
          links: [{ label: 'سياسة الإلغاء والاسترداد', to: '/cancellation-policy' }],
        };
      }
      return faqReply(q) ?? {
        text: 'تفاصيل الإلغاء والاسترداد موجودة في صفحة سياسة الإلغاء والاسترداد، ولأي حالة خاصة تواصل معنا واتساب.',
        links: [
          { label: 'سياسة الإلغاء والاسترداد', to: '/cancellation-policy' },
          ...contactReply().links!,
        ],
      };
    }
    if (includesAny(q, ['ساعات', 'دوام', 'متى تفتحون', 'اوقات العمل'])) {
      return settings.workingHours?.trim()
        ? { text: `ساعات عملنا: ${settings.workingHours.trim()}`, links: contactReply().links }
        : contactReply();
    }
    if (includesAny(q, ['شكرا', 'شكراً', 'يعطيك العافيه', 'مشكور'])) {
      return { text: 'العفو، سعدنا بخدمتك 🌸 إذا احتجت أي شيء آخر أنا موجود، أو تواصل معنا واتساب مباشرة.' };
    }

    const fromFaq = faqReply(q);
    if (fromFaq) return fromFaq;

    return {
      text: 'عذراً، ما فهمت سؤالك تماماً. أقدر أساعدك في: الباقات وأسعارها، الخدمات، المدن التي نخدمها (مكة المكرمة وجدة)، وطريقة الطلب. جرّب الأزرار السريعة بالأسفل، أو تواصل معنا واتساب وسنخدمك مباشرة.',
      links: whatsappHref ? [{ label: 'تواصل واتساب', href: whatsappHref }] : [{ label: 'تواصل معنا', to: '/contact' }],
    };
  };

  const ask = (raw: string) => {
    const text = raw.trim();
    if (!text) return;
    const reply = answer(text);
    setMessages((prev) => [
      ...prev,
      { id: nextId.current++, role: 'user', text },
      { id: nextId.current++, role: 'assistant', text: reply.text, links: reply.links },
    ]);
    setInput('');
  };

  const quickBtnClass =
    'px-3 py-1.5 rounded-full bg-[#F4EFF9] border border-[#E5D7F4] text-[#4C2C7A] text-xs font-bold hover:bg-[#E9DFF5] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B3A8C]';

  return (
    <div className="no-print">
      {open && (
        <div
          role="dialog"
          aria-label="مساعد ارتاح الذكي"
          className="fixed bottom-[152px] lg:bottom-24 right-4 sm:right-6 z-50 w-[min(92vw,380px)] max-h-[min(70vh,560px)] flex flex-col bg-white rounded-3xl border border-[#E4D5F5] shadow-[0_16px_48px_rgba(76,44,122,0.28)] overflow-hidden"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-3 bg-gradient-to-l from-[#4C2C7A] via-[#6D4C9E] to-[#5B3A8C] text-white shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-9 h-9 rounded-full bg-white/15 border border-[#D4AF63]/60 flex items-center justify-center shrink-0">
                <Sparkles className="w-5 h-5 text-[#E9CF8F]" aria-hidden="true" />
              </span>
              <div className="leading-tight min-w-0">
                <p className="text-sm font-extrabold">مساعد ارتاح الذكي</p>
                <p className="text-[11px] text-white/80">باقات وخدمات مكة المكرمة وجدة</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="إغلاق المساعد"
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div ref={scrollRef} className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 bg-[#FAF7FE]">
            {messages.map((msg) => (
              <div key={msg.id} className={msg.role === 'user' ? 'flex justify-start' : 'flex justify-end'}>
                <div
                  className={
                    msg.role === 'user'
                      ? 'max-w-[85%] rounded-2xl rounded-bl-md bg-[#6D4C9E] text-white px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line'
                      : 'max-w-[88%] rounded-2xl rounded-br-md bg-white border border-[#E6D9F5] text-[#2B1D42] px-3.5 py-2.5 text-sm leading-relaxed shadow-[0_2px_10px_rgba(91,58,140,0.06)]'
                  }
                >
                  <p className="whitespace-pre-line">{msg.text}</p>
                  {msg.links && msg.links.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {msg.links.map((link) =>
                        link.href ? (
                          <a
                            key={link.label}
                            href={link.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-full bg-[#25D366]/15 border border-[#25D366]/50 text-[#128C4B] text-xs font-bold hover:bg-[#25D366]/25 whitespace-nowrap"
                          >
                            {link.label}
                          </a>
                        ) : (
                          <Link
                            key={link.label}
                            to={link.to || '/'}
                            onClick={() => setOpen(false)}
                            className="px-3 py-1.5 rounded-full bg-[#F4EFF9] border border-[#D4C2EB] text-[#4C2C7A] text-xs font-bold hover:bg-[#E9DFF5] whitespace-nowrap"
                          >
                            {link.label}
                          </Link>
                        )
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="px-3.5 pt-2.5 pb-1.5 bg-white border-t border-[#F0E7FA] shrink-0">
            <div className="flex flex-wrap gap-1.5" aria-label="أزرار سريعة">
              <button type="button" className={quickBtnClass} onClick={() => ask('ما هي الباقات وأسعارها؟')}>
                الباقات
              </button>
              <button type="button" className={quickBtnClass} onClick={() => ask('ما هي الخدمات وأسعارها؟')}>
                الخدمات
              </button>
              <Link
                to="/order"
                onClick={() => setOpen(false)}
                className={`${quickBtnClass} bg-[#6D4C9E] border-[#6D4C9E] text-white hover:bg-[#5B3A8C]`}
              >
                اطلب الآن
              </Link>
              {whatsappHref && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${quickBtnClass} bg-[#25D366]/15 border-[#25D366]/50 text-[#128C4B] hover:bg-[#25D366]/25 inline-flex items-center gap-1`}
                >
                  <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  واتساب
                </a>
              )}
            </div>
          </div>

          <form
            className="px-3.5 pb-3.5 pt-1.5 bg-white flex items-center gap-2 shrink-0"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={300}
              placeholder="اسألني عن باقة أو خدمة أو سعر…"
              aria-label="سؤالك لمساعد ارتاح"
              className="flex-1 min-w-0 rounded-full border border-[#DECFF2] bg-[#FAF7FE] px-4 py-2.5 text-sm text-[#2B1D42] placeholder:text-[#8A77A8] focus:outline-none focus:border-[#6D4C9E]"
            />
            <button
              type="submit"
              aria-label="إرسال السؤال"
              className="w-10 h-10 rounded-full bg-gradient-to-b from-[#6D4C9E] to-[#4C2C7A] text-white flex items-center justify-center shrink-0 hover:opacity-90 disabled:opacity-50"
              disabled={!input.trim()}
            >
              <Send className="w-4.5 h-4.5 -scale-x-100" aria-hidden="true" />
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'إغلاق مساعد ارتاح الذكي' : 'فتح مساعد ارتاح الذكي'}
        className="fixed bottom-[88px] right-4 lg:bottom-6 lg:right-6 z-40 h-12 pl-4 pr-3 rounded-full bg-gradient-to-b from-[#6D4C9E] to-[#4C2C7A] text-white border border-[#D4AF63]/70 shadow-[0_8px_24px_rgba(76,44,122,0.4)] hover:scale-105 transition-transform flex items-center gap-2"
      >
        {open ? (
          <X className="w-5 h-5" aria-hidden="true" />
        ) : (
          <Sparkles className="w-5 h-5 text-[#E9CF8F]" aria-hidden="true" />
        )}
        <span className="text-sm font-extrabold whitespace-nowrap">المساعد الذكي</span>
      </button>
    </div>
  );
};
