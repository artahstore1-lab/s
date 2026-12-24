export function safeInternalPath(value: string | undefined, fallback: string): string {
  const clean = (value || '').trim();
  if (
    clean.startsWith('/') &&
    !clean.startsWith('//') &&
    !clean.includes('\\') &&
    !/[\u0000-\u001f\u007f]/.test(clean)
  ) {
    return clean;
  }
  return fallback;
}

export function safeImageUrl(value: string | undefined): string {
  const clean = (value || '').trim();
  if (
    clean.startsWith('/src/assets/') ||
    clean.startsWith('/assets/') ||
    clean.startsWith('/images/')
  ) {
    return clean;
  }
  try {
    const url = new URL(clean);
    if (
      url.protocol === 'https:' &&
      url.hostname.endsWith('.supabase.co') &&
      url.pathname.startsWith('/storage/v1/object/public/ertah-media/')
    ) {
      return url.toString();
    }
  } catch {
    return '';
  }
  return '';
}
