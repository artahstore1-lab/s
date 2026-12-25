/**
 * Privacy-safe conversion tracking for the storefront funnel.
 *
 * Only `{ event, path }` is ever sent — no user ids, order ids, query
 * strings, referrers, or any other personal data. Admin/account areas are
 * never tracked, each event+path pair fires at most once per session
 * (`order_complete` once per session regardless of path), and tracking must
 * never throw into the storefront.
 */

export const CONVERSION_EVENTS = [
  'package_view',
  'order_start',
  'order_complete',
] as const;

export type ConversionEvent = (typeof CONVERSION_EVENTS)[number];

const CONVERSION_ENDPOINT = '/api/analytics/event';
const MAX_PATH_LENGTH = 512;
const SESSION_STORAGE_PREFIX = 'ertah:conversion:';
/** Areas that must never be tracked (exact path or any sub-path). */
const UNTRACKED_PATH_PREFIXES = ['/admin', '/account'] as const;

export function isConversionEvent(value: unknown): value is ConversionEvent {
  return (
    typeof value === 'string' &&
    (CONVERSION_EVENTS as readonly string[]).includes(value)
  );
}

/**
 * Normalizes a candidate path to a strict internal, query-free path, or
 * `null` when it is not safe to send. Query strings and fragments are
 * dropped (they can carry tokens/PII); absolute or protocol-relative URLs,
 * backslashes, whitespace/control characters, and `.`/`..` traversal
 * segments (including percent-encoded ones) are rejected. Trailing slashes
 * are stripped so `/packages/` and `/packages` dedupe together.
 */
export function normalizeConversionPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim().split(/[?#]/, 1)[0];
  if (!raw || raw.length > MAX_PATH_LENGTH) return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  if (/[\\\s\u0000-\u001f\u007f]/.test(raw)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (
    decoded.startsWith('//') ||
    /[?#\\\u0000-\u001f\u007f]/.test(decoded) ||
    decoded.split('/').some((segment) => segment === '..' || segment === '.')
  ) {
    return null;
  }
  return raw.length > 1 ? raw.replace(/\/+$/, '') || '/' : raw;
}

function isUntrackedPath(normalizedPath: string): boolean {
  // Check the decoded form too, so `/%61dmin` cannot slip past the prefix
  // check, and compare case-insensitively for the same reason.
  let decoded = normalizedPath;
  try {
    decoded = decodeURIComponent(normalizedPath);
  } catch {
    // normalizeConversionPath already rejected malformed encodings.
  }
  const candidate = decoded.toLowerCase();
  return UNTRACKED_PATH_PREFIXES.some(
    (prefix) => candidate === prefix || candidate.startsWith(`${prefix}/`)
  );
}

/**
 * Dedupe key for an event+path pair, or `null` when the pair must not be
 * tracked at all. `order_complete` intentionally ignores the path so it can
 * fire only once per session.
 */
export function conversionDedupeKey(
  event: unknown,
  path: unknown
): string | null {
  if (!isConversionEvent(event)) return null;
  const normalizedPath = normalizeConversionPath(path);
  if (!normalizedPath || isUntrackedPath(normalizedPath)) return null;
  return event === 'order_complete'
    ? event
    : `${event}:${normalizedPath}`;
}

/**
 * Pure decision: should this event be tracked for this path? When `path` is
 * omitted it is resolved from the current location by `trackConversion`, so
 * only the event itself is validated here. Pass the session's already-sent
 * dedupe keys as `seen` to also apply the once-per-session rule.
 */
export function shouldTrackConversion(
  event: unknown,
  path?: unknown,
  seen?: ReadonlySet<string>
): boolean {
  if (!isConversionEvent(event)) return false;
  if (path === undefined) return true;
  const key = conversionDedupeKey(event, path);
  if (!key) return false;
  return !seen?.has(key);
}

/** The exact payload sent to the endpoint — event and path, nothing else. */
export function buildConversionPayload(
  event: unknown,
  path: unknown
): { event: ConversionEvent; path: string } | null {
  if (!isConversionEvent(event)) return null;
  const normalizedPath = normalizeConversionPath(path);
  if (!normalizedPath || isUntrackedPath(normalizedPath)) return null;
  return { event, path: normalizedPath };
}

/** In-memory fallback (and fast path) for the per-session dedupe set. */
const sentThisSession = new Set<string>();

function alreadySent(key: string): boolean {
  if (sentThisSession.has(key)) return true;
  try {
    return (
      typeof sessionStorage !== 'undefined' &&
      sessionStorage.getItem(SESSION_STORAGE_PREFIX + key) !== null
    );
  } catch {
    return false;
  }
}

function markSent(key: string): void {
  sentThisSession.add(key);
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SESSION_STORAGE_PREFIX + key, '1');
    }
  } catch {
    // Storage may be unavailable (private mode, quota); memory still dedupes.
  }
}

function currentPath(): string | undefined {
  try {
    return typeof window !== 'undefined'
      ? window.location?.pathname
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sends one conversion event to `POST /api/analytics/event` via
 * `navigator.sendBeacon`, falling back to `fetch` with `keepalive`.
 * `path` defaults to the current pathname. Returns whether the event was
 * queued; silently does nothing for admin/account paths, duplicates within
 * the session, or any failure — it never throws.
 */
export function trackConversion(
  event: ConversionEvent,
  path?: string
): boolean {
  try {
    const payload = buildConversionPayload(event, path ?? currentPath());
    if (!payload) return false;
    const key = conversionDedupeKey(payload.event, payload.path);
    if (!key || alreadySent(key)) return false;
    // Mark before sending so concurrent/duplicate calls cannot double-fire,
    // even if the network request itself then fails.
    markSent(key);

    const body = JSON.stringify(payload);
    try {
      const sent =
        typeof navigator !== 'undefined' &&
        typeof navigator.sendBeacon === 'function' &&
        navigator.sendBeacon(
          CONVERSION_ENDPOINT,
          new Blob([body], { type: 'application/json' })
        );
      if (sent) return true;
    } catch {
      // Fall through to fetch.
    }
    if (typeof fetch !== 'function') return false;
    void fetch(CONVERSION_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => undefined);
    return true;
  } catch {
    // Analytics must never break the storefront.
    return false;
  }
}
