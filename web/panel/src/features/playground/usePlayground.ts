/**
 * Playground state: conversation, in-flight stream, settings and the model
 * catalog. Conversation lives in memory only; the access key survives a
 * reload through sessionStorage (this tab only).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@/stores';
import { apiKeysApi } from '@/services/api/apiKeys';
import { authFilesApi } from '@/services/api/authFiles';
import {
  isPlaygroundError,
  playgroundApi,
  type PlaygroundError,
  type PlaygroundModel,
  type PlaygroundTurnDetails,
} from '@/services/api/playground';
import { readStoredAccessKey, writeStoredAccessKey } from './accessKey';

export interface ConversationTurn {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  /** Present on assistant turns once the response finished. */
  details?: PlaygroundTurnDetails;
  error?: PlaygroundError;
  /** True while the assistant turn is still streaming. */
  pending?: boolean;
}

export interface PlaygroundSettings {
  model: string;
  systemPrompt: string;
  maxTokens: string;
  temperature: string;
  stream: boolean;
}

export interface CredentialSummary {
  name: string;
  provider?: string;
  email?: string;
}

const DEFAULT_SETTINGS: PlaygroundSettings = {
  model: '',
  systemPrompt: '',
  maxTokens: '1024',
  temperature: '',
  stream: true,
};

const parseOptionalNumber = (value: string): number | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
};

let turnCounter = 0;
const nextTurnId = () => (turnCounter += 1);

export function usePlayground() {
  const apiBase = useAuthStore((state) => state.apiBase);
  const connectionStatus = useAuthStore((state) => state.connectionStatus);
  const connected = connectionStatus === 'connected';

  const [accessKey, setAccessKeyState] = useState<string>(() => readStoredAccessKey());
  const [configuredKeys, setConfiguredKeys] = useState<string[]>([]);
  const [settings, setSettings] = useState<PlaygroundSettings>(DEFAULT_SETTINGS);
  const [models, setModels] = useState<PlaygroundModel[]>([]);
  const [modelsError, setModelsError] = useState<PlaygroundError | null>(null);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [credentials, setCredentials] = useState<Map<string, CredentialSummary>>(new Map());
  const abortRef = useRef<AbortController | null>(null);

  const setAccessKey = useCallback((value: string) => {
    setAccessKeyState(value);
    writeStoredAccessKey(value);
  }, []);

  const updateSettings = useCallback((patch: Partial<PlaygroundSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  // Configured client keys from the management API, so the owner can pick instead of pasting.
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    apiKeysApi
      .list()
      .then((keys) => {
        if (!cancelled) setConfiguredKeys(keys.filter(Boolean));
      })
      .catch(() => {
        if (!cancelled) setConfiguredKeys([]);
      });
    return () => {
      cancelled = true;
    };
  }, [connected]);

  // Credential names keyed by auth index, used to label the serving credential in Turn Details.
  useEffect(() => {
    if (!connected) return;
    let cancelled = false;
    authFilesApi
      .list()
      .then((response) => {
        if (cancelled) return;
        const map = new Map<string, CredentialSummary>();
        for (const file of response.files ?? []) {
          const index = file.authIndex;
          if (index === null || index === undefined || index === '') continue;
          map.set(String(index), { name: file.name, provider: file.provider, email: file.email });
        }
        setCredentials(map);
      })
      .catch(() => {
        // Labels are a nicety; the raw auth index still shows.
      });
    return () => {
      cancelled = true;
    };
  }, [connected]);

  const loadModels = useCallback(async () => {
    const key = accessKey.trim();
    if (!key || !apiBase) {
      setModels([]);
      return;
    }
    setModelsLoading(true);
    setModelsError(null);
    try {
      const list = await playgroundApi.listModels(apiBase, key);
      setModels(list);
      setSettings((prev) =>
        prev.model && list.some((entry) => entry.id === prev.model)
          ? prev
          : { ...prev, model: list[0]?.id ?? '' }
      );
    } catch (error) {
      setModels([]);
      setModelsError(
        isPlaygroundError(error)
          ? error
          : { status: 0, body: error instanceof Error ? error.message : String(error) }
      );
    } finally {
      setModelsLoading(false);
    }
  }, [accessKey, apiBase]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const clear = useCallback(() => {
    stop();
    setTurns([]);
  }, [stop]);

  const send = useCallback(
    async (prompt: string) => {
      const text = prompt.trim();
      const key = accessKey.trim();
      if (!text || !key || !settings.model || busy) return;

      const history = turns
        .filter((turn) => !turn.error && turn.content)
        .map((turn) => ({ role: turn.role, content: turn.content }));
      const messages = [
        ...(settings.systemPrompt.trim()
          ? [{ role: 'system' as const, content: settings.systemPrompt.trim() }]
          : []),
        ...history,
        { role: 'user' as const, content: text },
      ];

      const userTurn: ConversationTurn = { id: nextTurnId(), role: 'user', content: text };
      const assistantId = nextTurnId();
      setTurns((prev) => [
        ...prev,
        userTurn,
        { id: assistantId, role: 'assistant', content: '', pending: true },
      ]);
      setBusy(true);

      const controller = new AbortController();
      abortRef.current = controller;
      const patchAssistant = (patch: (turn: ConversationTurn) => ConversationTurn) => {
        setTurns((prev) => prev.map((turn) => (turn.id === assistantId ? patch(turn) : turn)));
      };

      try {
        const details = await playgroundApi.complete(
          apiBase,
          key,
          {
            model: settings.model,
            messages,
            maxTokens: parseOptionalNumber(settings.maxTokens),
            temperature: parseOptionalNumber(settings.temperature),
            stream: settings.stream,
          },
          {
            onContent: (delta) =>
              patchAssistant((turn) => ({ ...turn, content: turn.content + delta })),
            onReasoning: (delta) =>
              patchAssistant((turn) => ({ ...turn, reasoning: (turn.reasoning ?? '') + delta })),
          },
          controller.signal
        );
        patchAssistant((turn) => ({ ...turn, pending: false, details }));
      } catch (error) {
        const aborted = controller.signal.aborted;
        const playgroundError: PlaygroundError = isPlaygroundError(error)
          ? error
          : {
              status: 0,
              body: aborted
                ? 'Stopped.'
                : error instanceof Error
                  ? error.message
                  : String(error),
            };
        patchAssistant((turn) => ({
          ...turn,
          pending: false,
          error: aborted && turn.content ? undefined : playgroundError,
        }));
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setBusy(false);
      }
    },
    [accessKey, apiBase, busy, settings, turns]
  );

  useEffect(() => () => abortRef.current?.abort(), []);

  return {
    connected,
    accessKey,
    setAccessKey,
    configuredKeys,
    settings,
    updateSettings,
    models,
    modelsLoading,
    modelsError,
    reloadModels: loadModels,
    turns,
    busy,
    send,
    stop,
    clear,
    credentials,
  };
}
