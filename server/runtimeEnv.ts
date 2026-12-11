export interface RuntimeEnv {
  APP_URL?: string;
  PORT?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  EMAIL_PROVIDER?: string;
  RESEND_API_KEY?: string;
  RESEND_WEBHOOK_SECRET?: string;
  RESEND_FROM_EMAIL?: string;
  EMAIL_FROM?: string;
  RESEND_FROM_NAME?: string;
  ADMIN_NOTIFICATION_EMAIL?: string;
  ADMIN_ORDER_EMAIL?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_SECURE?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SUPABASE_EDGE_EMAIL_ENABLED?: string;
  [key: string]: string | undefined;
}

const RUNTIME_ENV_KEYS = [
  'APP_URL',
  'PORT',
  'SUPABASE_URL',
  'VITE_SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'VITE_SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'EMAIL_PROVIDER',
  'RESEND_API_KEY',
  'RESEND_WEBHOOK_SECRET',
  'RESEND_FROM_EMAIL',
  'EMAIL_FROM',
  'RESEND_FROM_NAME',
  'ADMIN_NOTIFICATION_EMAIL',
  'ADMIN_ORDER_EMAIL',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASS',
  'SUPABASE_EDGE_EMAIL_ENABLED',
] as const;

export function readRuntimeEnv(workerBindings?: Record<string, unknown>): RuntimeEnv {
  const out: RuntimeEnv = {};
  const nodeEnv =
    typeof process !== 'undefined' && process && typeof process.env === 'object'
      ? (process.env as Record<string, string | undefined>)
      : undefined;

  for (const key of RUNTIME_ENV_KEYS) {
    const workerVal = workerBindings?.[key];
    if (typeof workerVal === 'string') {
      out[key] = workerVal;
    } else if (nodeEnv && typeof nodeEnv[key] === 'string') {
      out[key] = nodeEnv[key];
    }
  }

  return out;
}

export function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function randomHex(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export async function verifySvixHmacSha256(params: {
  rawBody: string;
  svixId: string;
  svixTimestamp: string;
  svixSignature: string;
  secret: string;
}): Promise<boolean> {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = params;
  if (!secret || !svixId || !svixTimestamp || !svixSignature) return false;

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 300) {
    return false;
  }

  const keyBytes = secret.startsWith('whsec_')
    ? decodeBase64ToUint8Array(secret.slice(6))
    : new TextEncoder().encode(secret);

  const rawKeyBuffer = keyBytes.buffer.slice(
    keyBytes.byteOffset,
    keyBytes.byteOffset + keyBytes.byteLength
  ) as ArrayBuffer;

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawKeyBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signedContent = new TextEncoder().encode(`${svixId}.${svixTimestamp}.${rawBody}`);
  const signatureBuffer = await crypto.subtle.sign('HMAC', cryptoKey, signedContent);
  const expectedSig = uint8ArrayToBase64(new Uint8Array(signatureBuffer));

  const candidates = svixSignature.split(' ').map((part) => {
    const [, sig] = part.split(',');
    return (sig || '').trim();
  });

  for (const candidate of candidates) {
    if (!candidate) continue;
    if (timingSafeEqualStrings(candidate, expectedSig)) {
      return true;
    }
  }
  return false;
}

export function detectImageMimeFromMagicBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function parseDataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('صيغة الملف غير مدعومة. يرجى رفع صورة PNG أو JPG أو WebP.');
  }
  const declaredMime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const bytes = decodeBase64ToUint8Array(match[2]);
  if (bytes.length > 5 * 1024 * 1024) {
    throw new Error('حجم الصورة يتجاوز الحد المسموح (5 ميجابايت).');
  }
  const detectedMime = detectImageMimeFromMagicBytes(bytes);
  if (!detectedMime || detectedMime !== declaredMime) {
    throw new Error('محتوى الملف لا يطابق صورة صالحة بصيغة PNG أو JPG أو WebP.');
  }
  return { mime: detectedMime, bytes };
}
