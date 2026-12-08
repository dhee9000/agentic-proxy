import { isValidApiKeyCharset } from '@/utils/validation';

export type ApiKeyInputError = 'empty' | 'invalid' | 'duplicate';

/**
 * Shared validation for a typed or pasted access key. Callers map the code to
 * their own message so the Config editor keeps its existing copy.
 */
export function validateApiKeyInput(value: string, existing: readonly string[] = []): ApiKeyInputError | null {
  const trimmed = value.trim();
  if (!trimmed) return 'empty';
  if (!isValidApiKeyCharset(trimmed)) return 'invalid';
  if (existing.includes(trimmed)) return 'duplicate';
  return null;
}
