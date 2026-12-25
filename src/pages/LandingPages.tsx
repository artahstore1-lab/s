import React, { useEffect, useMemo } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Check, MapPin, MessageCircle, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildWhatsappLink, formatPrice, getPackageBundlePricing } from '../lib/storeApi';
import { CITY_LABELS, type CityCode, type PackageItem, type ServiceItem } from '../types/ertah';

/**
 * صفحات هبوط تسويقية (SEO) لخدمات ارتاح في مكة المكرمة وجدة.
 * المحتوى والأسعار مأخوذة من خدمات المتجر وباقاته المعروفة:
 * جرابات مانعة للتصوير 200 ر.س، سحب الجوالات 300 ر.س، خدمة ساهر 400 ر.س،
 * بقية خدمات الخصوصية 200 ر.س، والباقات 450 / 765 / 1120 ر.س.
 * الأسعار المعروضة في البطاقات تأتي من بيانات المتجر الحية (useApp) متى توفرت،
 * وتُستخدم الأسعار المعروفة أعلاه احتياطياً فقط عند غياب السعر من البيانات.
 */

export interface LandingPageData {
  slug: string;
  path: string;
  city: CityCode;
  title: string;
  description: string;
  heading: string;
  intro: string;
  bullets: string[];
  serviceKeywords: string[];
}

type LandingTopic = 'no-photography-weddings' | 'hall-phone-inspectors' | 'privacy-pouches';

interface TopicContent {
  slugSuffix: LandingTopic;
  /** سعر الخدمة الأساسية للموضوع (ر.س) كما هو معروف في المتجر. */
  basePrice: number;
  title: (cityLabel: string) => string;
  description: (cityLabel: string) => string;
  heading: (cityLabel: string) => string;
  intro: (cityLabel: string) => string;
  bullets: (cityLabel: string) => string[];
  serviceKeywords: string[];
  faqs: (cityLabel: string) => { question: string; answer: string }[];
}

const bookingFaq = (cityLabel: string) => ({
  question: `كيف أحجز خدمة ارتاح في ${cityLabel}؟`,
  answer:
    'يمكنك إرسال طلبك من صفحة الطلب في المتجر واختيار المدينة والخدمة أو الباقة وتفاصيل المناسبة. تخضع جميع الطلبات لمراجعة الإدارة والتحقق من توفر الطاقم والموعد قبل التأكيد النهائي.',
});

const paymentFaq = {
  question: 'ما هي طرق الدفع المتاحة في متجر ارتاح؟',
  answer:
    'الدفع النقدي (كاش) عند تقديم الخدمة أو حسب الاتفاق مع الإدارة، أو التحويل البنكي مع رفع صورة إيصال التحويل لمراجعته واعتماده من الإدارة.',
};

