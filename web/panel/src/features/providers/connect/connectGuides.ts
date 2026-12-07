import type { ProviderBrand } from '../types';

/** Binary name as built by the Makefile and used by the ops scripts. */
export const HUB_BINARY = './cli-proxy-api';

export type ConnectGuideId =
  'claude' | 'codex' | 'vertex' | 'gemini' | 'kimi' | 'xai' | 'antigravity' | 'copilot';

export interface ConnectGuideLink {
  /** Label key under `connect.links`. */
  key: string;
  href: string;
}

export interface ConnectGuide {
  id: ConnectGuideId;
  /** Number of `connect.guides.<id>.step_N` messages. */
  steps: number;
  /** Hub CLI flag that performs the login or import, shown as a copyable command. */
  flag?: string;
  links: ConnectGuideLink[];
}

export const CONNECT_GUIDES: Record<ConnectGuideId, ConnectGuide> = {
  claude: {
    id: 'claude',
    steps: 2,
    flag: '-claude-login',
    links: [{ key: 'anthropic_console', href: 'https://console.anthropic.com/settings/keys' }],
  },
  codex: {
    id: 'codex',
    steps: 2,
    flag: '-codex-login',
    links: [{ key: 'openai_platform', href: 'https://platform.openai.com/api-keys' }],
  },
  vertex: {
    id: 'vertex',
    steps: 4,
    flag: '-vertex-import service-account.json',
    links: [
      {
        key: 'gcp_service_accounts',
        href: 'https://console.cloud.google.com/iam-admin/serviceaccounts',
      },
      {
        key: 'gcp_vertex_api',
        href: 'https://console.cloud.google.com/apis/library/aiplatform.googleapis.com',
      },
    ],
  },
  gemini: {
    id: 'gemini',
    steps: 2,
    links: [{ key: 'ai_studio', href: 'https://aistudio.google.com/app/apikey' }],
  },
  kimi: {
    id: 'kimi',
    steps: 3,
    flag: '-kimi-ai-login',
    links: [
      { key: 'kimi_console', href: 'https://www.kimi.ai/code/console' },
      { key: 'moonshot_platform', href: 'https://platform.kimi.ai' },
    ],
  },
  xai: {
    id: 'xai',
    steps: 2,
    flag: '-xai-login',
    links: [{ key: 'xai_console', href: 'https://console.x.ai' }],
  },
  antigravity: { id: 'antigravity', steps: 1, flag: '-antigravity-login', links: [] },
  copilot: { id: 'copilot', steps: 1, flag: '-copilot-login', links: [] },
};

/** Full command for the copy chip, or null when the guide has no CLI step. */
export const connectCommand = (guide: ConnectGuide): string | null =>
  guide.flag ? `${HUB_BINARY} ${guide.flag}` : null;

/** Providers page brand panels that have guidance. */
export const GUIDE_FOR_BRAND: Partial<Record<ProviderBrand, ConnectGuideId>> = {
  claude: 'claude',
  codex: 'codex',
  vertex: 'vertex',
  gemini: 'gemini',
  interactions: 'gemini',
  xai: 'xai',
};

/** OAuth tiles that have guidance, by built-in provider id. */
export const GUIDE_FOR_OAUTH_PROVIDER: Record<string, ConnectGuideId> = {
  anthropic: 'claude',
  codex: 'codex',
  kimi: 'kimi',
  'kimi-ai': 'kimi',
  xai: 'xai',
  antigravity: 'antigravity',
  copilot: 'copilot',
};
