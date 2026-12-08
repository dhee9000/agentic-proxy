import { useCallback, useMemo, useState } from 'react';
import { apiKeyNameFingerprint, readApiKeyNames, saveApiKeyName } from '@/features/config/apiKeyNames';

/**
 * Browser-local nicknames for access keys, scoped to one hub (apiBase).
 * Shared by the API Keys page and the Config editor so both see the same names.
 */
export function useApiKeyNames(apiBase: string) {
  const [names, setNames] = useState(() => readApiKeyNames(apiBase));

  const refresh = useCallback(() => {
    const latest = readApiKeyNames(apiBase);
    setNames(latest);
    return latest;
  }, [apiBase]);

  const nameFor = useCallback(
    (apiKey: string): string | undefined => names[apiKeyNameFingerprint(apiBase, apiKey)],
    [apiBase, names]
  );

  /** Returns false when browser storage refused the write. */
  const rename = useCallback(
    (apiKey: string, name: string): boolean => {
      if (!saveApiKeyName(apiBase, apiKey, name)) return false;
      setNames(readApiKeyNames(apiBase));
      return true;
    },
    [apiBase]
  );

  return useMemo(() => ({ names, nameFor, rename, refresh }), [names, nameFor, rename, refresh]);
}
