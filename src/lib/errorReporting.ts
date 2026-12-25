export function reportClientError(scope: string, error: unknown): void {
  const name = error instanceof Error ? error.name : 'UnknownError';
  // Deliberately omit message/stack/URL/user data: they can contain PII or tokens.
  console.error('[ertah]', scope.slice(0, 60), name.slice(0, 60));
}
