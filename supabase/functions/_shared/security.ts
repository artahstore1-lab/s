// Shared Edge Function request guards.
//
// Production must set APP_URL (and optionally ALLOWED_ORIGINS as a
// comma-separated list) in Edge Function secrets. Browser requests from any
// other origin are rejected; non-browser service calls without Origin still
// have to pass each function's own authentication checks.

function allowedOrigins(): Set<string> {
  const values = [
    Deno.env.get('APP_URL') || '',
    ...(Deno.env.get('ALLOWED_ORIGINS') || '').split(','),
  ];
  const origins = new Set<string>();
  for (const value of values) {
    const clean = value.trim();
    if (!clean) continue;
    try {
      origins.add(new URL(clean).origin);
    } catch {
      // Ignore malformed configuration rather than widening access.
    }
  }
  return origins;
}

export function isAllowedOrigin(req: Request): boolean {
  const origin = req.headers.get('Origin');
  if (!origin) return true;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (allowedOrigins().has(parsed.origin)) return true;
  return (
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
    (parsed.protocol === 'http:' || parsed.protocol === 'https:')
  );
}

export function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  };
  if (origin && isAllowedOrigin(req)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

export function guardEdgeRequest(
  req: Request,
  maxBodyBytes = 8_500_000
): Response | null {
  const corsHeaders = getCorsHeaders(req);
  if (!isAllowedOrigin(req)) {
    return new Response(JSON.stringify({ error: 'Origin not allowed.' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  const declaredLength = Number(req.headers.get('Content-Length') || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
    return new Response(JSON.stringify({ error: 'Request body too large.' }), {
      status: 413,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
  return null;
}

const INTERNAL_ERROR_PATTERN =
  /\b(sql|postgres|relation|column|constraint|duplicate key|permission denied|row-level security|service[_ ]role|supabase|stack|trace|fetch failed|network|timeout|econn|enotfound)\b/i;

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