const TOPICS: TopicContent[] = [
  {
    slugSuffix: 'no-photography-weddings',
    basePrice: 200,
    title: (city) => `منع التصوير في الأعراس في ${city} | ارتاح ERTAH`,
    description: (city) =>
      `خدمات منع التصوير وحماية الخصوصية في أعراس ${city} من ارتاح: جرابات مانعة للتصوير بـ200 ر.س، سحب الجوالات بـ300 ر.س، خدمة ساهر بـ400 ر.س، ومفتشات جوالات بـ200 ر.س، وباقات بـ450 و765 و1120 ر.س.`,
    heading: (city) => `منع التصوير في الأعراس في ${city}`,
    intro: (city) =>
      `إذا كانت خصوصية العروس والمدعوات أولوية في حفل زفافك في ${city}، تجمع ارتاح لك أكثر من وسيلة لتنظيم منع التصوير داخل القاعة: جرابات مانعة للتصوير تبقي الجوال مع صاحبته، أو سحب الجوالات عند البوابة وحفظها في صناديق مرقمة، أو مفتشات جوالات يتابعن الالتزام داخل القاعة، وخدمة ساهر المخصصة لتكثيف الرقابة خلال زفة العروس. يمكنك طلب كل خدمة منفردة، أو اختيار باقة تجمع عدة خدمات بأسعار مخفضة داخل الباقة.`,
    bullets: () => [
      'جرابات مانعة للتصوير بـ200 ر.س للمناسبة: يبقى الجوال مع الضيفة داخل جراب مغلق يُفتح عند المغادرة عبر المفتشة.',
      'سحب الجوالات بـ300 ر.س للمناسبة: استلام عند البوابة وحفظ في صناديق مرقمة مع بطاقة رقم لكل ضيفة لاسترجاع منظم.',
      'خدمة ساهر بـ400 ر.س للمناسبة: تواجد مكثف في القاعة وممر الزفة ومنصة العروس خلال لحظة الزفة وحتى مغادرة العروس.',
      'مفتشات جوالات الحفلات ومفتشات عند الباب بـ200 ر.س: استقبال عند بوابات القاعة ومتابعة هادئة للالتزام بسياسة منع التصوير داخلها.',
      'استكرات للجوالات المصرحة بـ200 ر.س: تغطية لعدسات الكاميرا للأجهزة المصرح بدخولها دون ترك أثر لاصق.',
      'باقات تجمع الخدمات بأسعار مخفضة داخل الباقة: الأساسية بـ450 ر.س، والذهبية بـ765 ر.س، والملكية VIP بـ1120 ر.س.',
    ],
    serviceKeywords: [
      'privacy-pouches',
      'phone-collection',
      'zaffa-support',
      'hall-phone-inspectors',
      'door-inspectors',
      'authorized-stickers',
      'جرابات',
      'سحب',
      'ساهر',
      'مفتشات',
      'استكرات',
    ],
    faqs: (city) => [
      {
        question: `كم تكلفة منع التصوير في عرس في ${city}؟`,
        answer:
          'تعتمد التكلفة على الخدمات المختارة: الجرابات المانعة للتصوير 200 ر.س، وسحب الجوالات 300 ر.س، وخدمة ساهر 400 ر.س، وبقية خدمات الخصوصية مثل المفتشات والاستكرات 200 ر.س. وتتوفر باقات تجمع عدة خدمات بأسعار مخفضة داخل الباقة: الأساسية 450 ر.س، والذهبية 765 ر.س، والملكية VIP 1120 ر.س.',
      },
      {
        question: 'ما الفرق بين الجرابات المانعة للتصوير وسحب الجوالات؟',
        answer:
          'مع الجرابات يبقى الجوال مع الضيفة داخل جراب مغلق يمنع فتح الكاميرا ويُفتح عند المغادرة عبر المفتشة. أما سحب الجوالات فيعني استلام الجوالات عند البوابة وحفظها في صناديق مرقمة مع تسليم بطاقة رقم لكل ضيفة لاسترجاعها عند الخروج.',
      },
      bookingFaq(city),
      paymentFaq,
    ],
  },
  {
    slugSuffix: 'hall-phone-inspectors',
    basePrice: 200,
    title: (city) => `مفتشات جوالات الحفلات في ${city} | ارتاح ERTAH`,
    description: (city) =>
      `مفتشات جوالات الحفلات في ${city} من ارتاح بـ200 ر.س: متابعة الالتزام بمنع التصوير داخل القاعة ومحيط الكوشة والممرات، مع مفتشات عند الباب وجهاز تفتيش، وباقات خصوصية بـ450 و765 و1120 ر.س.`,
    heading: (city) => `مفتشات جوالات الحفلات في ${city}`,
    intro: (city) =>
      `مفتشات جوالات الحفلات من ارتاح يتواجدن داخل قاعات الأعراس والمناسبات في ${city} لمتابعة الالتزام بسياسة منع التصوير طوال ساعات الحفل، بمراقبة هادئة وتنبيه لبق عند أي محاولة تصوير، مع تغطية محيط الكوشة والممرات الرئيسية. ويمكن الجمع بينهن وبين مفتشات عند الباب لتنظيم دخول الضيوف عند بوابات القاعة، أو جهاز التفتيش للكشف عن الجوالات والكاميرات دون ملامسة الضيوف. سعر خدمة مفتشات جوالات الحفلات 200 ر.س، وتتوفر أيضاً ضمن باقات ارتاح التي تجمع عدة خدمات بأسعار مخفضة داخل الباقة.`,
    bullets: () => [
      'متابعة داخل القاعة للالتزام بسياسة منع التصوير طوال ساعات الحفل بسعر 200 ر.س.',
      'مراقبة احترافية هادئة دون إفساد أجواء الفرح، وتنبيه لبق وحازم عند أي محاولة تصوير.',
      'تغطية محيط الكوشة والممرات الرئيسية داخل القاعة.',
      'إمكانية إضافة مفتشات عند الباب بـ200 ر.س لتنظيم دخول الضيوف عند بوابات القاعة بلباقة.',
      'إمكانية إضافة جهاز التفتيش بـ200 ر.س للكشف عن الجوالات والكاميرات المخفية دون ملامسة الضيوف.',
      'تتوفر الخدمة ضمن باقات ارتاح: الأساسية بـ450 ر.س، والذهبية بـ765 ر.س، والملكية VIP بـ1120 ر.س.',
    ],
    serviceKeywords: [
      'hall-phone-inspectors',
      'door-inspectors',
      'inspection-device',
      'مفتشات جوالات',
      'مفتشات عند الباب',
      'جهاز التفتيش',
    ],
    faqs: (city) => [
      {
        question: `كم سعر مفتشات جوالات الحفلات في ${city}؟`,
        answer:
          'سعر خدمة مفتشات جوالات الحفلات 200 ر.س، وهو نفس سعر مفتشات عند الباب وجهاز التفتيش. ويمكن طلب الخدمة منفردة من صفحة الطلب، أو ضمن باقات ارتاح (الأساسية 450 ر.س، والذهبية 765 ر.س، والملكية VIP 1120 ر.س) حيث تكون أسعار الخدمات داخل الباقة مخفضة عن أسعارها منفردة.',
      },
      {
        question: 'أين تتواجد مفتشات الجوالات أثناء الحفل؟',
        answer:
          'يتواجدن داخل القاعة لمتابعة الالتزام بمنع التصوير، مع تغطية محيط الكوشة والممرات الرئيسية، وبتنسيق مع مشرفة القاعة وأهل العروس.',
      },
      bookingFaq(city),
      paymentFaq,
    ],
  },
  {
    slugSuffix: 'privacy-pouches',
    basePrice: 200,
    title: (city) => `جرابات مانعة للتصوير في ${city} | ارتاح ERTAH`,
    description: (city) =>
      `جرابات مانعة للتصوير لحفلات وأعراس ${city} من ارتاح بـ200 ر.س للمناسبة: يبقى الجوال مع الضيفة داخل جراب مغلق يمنع فتح الكاميرا ويُفتح عند المغادرة، مع خيارات سحب الجوالات بـ300 ر.س وباقات بـ450 و765 و1120 ر.س.`,
    heading: (city) => `جرابات مانعة للتصوير في ${city}`,
    intro: (city) =>
      `الجرابات المانعة للتصوير من ارتاح خيار عملي لحفلات الزفاف والمناسبات النسائية في ${city}: تُحفظ جوالات المدعوات داخل جرابات مخصصة تمنع فتح الكاميرا أو التصوير داخل القاعة، مع بقاء الجوال مع صاحبته طوال الحفل بدلاً من تسليمه عند البوابة. الجراب بإغلاق محكم يُفتح عند المغادرة عبر المفتشة، وتصميمه يحمي الجوال من الخدوش ويناسب مقاسات الهواتف الذكية. سعر الخدمة 200 ر.س للمناسبة، ويمكن طلبها منفردة أو ضمن باقات ارتاح مع خدمات خصوصية أخرى.`,
    bullets: () => [
      'سعر الخدمة 200 ر.س للمناسبة، ويبقى الجوال مع الضيفة طوال الحفل داخل الجراب.',
      'إغلاق محكم يمنع فتح الكاميرا داخل القاعة، ويُفتح عند المغادرة عبر المفتشة.',
      'تصميم أنيق يحمي الجوال من الخدوش ويناسب مقاسات الهواتف الذكية.',
      'بديل آخر هو سحب الجوالات بـ300 ر.س: حفظ في صناديق مرقمة مع بطاقة رقم لكل ضيفة.',
      'للأجهزة المصرح بدخولها تتوفر استكرات تغطية عدسات الكاميرا بـ200 ر.س دون ترك أثر لاصق.',
      'تتوفر الجرابات ضمن باقات ارتاح: الأساسية بـ450 ر.س، والذهبية بـ765 ر.س، والملكية VIP بـ1120 ر.س.',
    ],
    serviceKeywords: [
      'privacy-pouches',
      'authorized-stickers',
      'phone-collection',
      'جرابات',
      'استكرات',
      'سحب',
    ],
    faqs: (city) => [
      {
        question: `كم سعر الجرابات المانعة للتصوير في ${city}؟`,
        answer:
          'سعر خدمة الجرابات المانعة للتصوير 200 ر.س للمناسبة. ويمكن طلبها منفردة من صفحة الطلب، أو ضمن باقات ارتاح (الأساسية 450 ر.س، والذهبية 765 ر.س، والملكية VIP 1120 ر.س) حيث تكون أسعار الخدمات داخل الباقة مخفضة عن أسعارها منفردة.',
      },
      {
        question: 'هل يبقى الجوال مع الضيفة عند استخدام الجرابات؟',
        answer:
          'نعم، يبقى الجوال مع صاحبته داخل جراب مغلق يمنع فتح الكاميرا أو التصوير داخل القاعة، ويُفتح الجراب عند المغادرة عبر المفتشة.',
      },
      bookingFaq(city),
      paymentFaq,
    ],
  },
];

