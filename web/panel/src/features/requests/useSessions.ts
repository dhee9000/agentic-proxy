/**
 * Data hook for the Sessions tab: the per-session routing/cache audit from
 * GET /agentic/sessions. `reloadToken` re-runs the fetch on demand.
 */

import { useEffect } from 'react';
import { useAgenticSection } from '@/hooks/useAgenticSection';
import { agenticObservabilityApi } from '@/services/api/agenticObservability';

const fetchSessions = () => agenticObservabilityApi.sessions();

export function useSessions(connected: boolean, reloadToken: number) {
  const [state, reload] = useAgenticSection(connected, fetchSessions);
  useEffect(() => {
    void reload();
  }, [reload, reloadToken]);
  return state;
}
