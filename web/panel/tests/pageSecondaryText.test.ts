// Secondary text on the dashboard and system pages: definitions live in InfoTips after their
// labels, restating subtitles and descriptions are gone, and destructive-action notes stay
// visible. Static markup only; hover, focus and tap behaviour and the visual layout need a
// browser.

import { afterAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../src/i18n/index';
import { DashboardPage } from '../src/features/dashboard/DashboardPage';
import { SystemPage } from '../src/pages/SystemPage';

// Injected by Vite at build time; the system page reads it during render.
(globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = '0.0.0-test';

const initialLanguage = i18n.language;
afterAll(async () => {
  await i18n.changeLanguage(initialLanguage);
});

const renderPage = (component: () => ReturnType<typeof createElement> | null) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, createElement(component)));
const infoTipNames = (html: string) =>
  (html.match(/<button\b[^>]*data-info-tip=""[^>]*>/g) ?? []).map(
    (tag) => tag.match(/aria-label="([^"]*)"/)?.[1]
  );
const read = (path: string) => readFileSync(path, 'utf8');

const stripSvg = (html: string) => html.replace(/<svg\b[\s\S]*?<\/svg>/g, '<svg/>');
/** Markup of the first element opened by `marker` up to the end of its section. */
const sectionFrom = (html: string, marker: string) => {
  const rest = html.slice(html.indexOf(marker));
  return rest.slice(0, rest.indexOf('</section>'));
};

describe('dashboard', () => {
  test('hero keeps the verdict title, glass panel and pulse; KPI cards are label, number, context', async () => {
    await i18n.changeLanguage('en');
    const html = renderPage(DashboardPage);
    expect(infoTipNames(html)).toEqual([]);
    expect(html).toMatch(/<h1[^>]*>Waiting to connect<span[^>]*>\.<\/span><\/h1>/);
    expect(html).toContain(`>${i18n.t('dashboard.hero_requests_label')}</span>`);

    const kpis = stripSvg(sectionFrom(html, `aria-label="${i18n.t('dashboard_v2.kpi_aria')}"`));
    const cards = kpis.match(/<article\b[\s\S]*?<\/article>/g) ?? [];
    expect(cards).toHaveLength(5);
    for (const card of cards) {
      expect(card).toMatch(
        /^<article[^>]*><span>[^<]+<\/span><span><strong>[^<]+<\/strong><\/span><span>[^<]+<\/span>/
      );
    }
    expect(cards[0]).toContain(`>${i18n.t('dashboard_v2.kpi_requests')}</span>`);
    expect(cards[1]).toContain(`>${i18n.t('dashboard_v2.kpi_success_rate')}</span>`);
    expect(cards[4]).toContain(`>${i18n.t('dashboard_v2.credentials_empty')}</span>`);
  });

  test('panel headers are a title with a meta line or link; empty states speak in the product voice', async () => {
    await i18n.changeLanguage('en');
    const html = stripSvg(renderPage(DashboardPage));
    for (const title of ['quota_title', 'live_title', 'recent_title']) {
      expect(html).toMatch(
        new RegExp(`<header[^>]*><h2>${i18n.t(`dashboard_v2.${title}`)}</h2>(<span>|<a )`)
      );
    }
    expect(html).toContain(`<p>${i18n.t('dashboard_v2.quota_empty')}</p>`);
    expect(html).toContain(`<p>${i18n.t('dashboard_v2.live_empty')}</p>`);
    expect(html).not.toContain('No data');
    expect(read('src/features/dashboard/DashboardPage.tsx')).not.toContain('description:');
  });
});

describe('system page', () => {
  test('the models card explains its two buttons in an InfoTip and a tooltip', async () => {
    await i18n.changeLanguage('en');
    const html = renderPage(SystemPage);
    expect(infoTipNames(html)).toEqual([
      `More information about ${i18n.t('system_info.models_title')}`,
    ]);
    expect(html).toContain(`hidden="">${i18n.t('system_info.models_desc')}</span>`);
    // No native titles on the two model buttons: the catalog hint moved into a Tooltip.
    const actions = html.slice(
      html.indexOf(i18n.t('system_info.models_title')),
      html.indexOf(i18n.t('system_info.models_catalog_refresh_button'))
    );
    expect(actions).not.toMatch(/<button[^>]*title=/);
    expect(html).not.toContain(`title="${i18n.t('system_info.models_catalog_refresh_hint')}"`);
    expect(read('src/pages/SystemPage.tsx')).toMatch(
      /<Tooltip content=\{t\('system_info\.models_catalog_refresh_hint'\)\}>\s*<Button/
    );
  });

  test('the about card attributes the upstream once; the destructive clear-login note stays visible', async () => {
    await i18n.changeLanguage('en');
    const html = stripSvg(renderPage(SystemPage));
    const upstream = html.match(/<a[^>]*href="https:\/\/github\.com\/router-for-me\/CLIProxyAPI"[^>]*>/g) ?? [];
    expect(upstream).toHaveLength(1);
    expect(html).toContain(i18n.t('system_info.upstream'));
    // The upstream repositories are attribution, not product identity: no link cards remain.
    expect(html).not.toContain('Cli-Proxy-API-Management-Center');
    expect(html).toMatch(new RegExp(`<p[^>]*>${i18n.t('system_info.clear_login_desc')}</p>`));
  });
});