function buildLandingPages(): LandingPageData[] {
  const cities: CityCode[] = ['makkah', 'jeddah'];
  return cities.flatMap((city) =>
    TOPICS.map((topic) => {
      const cityLabel = CITY_LABELS[city];
      const slug = `${city}-${topic.slugSuffix}`;
      return {
        slug,
        path: `/${slug}`,
        city,
        title: topic.title(cityLabel),
        description: topic.description(cityLabel),
        heading: topic.heading(cityLabel),
        intro: topic.intro(cityLabel),
        bullets: topic.bullets(cityLabel),
        serviceKeywords: topic.serviceKeywords,
      };
    })
  );
}

export const LANDING_PAGES: LandingPageData[] = buildLandingPages();

/** أسعار معروفة احتياطية عند غياب السعر من بيانات المتجر الحية. */
const KNOWN_SERVICE_PRICES: Record<string, number> = {
  'privacy-pouches': 200,
  'phone-collection': 300,
  'zaffa-support': 400,
  'door-inspectors': 200,
  'hall-phone-inspectors': 200,
  'inspection-device': 200,
  'authorized-stickers': 200,
  'qr-service': 200,
};

const KNOWN_PACKAGE_PRICES: Record<string, number> = {
  basic: 450,
  gold: 765,
  vip: 1120,
};

