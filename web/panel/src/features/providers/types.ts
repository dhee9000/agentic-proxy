/**
 * Provider workbench view model (normalizes each brand's heterogeneous config).
 */

import type { ProviderSource } from '@/types';
import type { MemberModes } from '@/services/api/nativeProviderGroups';
import type { ThinkingLevel } from './thinkingLevels';
import type { RuntimePolicyDraft } from './runtimePolicy';
import type { ModelOptionsInput } from './modelOptions';
import type { NativeKeyOptions, ProviderBehaviorOptions } from '@/types/provider';

export type ProviderBrand =
  | 'gemini'
  | 'interactions'
  | 'codex'
  | 'meta'
  | 'xai'
  | 'claude'
  | 'vertex'
  | 'openaiCompatibility';

export const PROVIDER_SORT_BY_VALUES = ['name', 'priority', 'recent-success'] as const;
export type ProviderSortBy = (typeof PROVIDER_SORT_BY_VALUES)[number];

export const SORT_DIR_VALUES = ['asc', 'desc'] as const;
export type SortDir = (typeof SORT_DIR_VALUES)[number];

export type ProviderResourceSelector =
  | { brand: 'gemini'; apiKey: string; baseUrl?: string; index: number }
  | { brand: 'interactions'; apiKey: string; baseUrl?: string; index: number }
  | { brand: 'codex'; apiKey: string; baseUrl?: string; index: number }
  | { brand: 'meta'; apiKey: string; baseUrl?: string; index: number }
  | { brand: 'xai'; apiKey: string; baseUrl?: string; index: number }
  | { brand: 'claude'; apiKey: string; baseUrl?: string; index: number }
  | { brand: 'vertex'; apiKey: string; baseUrl?: string; index: number }
  | { brand: 'openaiCompatibility'; name: string; index: number };

export interface ProviderResourceFlags {
  cloakEnabled?: boolean;
  claudeCodeCliProfile?: boolean;
  websockets?: boolean;
  protocols?: string[];
}

export interface ProviderResource {
  /** Stable id used as React key and for selection state. */
  id: string;
  brand: ProviderBrand;
  /** Index in the original array. */
  originalIndex: number;
  /** Display name for the key column (OpenAI: name, others: null). */
  name: string | null;
  /** Fallback display text (masked API key or placeholder). */
  identifier: string;
  /** Masked API key preview for display. */
  apiKeyPreview: string | null;
  /** Real apiKey for the selector; OpenAI returns null because it has several keys. */
  apiKey: string | null;
  authIndex: string | null;
  baseUrl: string | null;
  proxyUrl: string | null;
  prefix: string | null;
  modelCount: number;
  /** Deduplicated model names for filtering and search. */
  models: string[];
  /** Sort priority, 0 when not configured. */
  priority: number;
  headerCount: number;
  excludedModelCount: number;
  /** Only meaningful for OpenAI; kept but hidden for other brands. */
  apiKeyEntryCount: number;
  /** Disabled flag (each brand has its own rule). */
  disabled: boolean;
  /** Extra capability flags. */
  flags: ProviderResourceFlags;
  /** Selector used by delete and update. */
  selector: ProviderResourceSelector;
  /** Raw backend config used to initialize the sheet form. */
  raw: unknown;
}

export interface NativeSection {
  source: ProviderSource;
  name: string;
  baseUrl?: string;
  prefix?: string;
  keyCount: number;
  members: ProviderResource[];
}

export interface ProviderGroup {
  nativeSections?: NativeSection[];
  id: ProviderBrand;
  resources: ProviderResource[];
}

export interface ProviderSnapshot {
  fetchedAt: string;
  groups: ProviderGroup[];
}

/**
 * Shared sheet form values.
 * Gemini/Codex/Claude/Vertex/OpenAI share the base fields and enable their own advanced areas.
 */
export interface ModelEntryInput extends ModelOptionsInput {
  /** Only used by the OAuth alias editor. */
  fork?: boolean;
  sourceIndex?: number | null;
  name: string;
  alias?: string;
  priority?: number;
  image?: boolean;
  /** Original backend value, preserved until the standard-level selector is changed. */
  thinkingJson?: string;
  thinkingLevels?: ThinkingLevel[];
  thinkingLevelsTouched?: boolean;
}

export interface ApiKeyEntryInput {
  sourceIndex?: number;
  apiKey: string;
  existingApiKey?: string;
  savedProxyUrl?: string;
  proxyUrl: string;
  weight?: number;
  authIndex?: string;
}

export interface CloakInput {
  mode: string;
  strictMode: boolean;
  sensitiveWordsText: string;
  sensitiveWordsReplace: Record<string, string>;
  sensitivePatternsReplace: { pattern: string; replacement: string }[];
  cacheUserId: boolean;
}

export interface ProviderEntryFormInput extends ProviderBehaviorOptions, NativeKeyOptions {
  memberModes?: MemberModes;
  /** On OpenAI create the key is passed only through apiKeyEntries. */
  apiKey: string;
  /** Required for OpenAI, hidden for other brands. */
  name: string;
  baseUrl: string;
  proxyUrl: string;
  prefix: string;
  disabled: boolean;
  disableCooling?: boolean;
  runtimePolicy?: RuntimePolicyDraft;
  priority?: number;
  weight?: number;

  /** Advanced section. */
  models: ModelEntryInput[];
  headers: Array<{ key: string; value: string }>;
  excludedModelsText: string;

  /** Codex only. */
  websockets?: boolean;
  /** Claude only. */
  cloak?: CloakInput;
  fingerprintProfile?: string;
  /** Temporary selection for connectivity tests only; never persisted in backend config. */
  testModel?: string;
  apiKeyEntries?: ApiKeyEntryInput[];
}
