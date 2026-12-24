export const MAX_API_BODY_BYTES = 8_500_000;
export const MAX_JSON_BODY_BYTES = 262_144;
export const MAX_UPLOAD_JSON_BODY_BYTES = 8_500_000;

export function isAllowedRequestOrigin(params: {
  origin: string | undefined;
  requestUrl: string;
  appUrl?: string;
}): boolean {
  const { origin, requestUrl, appUrl } = params;
  if (!origin) return true;

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  const allowed = new Set<string>();
  try {
    allowed.add(new URL(requestUrl).origin);
  } catch {
    // Ignore malformed request URLs; APP_URL/localhost may still match.
  }
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // Ignore malformed configuration here; deployment config is validated elsewhere.
    }
  }

  if (allowed.has(originUrl.origin)) return true;

  // A localhost origin is accepted only when the API itself is being served
  // locally (or APP_URL is local, handled by the allowlist above). A public
  // production API does not trust arbitrary localhost pages.
  let requestHostname = '';
  try {
    requestHostname = new URL(requestUrl).hostname;
  } catch {
    requestHostname = '';
  }
  const localRequest =
    requestHostname === 'localhost' || requestHostname === '127.0.0.1';
  return (
    localRequest &&
    (originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1') &&
    (originUrl.protocol === 'http:' || originUrl.protocol === 'https:')
  );
}

const INTERNAL_ERROR_PATTERN =
  /\b(sql|postgres|relation|column|constraint|duplicate key|permission denied|row-level security|service[_ ]role|supabase|stack|trace|fetch failed|network|timeout|econn|enotfound)\b/i;

/**
 * Database/provider errors can reveal schema and infrastructure details.
 * Preserve short Arabic validation messages produced by our own RPCs, but
 * replace internal/English provider errors with a safe Arabic fallback.
 */
export function safePublicError(error: unknown, fallback: string): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message || '')
        : typeof error === 'string'
          ? error
          : '';

  const clean = message.trim().slice(0, 300);
  if (!clean || INTERNAL_ERROR_PATTERN.test(clean)) return fallback;
  if (!/[\u0600-\u06FF]/.test(clean)) return fallback;
  return clean;
}

export function apiSecurityHeaders(): Record<string, string> {
  return {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  };
}

export function pageSecurityHeaders(): Record<string, string> {
  return {
    'Content-Security-Policy': [
      "default-src 'self'",
      "base-uri 'self'",
      "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
      "font-src 'self' https://fonts.gstatic.com data:",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "img-src 'self' data: blob: https://*.supabase.co",
      "object-src 'none'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'",
    ].join('; '),
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  };
}

export async function readLimitedRequestText(
  request: Request,
  maxBytes: number
): Promise<string> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    if (!/^\d+$/.test(declared.trim()) || Number(declared) > maxBytes) {
      throw new Error('حجم الطلب أكبر من الحد المسموح.');
    }
  }
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('حجم الطلب أكبر من الحد المسموح.');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}
