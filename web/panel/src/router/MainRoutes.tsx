import { Suspense, lazy } from 'react';
import { Navigate, useRoutes, type Location } from 'react-router-dom';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { ProvidersWorkbenchPage } from '@/features/providers/ProvidersWorkbenchPage';
import { AuthFilesPage } from '@/features/authFiles/AuthFilesPage';
import { AuthFilesOAuthExcludedEditPage } from '@/pages/AuthFilesOAuthExcludedEditPage';
import { AuthFilesOAuthModelAliasEditPage } from '@/pages/AuthFilesOAuthModelAliasEditPage';
import { OAuthPage } from '@/features/oauth/OAuthPage';
import { QuotaPage } from '@/features/quota/QuotaPage';
import { RoutingPage } from '@/features/routing/RoutingPage';
import { PluginResourcePage } from '@/features/plugins/PluginResourcePage';
import { PluginsPage } from '@/features/plugins/PluginsPage';
import { PLUGINS_STORE_PATH } from '@/features/plugins/pluginsView';
import { ConfigPage } from '@/features/config/ConfigPage';
import { LogsPage } from '@/features/logs/LogsPage';
import { SystemPage } from '@/pages/SystemPage';
import { useAuthStore } from '@/stores';

// agentic-proxy: loaded on demand so the stock pages do not pay for it.
const HubHealthPage = lazy(() => import('@/features/health/HubHealthPage'));
const PlaygroundPage = lazy(() => import('@/features/playground/PlaygroundPage'));
const RequestsPage = lazy(() => import('@/features/requests/RequestsPage'));
const InsightsPage = lazy(() => import('@/features/insights/InsightsPage'));
const ApiKeysPage = lazy(() => import('@/features/apiKeys/ApiKeysPage'));
const LivePage = lazy(() => import('@/features/live/LivePage'));
const CostsPage = lazy(() => import('@/features/costs/CostsPage'));

const createMainRoutes = (supportsPlugin: boolean) => [
  { path: '/', element: <DashboardPage /> },
  { path: '/dashboard', element: <DashboardPage /> },
  { path: '/live', element: <Suspense fallback={null}><LivePage /></Suspense> },
  { path: '/playground', element: <Suspense fallback={null}><PlaygroundPage /></Suspense> },
  { path: '/settings', element: <Navigate to="/config" replace /> },
  {
    path: '/api-keys',
    element: (
      <Suspense fallback={null}>
        <ApiKeysPage />
      </Suspense>
    ),
  },
  { path: '/ai-providers', element: <ProvidersWorkbenchPage /> },
  { path: '/ai-providers/*', element: <Navigate to="/ai-providers" replace /> },
  { path: '/auth-files', element: <AuthFilesPage /> },
  { path: '/auth-files/oauth-excluded', element: <AuthFilesOAuthExcludedEditPage /> },
  { path: '/auth-files/oauth-model-alias', element: <AuthFilesOAuthModelAliasEditPage /> },
  { path: '/oauth', element: <OAuthPage /> },
  { path: '/routing', element: <RoutingPage /> },
  { path: '/quota', element: <QuotaPage /> },
  {
    path: '/requests',
    element: (
      <Suspense fallback={null}>
        <RequestsPage />
      </Suspense>
    ),
  },
  {
    path: '/insights',
    element: (
      <Suspense fallback={null}>
        <InsightsPage />
      </Suspense>
    ),
  },
  {
    path: '/costs',
    element: (
      <Suspense fallback={null}>
        <CostsPage />
      </Suspense>
    ),
  },
  ...(supportsPlugin
    ? [
        { path: '/plugin-pages/:pluginId/:menuIndex', element: <PluginResourcePage /> },
        { path: '/plugins', element: <PluginsPage /> },
        // The store is now the Store view of the plugins page; keep old links working.
        { path: '/plugin-store', element: <Navigate to={PLUGINS_STORE_PATH} replace /> },
        { path: '/plugins/*', element: <Navigate to="/plugins" replace /> },
      ]
    : [
        { path: '/plugin-pages/*', element: <Navigate to="/" replace /> },
        { path: '/plugins/*', element: <Navigate to="/" replace /> },
        { path: '/plugin-store', element: <Navigate to="/" replace /> },
      ]),
  { path: '/config', element: <ConfigPage /> },
  {
    path: '/health',
    element: (
      <Suspense fallback={null}>
        <HubHealthPage />
      </Suspense>
    ),
  },
  // The Observability page was split into Routing, Requests and Hub Health.
  { path: '/observability', element: <Navigate to="/health" replace /> },
  { path: '/logs', element: <LogsPage /> },
  { path: '/system', element: <SystemPage /> },
  { path: '*', element: <Navigate to="/" replace /> },
];

export function MainRoutes({ location }: { location?: Location }) {
  const supportsPlugin = useAuthStore((state) => state.supportsPlugin);
  return useRoutes(createMainRoutes(supportsPlugin), location);
}