function topicForPage(page: LandingPageData): TopicContent {
  return TOPICS.find((topic) => page.slug.endsWith(topic.slugSuffix)) ?? TOPICS[0];
}

function serviceMatchesKeywords(service: ServiceItem, keywords: string[]): boolean {
  const haystack = `${service.slug} ${service.name}`.toLowerCase();
  return keywords.some((keyword) => haystack.includes(keyword.toLowerCase()));
}

function serviceDisplayPrice(service: ServiceItem): number | null {
  if (service.price !== null && service.price !== undefined) return service.price;
  return KNOWN_SERVICE_PRICES[service.slug] ?? null;
}

export interface LandingPageProps {
  /** الصفحة المطلوب عرضها؛ عند غيابها تُستنتج من slug أو من مسار الرابط الحالي. */
  page?: LandingPageData;
  slug?: string;
}

export const LandingPage: React.FC<LandingPageProps> = ({ page: pageProp, slug }) => {
  const { packages, packageServices, services, settings } = useApp();
  const { pathname } = useLocation();

  const page =
    pageProp ??
    LANDING_PAGES.find((item) => item.slug === slug) ??
    LANDING_PAGES.find((item) => item.path === pathname) ??
    LANDING_PAGES[0];

  const cityLabel = CITY_LABELS[page.city];
  const topic = topicForPage(page);
  const faqs = useMemo(() => topic.faqs(cityLabel), [topic, cityLabel]);

  const relatedServices = useMemo(() => {
    const inCity = services.filter(
      (service) => !service.cities?.length || service.cities.includes(page.city)
    );
    const matched = inCity.filter((service) =>
      serviceMatchesKeywords(service, page.serviceKeywords)
    );
    const pool = matched.length > 0 ? matched : inCity.filter((s) => s.category === 'privacy');
    return [...pool]
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .slice(0, 6);
  }, [services, page]);

  const relatedPackages = useMemo(() => {
    const inCity = packages.filter(
      (pkg) => !pkg.cities?.length || pkg.cities.includes(page.city)
    );
    const pool = inCity.length > 0 ? inCity : packages;
    return [...pool].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)).slice(0, 3);
  }, [packages, page]);

  const packageDisplayPrice = (pkg: PackageItem): number | null => {
    const pricing = getPackageBundlePricing(pkg, packageServices, services);
    if (pricing.bundleTotal !== null && pricing.bundleTotal > 0) return pricing.bundleTotal;
    if (pkg.price !== null && pkg.price !== undefined && pkg.price > 0) return pkg.price;
    return KNOWN_PACKAGE_PRICES[pkg.tier] ?? null;
  };

  const sameCityPages = LANDING_PAGES.filter(
    (item) => item.city === page.city && item.slug !== page.slug
  );
  const otherCityPage = LANDING_PAGES.find(
    (item) => item.city !== page.city && item.slug.endsWith(topic.slugSuffix)
  );

  // عنوان الصفحة ووصفها وبيانات JSON-LD المنظمة (Service + FAQPage).
  useEffect(() => {
    document.title = page.title;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    meta.content = page.description;

    const storeName = settings.storeNameAr || 'ارتاح';
    const pageUrl = `${window.location.origin}${page.path}`;
    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Service',
          name: page.heading,
          description: page.description,
          serviceType: page.heading,
          url: pageUrl,
          provider: {
            '@type': 'Organization',
            name: storeName,
            url: window.location.origin,
          },
          areaServed: {
            '@type': 'City',
            name: cityLabel,
          },
          offers:
            topic.slugSuffix === 'no-photography-weddings'
              ? {
                  '@type': 'AggregateOffer',
                  priceCurrency: 'SAR',
                  lowPrice: 200,
                  highPrice: 1120,
                }
              : {
                  '@type': 'Offer',
                  priceCurrency: 'SAR',
                  price: topic.basePrice,
                },
        },
        {
          '@type': 'FAQPage',
          mainEntity: faqs.map((faq) => ({
            '@type': 'Question',
            name: faq.question,
            acceptedAnswer: {
              '@type': 'Answer',
              text: faq.answer,
            },
          })),
        },
      ],
    };

    const scriptId = `ertah-landing-jsonld-${page.slug}`;
    document.getElementById(scriptId)?.remove();
    const script = document.createElement('script');
    script.id = scriptId;
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify(jsonLd);
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [page, cityLabel, topic, faqs, settings.storeNameAr]);

  const whatsappHref = settings.whatsapp
    ? buildWhatsappLink(
        settings.whatsapp,
        `السلام عليكم، أرغب بالاستفسار عن خدمة "${page.heading}" من ارتاح.`
      )
    : null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-12">
      {/* مقدمة الصفحة */}
      <section className="bg-white rounded-3xl border border-[#E9DFF5] p-8 sm:p-10 space-y-6">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#6D4C9E]">
          <ShieldCheck className="w-4 h-4 text-[#C49A45]" />
          <span>{settings.storeNameAr || 'ارتاح'} · خدمات الخصوصية ومنع التصوير</span>
          <span className="inline-flex items-center gap-1 text-[#5A4E6E]">
            <MapPin className="w-3.5 h-3.5" />
            {cityLabel}
          </span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold text-[#1E162B] leading-snug">
          {page.heading}
        </h1>
        <p className="text-base text-[#4A3E5C] leading-loose">{page.intro}</p>
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {page.bullets.map((bullet) => (
            <li
              key={bullet}
              className="flex items-start gap-2.5 rounded-2xl bg-[#F4EFF9]/70 border border-[#E9DFF5] p-4 text-sm text-[#1E162B] leading-relaxed"
            >
              <Check className="w-4 h-4 mt-0.5 shrink-0 text-[#6D4C9E]" />
              <span>{bullet}</span>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link
            to="/order"
            className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C] inline-flex items-center gap-2"
          >
            اطلب الخدمة الآن
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <Link
            to="/packages"
            className="px-5 py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9]"
          >
            تصفح الباقات
          </Link>
          <Link
            to="/services"
            className="px-5 py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9]"
          >
            كل الخدمات
          </Link>
          {whatsappHref && (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="px-5 py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9] inline-flex items-center gap-2"
            >
              <MessageCircle className="w-4 h-4 text-[#6D4C9E]" />
              استفسر عبر واتساب
            </a>
          )}
        </div>
        {settings.workingHours && (
          <p className="text-xs text-[#5A4E6E]">أوقات العمل: {settings.workingHours}</p>
        )}
      </section>

      {/* خدمات ذات صلة بأسعارها الفعلية */}
      {relatedServices.length > 0 && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-2xl font-bold text-[#1E162B]">
              خدمات ذات صلة في {cityLabel}
            </h2>
            <Link to="/services" className="text-sm font-semibold text-[#6D4C9E] hover:underline">
              عرض كل الخدمات
            </Link>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {relatedServices.map((service) => {
              const price = serviceDisplayPrice(service);
              return (
                <article
                  key={service.id}
                  className="bg-white rounded-3xl border border-[#E9DFF5] p-6 flex flex-col gap-3"
                >
                  <h3 className="text-lg font-bold text-[#1E162B]">{service.name}</h3>
                  <p className="text-sm text-[#5A4E6E] leading-relaxed flex-1">
                    {service.description}
                  </p>
                  <p className="text-base font-extrabold text-[#4C2C7A] tabular-nums">
                    {price !== null ? formatPrice(price) : 'تواصل معنا لمعرفة السعر'}
                    {price !== null && service.unitLabel && (
                      <span className="text-xs font-semibold text-[#5A4E6E]">
                        {' '}
                        / {service.unitLabel}
                      </span>
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      to={`/order?service=${encodeURIComponent(service.id)}`}
                      className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
                    >
                      اطلب الخدمة
                    </Link>
                    <Link
                      to={`/services/${service.id}`}
                      className="px-4 py-2 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9]"
                    >
                      التفاصيل
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* باقات ذات صلة بأسعارها الفعلية */}
      {relatedPackages.length > 0 && (
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-2xl font-bold text-[#1E162B]">باقات ارتاح في {cityLabel}</h2>
            <Link to="/packages" className="text-sm font-semibold text-[#6D4C9E] hover:underline">
              عرض كل الباقات
            </Link>
          </div>
          <p className="text-sm text-[#5A4E6E] leading-relaxed">
            كل باقة مجموعة من خدمات الخصوصية نفسها بأسعار مخفضة داخل الباقة عن أسعارها منفردة،
            وسعر الباقة هو مجموع أسعار خدماتها المخفضة.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {relatedPackages.map((pkg) => {
              const price = packageDisplayPrice(pkg);
              return (
                <article
                  key={pkg.id}
                  className="bg-gradient-to-b from-[#FAF7FE] via-[#F3EBFC] to-[#E8DAF7] rounded-3xl border border-[#E0D0F2] p-6 flex flex-col gap-3"
                >
                  <h3 className="text-lg font-bold text-[#2B1D42]">{pkg.name}</h3>
                  {(pkg.subtitle || pkg.description) && (
                    <p className="text-sm text-[#5A4875] leading-relaxed flex-1">
                      {pkg.subtitle || pkg.description}
                    </p>
                  )}
                  {pkg.features && pkg.features.length > 0 && (
                    <ul className="space-y-1.5">
                      {pkg.features.slice(0, 4).map((feature) => (
                        <li
                          key={feature}
                          className="flex items-start gap-2 text-xs text-[#2B1D42] leading-relaxed"
                        >
                          <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#6D4C9E]" />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-base font-extrabold text-[#4C2C7A] tabular-nums">
                    {price !== null ? formatPrice(price) : 'تواصل معنا لمعرفة التفاصيل'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Link
                      to={`/order?package=${encodeURIComponent(pkg.id)}`}
                      className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
                    >
                      اطلب الباقة
                    </Link>
                    <Link
                      to={`/packages/${pkg.id}`}
                      className="px-4 py-2 rounded-xl border border-[#D4C2EB] bg-white/60 text-[#1E162B] text-sm font-semibold hover:bg-white"
                    >
                      تفاصيل الباقة
                    </Link>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* الأسئلة الشائعة (نفس محتوى FAQPage في JSON-LD) */}
      <section className="space-y-5">
        <h2 className="text-2xl font-bold text-[#1E162B]">أسئلة شائعة</h2>
        <div className="space-y-3">
          {faqs.map((faq) => (
            <div
              key={faq.question}
              className="bg-white rounded-2xl border border-[#E9DFF5] p-5 space-y-2"
            >
              <h3 className="text-base font-bold text-[#1E162B]">{faq.question}</h3>
              <p className="text-sm text-[#5A4E6E] leading-relaxed">{faq.answer}</p>
            </div>
          ))}
        </div>
      </section>

      {/* روابط داخلية لبقية صفحات المدينة */}
      <section className="bg-[#F4EFF9]/70 rounded-3xl border border-[#E9DFF5] p-6 sm:p-8 space-y-4">
        <h2 className="text-xl font-bold text-[#1E162B]">
          خدمات خصوصية أخرى في {cityLabel}
        </h2>
        <div className="flex flex-wrap gap-3">
          {sameCityPages.map((item) => (
            <Link
              key={item.slug}
              to={item.path}
              className="px-4 py-2.5 rounded-xl bg-white border border-[#D4C2EB] text-sm font-semibold text-[#1E162B] hover:bg-[#F4EFF9] inline-flex items-center gap-2"
            >
              {item.heading}
              <ArrowLeft className="w-4 h-4 text-[#6D4C9E]" />
            </Link>
          ))}
          {otherCityPage && (
            <Link
              to={otherCityPage.path}
              className="px-4 py-2.5 rounded-xl bg-white border border-[#D4C2EB] text-sm font-semibold text-[#1E162B] hover:bg-[#F4EFF9] inline-flex items-center gap-2"
            >
              {otherCityPage.heading}
              <ArrowLeft className="w-4 h-4 text-[#6D4C9E]" />
            </Link>
          )}
        </div>
        <p className="text-sm text-[#5A4E6E]">
          جاهزة للطلب؟{' '}
          <Link to="/order" className="font-semibold text-[#6D4C9E] hover:underline">
            أرسلي طلبك من صفحة الطلب
          </Link>{' '}
          وسيخضع لمراجعة الإدارة والتحقق من توفر الطاقم والموعد قبل التأكيد النهائي.
        </p>
      </section>
    </div>
  );
};
