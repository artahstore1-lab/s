import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Crown,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FileUp,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { rowsToCsv } from '../../lib/adminOps';
import {
  adminDeletePackage,
  adminDeleteService,
  adminSavePackage,
  adminSavePackageServices,
  adminSaveService,
  formatPrice,
  generateId,
  getPackageBundlePricing,
  uploadCatalogMedia,
} from '../../lib/storeApi';
import {
  CITY_LABELS,
  PRICING_TYPE_LABELS,
  type CityCode,
  type DepositMode,
  type PackageItem,
  type PackageTier,
  type PricingType,
  type ServiceCategory,
  type ServiceItem,
} from '../../types/ertah';

interface DraftPackageService {
  id: string;
  serviceId: string;
  quantity: number;
  bundleUnitPrice: number | null;
  note: string;
}

/* ------------------------------------------------------------------ */
/* CSV export / template / import (admin only, parsed in the browser)  */
/*                                                                     */
/* Exports use rowsToCsv from adminOps: UTF-8 BOM (so Excel renders   */
/* Arabic correctly) and OWASP formula-injection neutralization for    */
/* cells starting with =, +, - or @. The same machine-readable column  */
/* names are used for export, the template and import, so an exported  */
/* file can be edited in Excel and re-imported. Import is services-    */
/* only; packages are export-only because their price is computed      */
/* from linked services.                                               */
/* ------------------------------------------------------------------ */

const SERVICE_CSV_COLUMNS = [
  'id',
  'slug',
  'name',
  'category',
  'description',
  'details',
  'pricingType',
  'unitLabel',
  'price',
  'allowQuantity',
  'maxQuantity',
  'cities',
  'isActive',
  'sortOrder',
  'imageUrl',
  'depositMode',
  'depositValue',
  'requiresSchedule',
  'requiresHall',
  'requiresGuestInfo',
] as const;

type ServiceCsvColumn = (typeof SERVICE_CSV_COLUMNS)[number];

const PACKAGE_CSV_COLUMNS = [
  'id',
  'slug',
  'name',
  'subtitle',
  'description',
  'tier',
  'price',
  'bundleDiscountPercent',
  'isActive',
  'isVisible',
  'isMostPopular',
  'duration',
  'cities',
  'features',
  'deliverables',
  'serviceIds',
  'depositMode',
  'depositValue',
  'requiresSchedule',
  'requiresHall',
  'requiresGuestInfo',
  'sortOrder',
  'imageUrl',
] as const;

const MAX_IMPORT_ROWS = 200;
const MAX_IMPORT_FILE_BYTES = 512 * 1024;

function downloadCsv(filename: string, csv: string) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

function exportServicesCsv(services: ServiceItem[]) {
  const csv = rowsToCsv(
    services,
    SERVICE_CSV_COLUMNS.map((col) => ({
      label: col,
      value: (svc: ServiceItem) => {
        if (col === 'details') return (svc.details || []).join('|');
        if (col === 'cities') return (svc.cities || []).join('|');
        return svc[col as keyof ServiceItem] ?? '';
      },
    })),
    { includeBom: true }
  );
  downloadCsv(`ertah-services-${todayStamp()}.csv`, csv);
}

function exportPackagesCsv(
  packages: PackageItem[],
  packageServices: Parameters<typeof getPackageBundlePricing>[1],
  services: ServiceItem[]
) {
  const csv = rowsToCsv(
    packages,
    PACKAGE_CSV_COLUMNS.map((col) => ({
      label: col,
      value: (pkg: PackageItem) => {
        if (col === 'price') {
          return getPackageBundlePricing(pkg, packageServices, services).bundleTotal ?? pkg.price ?? '';
        }
        if (col === 'cities') return (pkg.cities || []).join('|');
        if (col === 'features') return (pkg.features || []).join('|');
        if (col === 'deliverables') return (pkg.deliverables || []).join('|');
        if (col === 'serviceIds') return (pkg.serviceIds || []).join('|');
        return pkg[col as keyof PackageItem] ?? '';
      },
    })),
    { includeBom: true }
  );
  downloadCsv(`ertah-packages-${todayStamp()}.csv`, csv);
}

function downloadServiceCsvTemplate() {
  const example: Record<ServiceCsvColumn, string | number | boolean> = {
    id: '',
    slug: 'example-service',
    name: 'مثال: اسم الخدمة — احذفي هذا الصف أو عدّليه قبل الاستيراد',
    category: 'privacy',
    description: 'وصف الخدمة كما يظهر للعميلة',
    details: 'نقطة أولى|نقطة ثانية',
    pricingType: 'fixed',
    unitLabel: 'للمناسبة',
    price: '',
    allowQuantity: false,
    maxQuantity: 10,
    cities: 'makkah|jeddah',
    isActive: false,
    sortOrder: 99,
    imageUrl: '',
    depositMode: 'inherit',
    depositValue: '',
    requiresSchedule: true,
    requiresHall: true,
    requiresGuestInfo: false,
  };
  const csv = rowsToCsv(
    [example],
    SERVICE_CSV_COLUMNS.map((col) => ({ label: col, value: (row: typeof example) => row[col] })),
    { includeBom: true }
  );
  downloadCsv('ertah-services-template.csv', csv);
}

interface ServiceImportRow {
  rowNumber: number;
  action: 'create' | 'update';
  service: Omit<ServiceItem, 'createdAt' | 'updatedAt'>;
  warnings: string[];
}

interface ServiceImportPreview {
  fileName: string;
  rows: ServiceImportRow[];
  errors: string[];
}

/** Minimal RFC 4180 parser: quoted fields, escaped quotes, CRLF/LF, embedded newlines. */
function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === '') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (inQuotes) throw new Error('الملف يحتوي على علامة اقتباس غير مغلقة؛ تأكدي من سلامة ملف CSV.');
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/٫/g, '.')
    .replace(/٬/g, '');
}

/** Parses a money/number cell; returns null for empty, NaN for invalid. */
function parseNumberCell(raw: string): number | null {
  let text = normalizeDigits(raw.trim()).replace(/(ر\.س|ريال|SAR)/gi, '').trim();
  if (text === '') return null;
  if (/^\d+,\d{1,2}$/.test(text)) text = text.replace(',', '.');
  else text = text.replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(text)) return Number.NaN;
  return Number(text);
}

/** true/false for recognized values, null for empty, undefined for invalid. */
function parseBooleanCell(raw: string): boolean | null | undefined {
  const text = raw.trim().toLowerCase();
  if (text === '') return null;
  if (['true', '1', 'yes', 'نعم', 'مفعلة', 'مفعّل', 'مفعل'].includes(text)) return true;
  if (['false', '0', 'no', 'لا', 'موقوفة', 'موقوف'].includes(text)) return false;
  return undefined;
}

const CATEGORY_ALIASES: Record<string, ServiceCategory> = {
  privacy: 'privacy',
  الخصوصية: 'privacy',
  'خدمات الخصوصية': 'privacy',
  hospitality: 'hospitality',
  'تنظيم المناسبات والوصيفات': 'hospitality',
  'تنظيم المناسبات': 'hospitality',
};

const PRICING_TYPE_ALIASES: Record<string, PricingType> = {
  fixed: 'fixed',
  'سعر ثابت للمناسبة': 'fixed',
  per_unit: 'per_unit',
  'لكل وحدة / موظفة': 'per_unit',
  starting_from: 'starting_from',
  'يبدأ من': 'starting_from',
};

const CITY_ALIASES: Record<string, CityCode> = {
  makkah: 'makkah',
  مكة: 'makkah',
  'مكة المكرمة': 'makkah',
  jeddah: 'jeddah',
  جدة: 'jeddah',
};

const DEPOSIT_MODE_ALIASES: Record<string, DepositMode> = {
  inherit: 'inherit',
  disabled: 'disabled',
  percentage: 'percentage',
  fixed: 'fixed',
};

const ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;

/**
 * Validates an import file against the current catalog and builds the
 * preview. Nothing is saved here. A row whose id or slug matches an
 * existing service updates that service (keeping its id/slug); it never
 * creates a duplicate. Empty cells keep the existing value on update and
 * fall back to safe defaults (inactive, no price) on create.
 */
function buildServiceImportPreview(
  fileName: string,
  text: string,
  services: ServiceItem[]
): ServiceImportPreview {
  const errors: string[] = [];
  let rawRows: string[][];
  try {
    rawRows = parseCsvText(text);
  } catch (err) {
    return { fileName, rows: [], errors: [err instanceof Error ? err.message : 'تعذر قراءة الملف.'] };
  }
  const nonEmpty = rawRows
    .map((cells, idx) => ({ cells, rowNumber: idx + 1 }))
    .filter(({ cells }) => cells.some((c) => c.trim() !== ''));
  if (nonEmpty.length === 0) {
    return { fileName, rows: [], errors: ['الملف فارغ.'] };
  }

  const headerByLower = new Map<string, ServiceCsvColumn>(
    SERVICE_CSV_COLUMNS.map((col) => [col.toLowerCase(), col])
  );
  const headerCells = nonEmpty[0].cells.map((c) => c.trim());
  const columns: (ServiceCsvColumn | null)[] = [];
  const seenColumns = new Set<string>();
  for (const header of headerCells) {
    const col = headerByLower.get(header.toLowerCase()) ?? null;
    if (!col) errors.push(`عمود غير معروف: «${header}». لا تغيّري أسماء الأعمدة في القالب.`);
    else if (seenColumns.has(col)) errors.push(`عمود مكرر: «${header}».`);
    else seenColumns.add(col);
    columns.push(col);
  }
  for (const required of ['name', 'description'] as const) {
    if (!seenColumns.has(required)) errors.push(`العمود الإلزامي «${required}» غير موجود.`);
  }
  if (errors.length > 0) return { fileName, rows: [], errors };

  const dataRows = nonEmpty.slice(1);
  if (dataRows.length === 0) {
    return { fileName, rows: [], errors: ['لا توجد صفوف بيانات بعد صف العناوين.'] };
  }
  if (dataRows.length > MAX_IMPORT_ROWS) {
    return {
      fileName,
      rows: [],
      errors: [`عدد الصفوف ${dataRows.length} يتجاوز الحد الأقصى ${MAX_IMPORT_ROWS} صف في الاستيراد الواحد.`],
    };
  }

  const byId = new Map(services.map((s) => [s.id, s]));
  const bySlug = new Map(services.map((s) => [s.slug, s]));
  const seenIds = new Map<string, number>();
  const seenSlugs = new Map<string, number>();
  const rows: ServiceImportRow[] = [];

  for (const { cells, rowNumber } of dataRows) {
    const rowErrors: string[] = [];
    const warnings: string[] = [];
    const fail = (msg: string) => rowErrors.push(`الصف ${rowNumber}: ${msg}`);
    if (cells.length !== columns.length) {
      fail(`عدد الخلايا (${cells.length}) لا يطابق عدد الأعمدة (${columns.length}).`);
      errors.push(...rowErrors);
      continue;
    }
    const cell = (col: ServiceCsvColumn): string => {
      const idx = columns.indexOf(col);
      if (idx === -1) return '';
      // Undo the leading apostrophe our own export adds before = + - @.
      return cells[idx].trim().replace(/^'(?=[=+\-@])/, '');
    };

    const providedId = cell('id');
    const providedSlug = cell('slug');
    if (providedId && !ID_PATTERN.test(providedId)) fail('قيمة id غير صالحة (حروف وأرقام و- و_ فقط).');
    if (providedSlug && !ID_PATTERN.test(providedSlug)) fail('قيمة slug غير صالحة (حروف وأرقام و- و_ فقط).');
    if (providedId) {
      const prev = seenIds.get(providedId);
      if (prev) fail(`id مكرر داخل الملف (ظهر أيضاً في الصف ${prev}).`);
      else seenIds.set(providedId, rowNumber);
    }
    if (providedSlug) {
      const prev = seenSlugs.get(providedSlug);
      if (prev) fail(`slug مكرر داخل الملف (ظهر أيضاً في الصف ${prev}).`);
      else seenSlugs.set(providedSlug, rowNumber);
    }

    const matchById = providedId ? byId.get(providedId) : undefined;
    const matchBySlug = providedSlug ? bySlug.get(providedSlug) : undefined;
    if (matchById && matchBySlug && matchById.id !== matchBySlug.id) {
      fail('الـid والـslug يشيران إلى خدمتين مختلفتين؛ صحّحي أحدهما.');
    }
    const existing = matchById ?? matchBySlug;
    if (existing && providedId && providedId !== existing.id) {
      warnings.push('طُوبقت الخدمة بالـslug وسيُحتفظ بمعرفها الحالي.');
    }
    if (existing && providedSlug && providedSlug !== existing.slug) {
      warnings.push('سيُحتفظ بالـslug الحالي للخدمة.');
    }

    const name = cell('name') || existing?.name || '';
    if (!name) fail('اسم الخدمة (name) مطلوب.');
    if (name.length > 200) fail('اسم الخدمة أطول من 200 حرف.');
    const description = cell('description') || existing?.description || '';
    if (!description) fail('وصف الخدمة (description) مطلوب.');
    if (description.length > 2000) fail('الوصف أطول من 2000 حرف.');

    let category: ServiceCategory = existing?.category ?? 'privacy';
    if (cell('category')) {
      const parsed = CATEGORY_ALIASES[cell('category').toLowerCase()] ?? CATEGORY_ALIASES[cell('category')];
      if (!parsed) fail('قيمة category يجب أن تكون privacy أو hospitality.');
      else category = parsed;
    }

    let pricingType: PricingType = existing?.pricingType ?? 'fixed';
    if (cell('pricingType')) {
      const parsed =
        PRICING_TYPE_ALIASES[cell('pricingType').toLowerCase()] ?? PRICING_TYPE_ALIASES[cell('pricingType')];
      if (!parsed) fail('قيمة pricingType يجب أن تكون fixed أو per_unit أو starting_from.');
      else pricingType = parsed;
    }

    let cities: CityCode[] = existing?.cities?.length ? existing.cities : ['makkah', 'jeddah'];
    if (cell('cities')) {
      const parsed: CityCode[] = [];
      for (const part of cell('cities').split(/[|;،]/).map((p) => p.trim()).filter(Boolean)) {
        const city = CITY_ALIASES[part.toLowerCase()] ?? CITY_ALIASES[part];
        if (!city) fail(`مدينة غير معروفة: «${part}» (makkah أو jeddah).`);
        else if (!parsed.includes(city)) parsed.push(city);
      }
      if (parsed.length > 0) cities = parsed;
      else if (rowErrors.length === 0) fail('يجب تحديد مدينة واحدة على الأقل.');
    }

    let details: string[] = existing?.details ?? [];
    if (cell('details')) {
      details = cell('details').split('|').map((p) => p.trim()).filter(Boolean);
      if (details.length > 50) fail('عدد نقاط details يتجاوز 50.');
      if (details.some((d) => d.length > 500)) fail('إحدى نقاط details أطول من 500 حرف.');
    }

    let price: number | null = existing?.price ?? null;
    if (cell('price') !== '') {
      const parsed = parseNumberCell(cell('price'));
      if (parsed === null || Number.isNaN(parsed)) fail('السعر (price) يجب أن يكون رقماً.');
      else if (parsed < 0 || parsed > 1_000_000) fail('السعر خارج النطاق المسموح (0 إلى 1,000,000).');
      else price = parsed;
    }
    if (price === null || price <= 0) {
      price = price !== null && price > 0 ? price : null;
      warnings.push('بلا سعر: ستُحفظ الخدمة غير مفعلة حتى يُدخل سعرها.');
    }

    const boolField = (col: ServiceCsvColumn, fallback: boolean): boolean => {
      const parsed = parseBooleanCell(cell(col));
      if (parsed === undefined) {
        fail(`قيمة ${col} يجب أن تكون true أو false.`);
        return fallback;
      }
      return parsed ?? fallback;
    };

    let maxQuantity = existing?.maxQuantity ?? 10;
    if (cell('maxQuantity') !== '') {
      const parsed = parseNumberCell(cell('maxQuantity'));
      if (parsed === null || Number.isNaN(parsed) || !Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        fail('maxQuantity يجب أن يكون عدداً صحيحاً بين 1 و100.');
      } else maxQuantity = parsed;
    }

    let sortOrder = existing?.sortOrder ?? services.length + rows.length + 1;
    if (cell('sortOrder') !== '') {
      const parsed = parseNumberCell(cell('sortOrder'));
      if (parsed === null || Number.isNaN(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 9999) {
        fail('sortOrder يجب أن يكون عدداً صحيحاً بين 0 و9999.');
      } else sortOrder = parsed;
    }

    let imageUrl = existing?.imageUrl ?? '';
    if (cell('imageUrl')) {
      const candidate = cell('imageUrl');
      const isSafePath = candidate.startsWith('/') && !candidate.startsWith('//');
      let isSafeUrl = false;
      try {
        const url = new URL(candidate);
        isSafeUrl = url.protocol === 'https:' || url.protocol === 'http:';
      } catch {
        isSafeUrl = false;
      }
      if (!isSafePath && !isSafeUrl) fail('رابط الصورة (imageUrl) يجب أن يكون رابط http(s) أو مساراً داخلياً.');
      else if (candidate.length > 1000) fail('رابط الصورة طويل جداً.');
      else imageUrl = candidate;
    }

    let depositMode: DepositMode = existing?.depositMode ?? 'inherit';
    if (cell('depositMode')) {
      const parsed = DEPOSIT_MODE_ALIASES[cell('depositMode').toLowerCase()];
      if (!parsed) fail('قيمة depositMode يجب أن تكون inherit أو disabled أو percentage أو fixed.');
      else depositMode = parsed;
    }
    let depositValue: number | null = existing?.depositValue ?? null;
    if (cell('depositValue') !== '') {
      const parsed = parseNumberCell(cell('depositValue'));
      if (parsed === null || Number.isNaN(parsed)) fail('قيمة العربون (depositValue) يجب أن تكون رقماً.');
      else depositValue = parsed;
    }
    if (depositMode === 'percentage' || depositMode === 'fixed') {
      if (depositValue === null || depositValue <= 0) fail('يجب إدخال قيمة عربون أكبر من صفر مع depositMode المخصص.');
      else if (depositMode === 'percentage' && depositValue > 100) fail('نسبة العربون يجب ألا تتجاوز 100.');
    } else {
      if (cell('depositValue') !== '') warnings.push('قيمة العربون ستُتجاهل لأن depositMode ليس percentage/fixed.');
      depositValue = null;
    }

    const unitLabel = cell('unitLabel') || existing?.unitLabel || 'للمناسبة';
    if (unitLabel.length > 60) fail('وحدة القياس (unitLabel) أطول من 60 حرفاً.');

    let isActive = boolField('isActive', existing?.isActive ?? false);
    if (isActive && (price === null || price <= 0)) {
      isActive = false;
      warnings.push('كانت مفعلة في الملف لكن بلا سعر، فستُحفظ غير مفعلة.');
    }

    const allowQuantity = boolField('allowQuantity', existing?.allowQuantity ?? false);
    const requiresSchedule = boolField('requiresSchedule', existing?.requiresSchedule !== false);
    const requiresHall = boolField('requiresHall', existing?.requiresHall !== false);
    const requiresGuestInfo = boolField('requiresGuestInfo', Boolean(existing?.requiresGuestInfo));

    if (rowErrors.length > 0) {
      errors.push(...rowErrors);
      continue;
    }

    rows.push({
      rowNumber,
      action: existing ? 'update' : 'create',
      warnings,
      service: {
        id: existing?.id ?? (providedId || generateId('svc')),
        slug: existing?.slug ?? (providedSlug || `svc-${Date.now()}-${rowNumber}`),
        name,
        category,
        description,
        details,
        pricingType,
        unitLabel,
        price,
        allowQuantity,
        maxQuantity,
        cities,
        isActive,
        imageUrl,
        depositMode,
        depositValue,
        requiresSchedule,
        requiresHall,
        requiresGuestInfo,
        sortOrder,
      },
    });
  }

  return { fileName, rows, errors };
}

export const AdminPackagesPage: React.FC = () => {
  const { packages, packageServices, services, user, refreshCatalog, showToast } = useApp();
  const [editing, setEditing] = useState<Omit<PackageItem, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [featuresText, setFeaturesText] = useState('');
  const [deliverablesText, setDeliverablesText] = useState('');
  const [linkedServices, setLinkedServices] = useState<DraftPackageService[]>([]);
  const [selectedServiceToAdd, setSelectedServiceToAdd] = useState('');
  const [saving, setSaving] = useState(false);

  const openEditor = (pkg?: PackageItem) => {
    const firstSvc = services[0]?.id || '';
    setSelectedServiceToAdd(firstSvc);

    if (pkg) {
      setIsNew(false);
      setEditing({
        ...pkg,
        isVisible: pkg.isVisible !== false,
        isMostPopular: Boolean(pkg.isMostPopular),
        duration: pkg.duration || '',
        cities: pkg.cities && pkg.cities.length > 0 ? pkg.cities : ['makkah', 'jeddah'],
        deliverables: pkg.deliverables || [],
        depositMode: pkg.depositMode || 'inherit',
        depositValue: pkg.depositValue ?? null,
        requiresSchedule: pkg.requiresSchedule !== false,
        requiresHall: pkg.requiresHall !== false,
        requiresGuestInfo: Boolean(pkg.requiresGuestInfo),
      });
      setFeaturesText((pkg.features || []).join('\n'));
      setDeliverablesText((pkg.deliverables || []).join('\n'));

      const existingLinks = packageServices
        .filter((ps) => ps.packageId === pkg.id)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
        .map((ps) => ({
          id: ps.id,
          serviceId: ps.serviceId,
          quantity: ps.quantity || 1,
          bundleUnitPrice: ps.bundleUnitPrice ?? null,
          note: ps.note || '',
        }));
      setLinkedServices(existingLinks);
    } else {
      setIsNew(true);
      setEditing({
        id: generateId('pkg'),
        slug: `pkg-${Date.now()}`,
        name: '',
        subtitle: '',
        description: '',
        tier: 'custom',
        price: null,
        bundleDiscountPercent: 15,
        isActive: false,
        isVisible: true,
        isMostPopular: false,
        duration: '',
        cities: ['makkah', 'jeddah'],
        imageUrl: '',
        features: [],
        deliverables: [],
        serviceIds: [],
        depositMode: 'inherit',
        depositValue: null,
        requiresSchedule: true,
        requiresHall: true,
        requiresGuestInfo: false,
        sortOrder: packages.length + 1,
      });
      setFeaturesText('');
      setDeliverablesText('');
      setLinkedServices([]);
    }
  };

  const togglePkgCity = (c: CityCode) => {
    if (!editing) return;
    const current = editing.cities && editing.cities.length > 0 ? editing.cities : (['makkah', 'jeddah'] as CityCode[]);
    const exists = current.includes(c);
    const next = exists ? current.filter((x) => x !== c) : [...current, c];
    if (next.length === 0) return;
    setEditing({ ...editing, cities: next });
  };

  const handleAddServiceLink = () => {
    if (!selectedServiceToAdd) return;
    if (linkedServices.some((link) => link.serviceId === selectedServiceToAdd)) {
      showToast('هذه الخدمة موجودة في الباقة أصلاً؛ عدّلي كميتها بدل تكرارها.');
      return;
    }
    setLinkedServices((prev) => [
      ...prev,
      {
        id: generateId('ps'),
        serviceId: selectedServiceToAdd,
        quantity: 1,
        bundleUnitPrice: null,
        note: '',
      },
    ]);
  };

  const draftPricing = editing
    ? getPackageBundlePricing(
        editing,
        linkedServices.map((link, idx) => ({
          id: link.id,
          packageId: editing.id,
          serviceId: link.serviceId,
          quantity: link.quantity,
          bundleUnitPrice: link.bundleUnitPrice,
          note: link.note,
          sortOrder: idx + 1,
        })),
        services
      )
    : null;

  const moveServiceLink = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= linkedServices.length) return;
    const next = [...linkedServices];
    const tmp = next[idx];
    next[idx] = next[target];
    next[target] = tmp;
    setLinkedServices(next);
  };

  const removeServiceLink = (idx: number) => {
    setLinkedServices((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editing) return;
    try {
      const url = await uploadCatalogMedia('packages', file);
      setEditing({ ...editing, imageUrl: url });
      showToast('تم رفع صورة الباقة بنجاح');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الصورة');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !user) return;
    if (editing.depositMode === 'percentage' || editing.depositMode === 'fixed') {
      const val = Number(editing.depositValue || 0);
      if (!Number.isFinite(val) || val <= 0) {
        showToast('يرجى إدخال قيمة العربون المخصصة للباقة.');
        return;
      }
      if (editing.depositMode === 'percentage' && val > 100) {
        showToast('نسبة العربون المخصصة يجب ألا تتجاوز ١٠٠٪.');
        return;
      }
    }
    if (editing.isActive) {
      if (linkedServices.length === 0) {
        showToast('لا يمكن تفعيل باقة بلا خدمات.');
        return;
      }
      if (!draftPricing?.isPriced) {
        showToast('كل خدمة في الباقة المفعلة يجب أن يكون لها سعر منفرد.');
        return;
      }
      if (!draftPricing.isDiscounted) {
        showToast('سعر كل خدمة داخل الباقة يجب أن يكون أرخص من سعرها منفردة.');
        return;
      }
    }
    setSaving(true);
    try {
      const features = featuresText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const deliverables = deliverablesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      await adminSavePackage(
        {
          ...editing,
          features,
          deliverables,
          serviceIds: linkedServices.map((l) => l.serviceId),
          price: draftPricing?.bundleTotal ?? null,
        },
        isNew,
        user.uid,
        user.email || 'admin'
      );

      await adminSavePackageServices(
        editing.id,
        linkedServices.map((l) => ({
          id: l.id,
          serviceId: l.serviceId,
          quantity: l.quantity,
          bundleUnitPrice: l.bundleUnitPrice,
          note: l.note,
        })),
        user.uid,
        user.email || 'admin'
      );

      await refreshCatalog();
      showToast('تم حفظ الباقة والأسعار والخدمات المشمولة بنجاح');
      setEditing(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ بيانات الباقة');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B]">إدارة الباقات والأسعار</h1>
          <p className="text-sm text-[#5A4E6E]">
            إدخال أسعار الباقات، إضافة أو حذف وإعادة ترتيب الخدمات المشمولة، تمييز الأكثر طلباً، وإظهار أو إخفاء أي باقة.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => exportPackagesCsv(packages, packageServices, services)}
            className="px-4 py-2.5 rounded-xl bg-white border border-[#D4C2EB] text-[#5B3A8C] text-sm font-semibold inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>تصدير الباقات CSV</span>
          </button>
          <button
            type="button"
            onClick={() => openEditor()}
            className="px-4 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة باقة جديدة</span>
          </button>
        </div>
      </div>
      <p className="text-xs text-[#6E6282] -mt-3">
        ملف CSV المُصدَّر يفتح مباشرة في Excel (أو Google Sheets) مع ظهور العربية بشكل صحيح. تصدير الباقات للمراجعة
        والتقارير فقط؛ سعر الباقة محسوب من خدماتها، فلا يُستورد من ملف.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {packages.map((pkg) => {
          const pkgLinks = packageServices
            .filter((ps) => ps.packageId === pkg.id)
            .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
            .map((ps) => {
              const svc = services.find((s) => s.id === ps.serviceId);
              return svc ? `${svc.name}${ps.quantity > 1 ? ` × ${ps.quantity}` : ''}` : '';
            })
            .filter(Boolean);
          const allFeatures = Array.from(new Set([...pkgLinks, ...(pkg.features || [])]));
          const pricing = getPackageBundlePricing(pkg, packageServices, services);
          const hasPrice = pricing.isPriced;

          return (
            <div key={pkg.id} className="bg-white rounded-2xl border border-[#E9DFF5] p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pkg.tier === 'vip' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#4C2C7A] text-[#F7E8BE] text-[10px] font-bold">
                          <Crown className="w-3 h-3" />
                          <span>VIP</span>
                        </span>
                      )}
                      {pkg.isMostPopular && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#C49A45] text-white text-[10px] font-bold">
                          <Sparkles className="w-3 h-3" />
                          <span>الأكثر طلباً</span>
                        </span>
                      )}
                      {pkg.isVisible === false && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 text-[10px] font-bold">
                          <EyeOff className="w-3 h-3" />
                          <span>مخفية</span>
                        </span>
                      )}
                    </div>
                    <h2 className="font-bold text-base text-[#1E162B]">{pkg.name}</h2>
                    <p className="text-xs text-[#6E6282]">
                      الحالة:{' '}
                      <strong className={pkg.isActive ? 'text-emerald-700' : 'text-amber-700'}>
                        {pkg.isActive ? 'مفعلة' : 'موقوفة / بانتظار التسعير'}
                      </strong>
                    </p>
                  </div>
                  <span className="text-sm font-bold text-[#6D4C9E] tabular-nums shrink-0">
                    {hasPrice ? formatPrice(pricing.bundleTotal) : 'تواصل معنا'}
                  </span>
                </div>

                {allFeatures.length > 0 ? (
                  <ul className="text-xs text-[#5A4E6E] space-y-1">
                    {allFeatures.map((f, i) => (
                      <li key={i}>• {f}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-[#6E6282] bg-[#FAF7FE] rounded-xl p-2.5">
                    لم تُضف خدمات مشمولة بعد (تظهر في المتجر: تواصل معنا لمعرفة التفاصيل).
                  </p>
                )}
              </div>

              <div className="flex gap-2 pt-2 border-t border-[#F4EFF9]">
                <button
                  type="button"
                  onClick={() => openEditor(pkg)}
                  className="flex-1 py-2 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold hover:bg-[#E9DFF5]"
                >
                  تعديل السعر والخدمات
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (user) {
                      await adminDeletePackage(pkg.id, user.uid, user.email || 'admin');
                      await refreshCatalog();
                    }
                  }}
                  className="p-2 rounded-xl text-red-600 hover:bg-red-50"
                  aria-label={`حذف ${pkg.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-3xl border border-[#E9DFF5] max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 my-8"
          >
            <div className="flex justify-between items-center border-b border-[#F4EFF9] pb-3">
              <h2 className="text-lg font-bold text-[#1E162B]">
                {isNew ? 'إضافة باقة جديدة' : `تعديل الباقة: ${editing.name}`}
              </h2>
              <button type="button" onClick={() => setEditing(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">اسم الباقة *</label>
                <input
                  type="text"
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">الفئة</label>
                <select
                  value={editing.tier}
                  onChange={(e) => setEditing({ ...editing, tier: e.target.value as PackageTier })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  <option value="basic">الأساسية</option>
                  <option value="gold">الذهبية</option>
                  <option value="vip">الملكية VIP</option>
                  <option value="custom">مخصصة</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  نسبة خصم الباقة الافتراضية ٪
                </label>
                <input
                  type="number"
                  min={0}
                  max={90}
                  step="any"
                  value={editing.bundleDiscountPercent ?? 0}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      bundleDiscountPercent: Math.min(
                        90,
                        Math.max(0, Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                />
                <p className="text-[11px] text-[#6E6282] mt-1">
                  سعر الباقة يُحسب تلقائياً من خدماتها.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">مدة تقديم الخدمة (اختياري)</label>
                <input
                  type="text"
                  placeholder="مثال: 6 ساعات طوال الحفل"
                  value={editing.duration || ''}
                  onChange={(e) => setEditing({ ...editing, duration: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">الترتيب</label>
                <input
                  type="number"
                  min={1}
                  value={editing.sortOrder}
                  onChange={(e) => setEditing({ ...editing, sortOrder: Number(e.target.value) || 1 })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 p-3 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5] text-xs font-bold">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isActive}
                  onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                />
                <span>تفعيل الباقة للطلب المباشر</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isVisible !== false}
                  onChange={(e) => setEditing({ ...editing, isVisible: e.target.checked })}
                />
                <span className="inline-flex items-center gap-1">
                  <Eye className="w-3.5 h-3.5 text-[#6D4C9E]" />
                  إظهار الباقة في المتجر
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editing.isMostPopular)}
                  onChange={(e) => setEditing({ ...editing, isMostPopular: e.target.checked })}
                />
                <span className="inline-flex items-center gap-1 text-[#A67F31]">
                  <Sparkles className="w-3.5 h-3.5" />
                  تمييز «الأكثر طلباً»
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">المدن المتاحة</label>
              <div className="flex gap-4">
                {(['makkah', 'jeddah'] as CityCode[]).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={(editing.cities || ['makkah', 'jeddah']).includes(c)}
                      onChange={() => togglePkgCity(c)}
                    />
                    <span>{CITY_LABELS[c]}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">العنوان الفرعي</label>
              <input
                type="text"
                value={editing.subtitle || ''}
                onChange={(e) => setEditing({ ...editing, subtitle: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">الوصف التعريفي</label>
              <textarea
                rows={2}
                required
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            {/* Interactive Included Services Builder (package_services) */}
            <div className="rounded-2xl border border-[#D4C2EB] bg-[#FAF7FE] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-[#4C2C7A]">
                  الخدمات المشمولة من كتالوج الخدمات (ترتيب وإضافة وحذف)
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <select
                  value={selectedServiceToAdd}
                  onChange={(e) => setSelectedServiceToAdd(e.target.value)}
                  className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-[#D4C2EB] bg-white text-xs"
                >
                  {services.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name}
                      {svc.price ? ` (${svc.price} ر.س)` : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddServiceLink}
                  className="px-3.5 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة للباقة</span>
                </button>
              </div>

              {linkedServices.length > 0 && (
                <div className="space-y-2">
                  {linkedServices.map((link, idx) => {
                    const svc = services.find((s) => s.id === link.serviceId);
                    return (
                      <div
                        key={link.id}
                        className="flex flex-wrap items-center gap-2 bg-white border border-[#E9DFF5] rounded-xl p-2.5 text-xs"
                      >
                        <span className="font-bold text-[#2B1D42] min-w-[140px]">
                          {svc?.name || link.serviceId}
                          <span className="block font-normal text-[#6E6282]">
                            منفردة: {svc?.price ? formatPrice(svc.price) : 'غير مسعرة'}
                            {' · '}داخل الباقة:{' '}
                            {draftPricing?.lines[idx]?.bundleUnitPrice !== null &&
                            draftPricing?.lines[idx]?.bundleUnitPrice !== undefined
                              ? formatPrice(draftPricing.lines[idx].bundleUnitPrice)
                              : '—'}
                          </span>
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={link.quantity}
                          onChange={(e) => {
                            const q = Math.max(1, Number(e.target.value) || 1);
                            setLinkedServices((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, quantity: q } : item))
                            );
                          }}
                          className="w-16 px-2 py-1 rounded-lg border border-[#D4C2EB] text-center tabular-nums"
                          title="الكمية"
                        />
                        <input
                          type="number"
                          min={0}
                          step="any"
                          placeholder="سعر يدوي (اختياري)"
                          value={link.bundleUnitPrice ?? ''}
                          onChange={(e) => {
                            const val =
                              e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0);
                            setLinkedServices((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, bundleUnitPrice: val } : item
                              )
                            );
                          }}
                          className="w-32 px-2 py-1 rounded-lg border border-[#D4C2EB] text-center tabular-nums"
                          title="اتركيه فارغاً لاستخدام نسبة خصم الباقة"
                        />
                        <input
                          type="text"
                          placeholder="ملاحظة (اختياري)"
                          value={link.note}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLinkedServices((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, note: val } : item))
                            );
                          }}
                          className="flex-1 min-w-[120px] px-2.5 py-1 rounded-lg border border-[#D4C2EB]"
                        />
                        <button
                          type="button"
                          onClick={() => moveServiceLink(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded border border-[#D4C2EB] disabled:opacity-40"
                          title="تحريك لأعلى"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveServiceLink(idx, 1)}
                          disabled={idx === linkedServices.length - 1}
                          className="p-1 rounded border border-[#D4C2EB] disabled:opacity-40"
                          title="تحريك لأسفل"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeServiceLink(idx)}
                          className="p-1 rounded text-red-600 hover:bg-red-50"
                          title="حذف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="rounded-xl bg-white border border-[#E9DFF5] p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span>مجموع الخدمات منفردة</span>
                  <strong className="tabular-nums">
                    {draftPricing?.standaloneTotal !== null &&
                    draftPricing?.standaloneTotal !== undefined
                      ? formatPrice(draftPricing.standaloneTotal)
                      : 'غير مكتمل التسعير'}
                  </strong>
                </div>
                <div className="flex justify-between text-[#5B3A8C]">
                  <span>سعر الباقة المحسوب</span>
                  <strong className="tabular-nums">
                    {draftPricing?.bundleTotal !== null &&
                    draftPricing?.bundleTotal !== undefined
                      ? formatPrice(draftPricing.bundleTotal)
                      : '—'}
                  </strong>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>توفير العميل</span>
                  <strong className="tabular-nums">
                    {draftPricing?.savings !== null && draftPricing?.savings !== undefined
                      ? `${formatPrice(draftPricing.savings)} (${draftPricing.savingsPercent || 0}٪)`
                      : '—'}
                  </strong>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  بنود إضافية مشمولة (كل بند في سطر)
                </label>
                <textarea
                  rows={3}
                  value={featuresText}
                  onChange={(e) => setFeaturesText(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  تفاصيل ما يحصل عليه العميل (كل نقطة في سطر)
                </label>
                <textarea
                  rows={3}
                  value={deliverablesText}
                  onChange={(e) => setDeliverablesText(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold">صورة الباقة</label>
              <div className="flex items-center gap-3">
                <label className="px-4 py-2 rounded-xl border border-[#D4C2EB] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 hover:bg-[#F4EFF9]">
                  <Upload className="w-4 h-4" />
                  <span>رفع صورة</span>
                  <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                </label>
                <input
                  type="text"
                  dir="ltr"
                  placeholder="أو رابط صورة"
                  value={editing.imageUrl || ''}
                  onChange={(e) => setEditing({ ...editing, imageUrl: e.target.value })}
                  className="flex-1 px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs text-right"
                />
              </div>
            </div>

            {/* Deposit & Conditional Checkout Settings */}
            <div className="rounded-2xl border border-[#E9DFF5] bg-[#FCFBFD] p-4 space-y-3">
              <p className="text-xs font-bold text-[#4C2C7A]">إعدادات العربون وحقول صفحة إتمام الطلب</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">عربون الباقة</label>
                  <select
                    value={editing.depositMode || 'inherit'}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        depositMode: e.target.value as DepositMode,
                        depositValue:
                          e.target.value === 'percentage' || e.target.value === 'fixed'
                            ? editing.depositValue ?? null
                            : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                  >
                    <option value="inherit">يتبع إعدادات المتجر العامة</option>
                    <option value="disabled">إيقاف العربون لهذه الباقة</option>
                    <option value="percentage">نسبة مئوية مخصصة (٪)</option>
                    <option value="fixed">مبلغ ثابت مخصص (ر.س)</option>
                  </select>
                </div>

                {(editing.depositMode === 'percentage' || editing.depositMode === 'fixed') && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {editing.depositMode === 'fixed' ? 'قيمة العربون (ر.س) *' : 'نسبة العربون (٪) *'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={editing.depositMode === 'fixed' ? undefined : 100}
                      step="any"
                      required
                      placeholder="أدخلي القيمة..."
                      value={editing.depositValue ?? ''}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          depositValue: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresSchedule !== false}
                    onChange={(e) => setEditing({ ...editing, requiresSchedule: e.target.checked })}
                  />
                  <span>يتطلب تاريخ ووقت مناسبة</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresHall !== false}
                    onChange={(e) => setEditing({ ...editing, requiresHall: e.target.checked })}
                  />
                  <span>يتطلب اسم القاعة / الموقع</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.requiresGuestInfo)}
                    onChange={(e) => setEditing({ ...editing, requiresGuestInfo: e.target.checked })}
                  />
                  <span>يتطلب عدد الضيوف ونوع المناسبة</span>
                </label>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ الباقة والخدمات'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const AdminServicesPage: React.FC = () => {
  const { services, user, refreshCatalog, showToast } = useApp();
  const [editing, setEditing] = useState<Omit<ServiceItem, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [detailsText, setDetailsText] = useState('');
  const [saving, setSaving] = useState(false);
  const [importPreview, setImportPreview] = useState<ServiceImportPreview | null>(null);
  const [importing, setImporting] = useState(false);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.csv$/i.test(file.name) && file.type !== 'text/csv') {
      showToast('اختاري ملفاً بصيغة CSV فقط.');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      showToast(`حجم الملف يتجاوز الحد الأقصى ${Math.round(MAX_IMPORT_FILE_BYTES / 1024)} كيلوبايت.`);
      return;
    }
    try {
      const text = await file.text();
      setImportPreview(buildServiceImportPreview(file.name, text, services));
    } catch {
      showToast('تعذر قراءة الملف. تأكدي أنه ملف CSV سليم.');
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview || !user || importPreview.errors.length > 0 || importPreview.rows.length === 0) return;
    setImporting(true);
    let saved = 0;
    try {
      for (const row of importPreview.rows) {
        await adminSaveService(row.service, row.action === 'create', user.uid, user.email || 'admin');
        saved += 1;
      }
      await refreshCatalog();
      showToast(`تم استيراد ${saved} خدمة بنجاح.`);
      setImportPreview(null);
    } catch (err) {
      await refreshCatalog();
      showToast(
        `حُفظت ${saved} من ${importPreview.rows.length} خدمة ثم توقف الاستيراد: ${
          err instanceof Error ? err.message : 'خطأ غير معروف'
        } إعادة الضغط على «تأكيد الاستيراد» تحدّث نفس الخدمات دون إنشاء مكررات.`
      );
    } finally {
      setImporting(false);
    }
  };

  const openEditor = (svc?: ServiceItem) => {
    if (svc) {
      setIsNew(false);
      setEditing({
        ...svc,
        depositMode: svc.depositMode || 'inherit',
        depositValue: svc.depositValue ?? null,
        requiresSchedule: svc.requiresSchedule !== false,
        requiresHall: svc.requiresHall !== false,
        requiresGuestInfo: Boolean(svc.requiresGuestInfo),
      });
      setDetailsText((svc.details || []).join('\n'));
    } else {
      setIsNew(true);
      setEditing({
        id: generateId('svc'),
        slug: `svc-${Date.now()}`,
        name: '',
        category: 'privacy',
        description: '',
        details: [],
        pricingType: 'fixed',
        unitLabel: 'للمناسبة',
        price: null,
        allowQuantity: false,
        maxQuantity: 10,
        cities: ['makkah', 'jeddah'],
        isActive: false,
        imageUrl: '',
        depositMode: 'inherit',
        depositValue: null,
        requiresSchedule: true,
        requiresHall: true,
        requiresGuestInfo: false,
        sortOrder: services.length + 1,
      });
      setDetailsText('');
    }
  };

  const toggleCity = (c: CityCode) => {
    if (!editing) return;
    const exists = editing.cities.includes(c);
    const next = exists ? editing.cities.filter((x) => x !== c) : [...editing.cities, c];
    if (next.length === 0) return;
    setEditing({ ...editing, cities: next });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editing) return;
    try {
      const url = await uploadCatalogMedia('services', file);
      setEditing({ ...editing, imageUrl: url });
      showToast('تم رفع صورة الخدمة بنجاح');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الصورة');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !user) return;
    if (editing.depositMode === 'percentage' || editing.depositMode === 'fixed') {
      const val = Number(editing.depositValue || 0);
      if (!Number.isFinite(val) || val <= 0) {
        showToast('يرجى إدخال قيمة العربون المخصصة للخدمة.');
        return;
      }
      if (editing.depositMode === 'percentage' && val > 100) {
        showToast('نسبة العربون المخصصة يجب ألا تتجاوز ١٠٠٪.');
        return;
      }
    }
    setSaving(true);
    try {
      const details = detailsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await adminSaveService(
        {
          ...editing,
          details,
          price: editing.price === null || Number.isNaN(editing.price) ? null : Number(editing.price),
        },
        isNew,
        user.uid,
        user.email || 'admin'
      );
      await refreshCatalog();
      showToast('تم حفظ بيانات الخدمة بنجاح');
      setEditing(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ بيانات الخدمة');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B]">إدارة الخدمات المنفردة</h1>
          <p className="text-sm text-[#5A4E6E]">
            إضافة خدمات جديدة، تعديل الأسعار، تحديد المدن المتاحة (مكة/جدة)، والكميات.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openEditor()}
          className="px-4 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة خدمة جديدة</span>
        </button>
      </div>

      <section className="bg-white rounded-2xl border border-[#E9DFF5] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-[#1E162B]">تصدير واستيراد الخدمات (CSV / Excel)</h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => exportServicesCsv(services)}
              className="px-3.5 py-2 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              <span>تصدير الخدمات CSV</span>
            </button>
            <button
              type="button"
              onClick={downloadServiceCsvTemplate}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#D4C2EB] text-[#5B3A8C] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <FileDown className="w-4 h-4" />
              <span>قالب CSV للخدمات</span>
            </button>
            <label className="px-3.5 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <FileUp className="w-4 h-4" />
              <span>استيراد خدمات CSV</span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void handleImportFile(e)}
                className="hidden"
              />
            </label>
          </div>
        </div>
        <p className="text-xs leading-relaxed text-[#5A4E6E]">
          ملفات CSV تفتح مباشرة في Excel (أو Google Sheets) وتظهر العربية فيها بشكل صحيح؛ عدّليها هناك ثم احفظيها
          بصيغة CSV لاستيرادها. الاستيراد للخدمات فقط، بحد أقصى {MAX_IMPORT_ROWS} صف و
          {Math.round(MAX_IMPORT_FILE_BYTES / 1024)} كيلوبايت للملف، ولا يُحفظ شيء قبل معاينة النتيجة وتأكيدك.
          الصف الذي يطابق خدمة موجودة بالـ<span dir="ltr">id</span> أو الـ<span dir="ltr">slug</span> يحدّثها ولا
          ينشئ نسخة مكررة، والخلايا الفارغة عند التحديث تُبقي القيمة الحالية. الخدمة بلا سعر تُحفظ غير مفعلة
          دائماً. القيم المسموحة: <span dir="ltr">category</span> ‏(privacy / hospitality)،{' '}
          <span dir="ltr">pricingType</span> ‏(fixed / per_unit / starting_from)،{' '}
          <span dir="ltr">cities</span> ‏(makkah|jeddah)، والقيم المنطقية true/false، وتفصل بين نقاط{' '}
          <span dir="ltr">details</span> علامة |.
        </p>

        {importPreview && (
          <div className="rounded-2xl border border-[#D4C2EB] bg-[#FAF7FE] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[#4C2C7A]">
                معاينة الاستيراد: <span dir="ltr">{importPreview.fileName}</span> —{' '}
                {importPreview.rows.filter((r) => r.action === 'create').length} جديدة و
                {importPreview.rows.filter((r) => r.action === 'update').length} تحديث
              </h3>
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                disabled={importing}
                className="px-3 py-1.5 rounded-lg border border-[#D4C2EB] bg-white text-xs font-semibold disabled:opacity-50"
              >
                إلغاء المعاينة
              </button>
            </div>

            {importPreview.errors.length > 0 && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-1">
                <p className="text-xs font-bold text-red-700 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>لن يُستورد شيء حتى تُصحَّح هذه الأخطاء في الملف:</span>
                </p>
                <ul className="text-xs text-red-700 space-y-0.5">
                  {importPreview.errors.slice(0, 30).map((msg, i) => (
                    <li key={i}>• {msg}</li>
                  ))}
                  {importPreview.errors.length > 30 && (
                    <li>• … و{importPreview.errors.length - 30} خطأ إضافي.</li>
                  )}
                </ul>
              </div>
            )}

            {importPreview.rows.length > 0 && (
              <div className="bg-white rounded-xl border border-[#E9DFF5] overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-[#6E6282]">
                    <tr>
                      <th className="py-2 px-3">الصف</th>
                      <th className="py-2 px-3">الإجراء</th>
                      <th className="py-2 px-3">الخدمة</th>
                      <th className="py-2 px-3">السعر</th>
                      <th className="py-2 px-3">الحالة بعد الاستيراد</th>
                      <th className="py-2 px-3">ملاحظات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F4EFF9]">
                    {importPreview.rows.map((row) => (
                      <tr key={row.rowNumber}>
                        <td className="py-2 px-3 tabular-nums">{row.rowNumber}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              row.action === 'create'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-[#F4EFF9] text-[#5B3A8C]'
                            }`}
                          >
                            {row.action === 'create' ? 'جديدة' : 'تحديث موجودة'}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-semibold text-[#1E162B]">
                          {row.service.name}
                          <span className="block font-normal text-[#6E6282]" dir="ltr">
                            {row.service.slug}
                          </span>
                        </td>
                        <td className="py-2 px-3 tabular-nums">{formatPrice(row.service.price)}</td>
                        <td className="py-2 px-3">
                          <strong className={row.service.isActive ? 'text-emerald-700' : 'text-amber-700'}>
                            {row.service.isActive ? 'مفعلة' : 'غير مفعلة'}
                          </strong>
                        </td>
                        <td className="py-2 px-3 text-amber-700">{row.warnings.join(' ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleConfirmImport()}
              disabled={importing || importPreview.errors.length > 0 || importPreview.rows.length === 0}
              className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {importing
                  ? 'جارٍ الاستيراد...'
                  : `تأكيد استيراد ${importPreview.rows.length} خدمة`}
              </span>
            </button>
          </div>
        )}
      </section>

      <div className="bg-white rounded-2xl border border-[#E9DFF5] overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-xs text-[#6E6282]">
            <tr>
              <th className="py-3 px-4">الخدمة</th>
              <th className="py-3 px-4">القسم</th>
              <th className="py-3 px-4">المدن</th>
              <th className="py-3 px-4">السعر</th>
              <th className="py-3 px-4">الحالة</th>
              <th className="py-3 px-4">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F4EFF9]">
            {services.map((svc) => (
              <tr key={svc.id}>
                <td className="py-3 px-4 font-semibold text-[#1E162B]">{svc.name}</td>
                <td className="py-3 px-4 text-xs">
                  {svc.category === 'privacy' ? 'الخصوصية' : 'تنظيم المناسبات والوصيفات'}
                </td>
                <td className="py-3 px-4 text-xs">
                  {svc.cities.map((c) => CITY_LABELS[c]).join(' و ')}
                </td>
                <td className="py-3 px-4 font-bold tabular-nums">{formatPrice(svc.price)}</td>
                <td className="py-3 px-4 text-xs">
                  <strong className={svc.isActive ? 'text-emerald-700' : 'text-amber-700'}>
                    {svc.isActive ? 'مفعلة' : 'موقوفة'}
                  </strong>
                </td>
                <td className="py-3 px-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditor(svc)}
                    className="px-3 py-1.5 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold"
                  >
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (user) {
                        await adminDeleteService(svc.id, user.uid, user.email || 'admin');
                        await refreshCatalog();
                      }
                    }}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                    aria-label={`حذف ${svc.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-3xl border border-[#E9DFF5] max-w-xl w-full p-6 space-y-4 my-8"
          >
            <div className="flex justify-between items-center">
              <h2 className="text-lg font-bold text-[#1E162B]">
                {isNew ? 'إضافة خدمة جديدة' : `تعديل: ${editing.name}`}
              </h2>
              <button type="button" onClick={() => setEditing(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">اسم الخدمة *</label>
                <input
                  type="text"
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">القسم</label>
                <select
                  value={editing.category}
                  onChange={(e) =>
                    setEditing({ ...editing, category: e.target.value as ServiceCategory })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  <option value="privacy">خدمات الخصوصية</option>
                  <option value="hospitality">تنظيم المناسبات والوصيفات</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">السعر (ر.س)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={editing.price ?? ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      price: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">نوع التسعير</label>
                <select
                  value={editing.pricingType}
                  onChange={(e) =>
                    setEditing({ ...editing, pricingType: e.target.value as PricingType })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  {Object.entries(PRICING_TYPE_LABELS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">وحدة القياس</label>
                <input
                  type="text"
                  value={editing.unitLabel || ''}
                  onChange={(e) => setEditing({ ...editing, unitLabel: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={editing.isActive}
                  onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                />
                <span>تفعيل الخدمة للحجز</span>
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={editing.allowQuantity}
                  onChange={(e) => setEditing({ ...editing, allowQuantity: e.target.checked })}
                />
                <span>السماح بتحديد الكمية</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">المدن المتاحة</label>
              <div className="flex gap-3">
                {(['makkah', 'jeddah'] as CityCode[]).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={editing.cities.includes(c)}
                      onChange={() => toggleCity(c)}
                    />
                    <span>{CITY_LABELS[c]}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">وصف الخدمة</label>
              <textarea
                rows={2}
                required
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">ما تتضمنه الخدمة (كل نقطة في سطر)</label>
              <textarea
                rows={3}
                value={detailsText}
                onChange={(e) => setDetailsText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div className="flex items-center gap-3">
              <label className="px-4 py-2 rounded-xl border border-[#D4C2EB] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
                <Upload className="w-4 h-4" />
                <span>رفع صورة</span>
                <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
              </label>
              <input
                type="text"
                dir="ltr"
                placeholder="أو رابط صورة"
                value={editing.imageUrl || ''}
                onChange={(e) => setEditing({ ...editing, imageUrl: e.target.value })}
                className="flex-1 px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs text-right"
              />
            </div>

            {/* Service Deposit & Conditional Checkout Settings */}
            <div className="rounded-2xl border border-[#E9DFF5] bg-[#FCFBFD] p-4 space-y-3">
              <p className="text-xs font-bold text-[#4C2C7A]">إعدادات العربون وحقول صفحة الطلب</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">عربون الخدمة</label>
                  <select
                    value={editing.depositMode || 'inherit'}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        depositMode: e.target.value as DepositMode,
                        depositValue:
                          e.target.value === 'percentage' || e.target.value === 'fixed'
                            ? editing.depositValue ?? null
                            : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                  >
                    <option value="inherit">يتبع إعدادات المتجر العامة</option>
                    <option value="disabled">إيقاف العربون لهذه الخدمة</option>
                    <option value="percentage">نسبة مئوية مخصصة (٪)</option>
                    <option value="fixed">مبلغ ثابت مخصص (ر.س)</option>
                  </select>
                </div>

                {(editing.depositMode === 'percentage' || editing.depositMode === 'fixed') && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {editing.depositMode === 'fixed' ? 'قيمة العربون (ر.س) *' : 'نسبة العربون (٪) *'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={editing.depositMode === 'fixed' ? undefined : 100}
                      step="any"
                      required
                      placeholder="أدخلي القيمة..."
                      value={editing.depositValue ?? ''}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          depositValue: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresSchedule !== false}
                    onChange={(e) => setEditing({ ...editing, requiresSchedule: e.target.checked })}
                  />
                  <span>يتطلب تاريخ ووقت مناسبة</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresHall !== false}
                    onChange={(e) => setEditing({ ...editing, requiresHall: e.target.checked })}
                  />
                  <span>يتطلب اسم القاعة / الموقع</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.requiresGuestInfo)}
                    onChange={(e) => setEditing({ ...editing, requiresGuestInfo: e.target.checked })}
                  />
                  <span>يتطلب عدد الضيوف ونوع المناسبة</span>
                </label>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ الخدمة'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
