/**
 * Right-side detail drawer for one archived request: metadata grid, then the
 * request and response bodies (pretty JSON when parseable), headers, and the
 * upstream exchange list. Every block is collapsible and copyable.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sheet } from '@/components/ui/Sheet';
import { IconCheck, IconChevronDown, IconChevronUp, IconCopy } from '@/components/ui/icons';
import { copyToClipboard } from '@/utils/clipboard';
import { parseClickHouseTime, type AgenticRequestDetail } from '@/services/api/agenticRequests';
import type { RequestDetailState } from './useRequests';
import {
  accountLabel,
  formatBytesShort,
  formatClock,
  formatInt,
  formatMs,
  formatUsd,
  keyLabel,
  prettyBody,
  rowCost,
  statusTone,
} from './format';
import styles from './Requests.module.scss';

interface RequestDrawerProps {
  open: boolean;
  onClose: () => void;
  state: RequestDetailState;
  showEmails: boolean;
  locale?: string;
}

interface BodyBlockProps {
  title: string;
  raw: string | null | undefined;
  defaultOpen?: boolean;
}

function BodyBlock({ title, raw, defaultOpen = false }: BodyBlockProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const body = prettyBody(raw);
  const empty = !raw;

  const copy = async () => {
    if (!raw) return;
    const ok = await copyToClipboard(raw);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };

  return (
    <section className={styles.block}>
      <header className={styles.blockHeader}>
        <button type="button" className={styles.blockToggle} onClick={() => setOpen((prev) => !prev)} aria-expanded={open}>
          {open ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
          <span>{title}</span>
          <span className={styles.blockMeta}>
            {empty ? t('requests.body_empty') : `${formatBytesShort(raw.length)}${body.json ? ' · JSON' : ''}`}
          </span>
        </button>
        <button type="button" className={styles.copyButton} onClick={() => void copy()} disabled={empty}>
          {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
          {copied ? t('requests.copied') : t('requests.copy')}
        </button>
      </header>
      {open && !empty && (
        <pre className={styles.pre}>
          {body.text}
          {body.truncated ? `\n…${t('requests.body_truncated')}` : ''}
        </pre>
      )}
    </section>
  );
}

function Meta({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className={styles.metaItem}>
      <dt>{label}</dt>
      <dd className={mono ? styles.mono : undefined} title={value}>
        {value || '—'}
      </dd>
    </div>
  );
}

export function RequestDrawer({ open, onClose, state, showEmails, locale }: RequestDrawerProps) {
  const { t } = useTranslation();
  const detail: AgenticRequestDetail | null = state.detail;
  const ts = detail ? parseClickHouseTime(detail.ts) : null;
  const tone = detail ? statusTone(detail) : 'muted';
  const toneClass = { ok: styles.statusOk, warn: styles.statusWarn, bad: styles.statusBad, muted: styles.statusMuted }[tone];

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="xl"
      eyebrow={t('requests.drawer_eyebrow')}
      title={
        detail ? (
          <span className={styles.drawerTitle}>
            <span className={`${styles.statusChip} ${toneClass}`}>{detail.status || '—'}</span>
            <span>{detail.model || detail.path}</span>
          </span>
        ) : (
          t('requests.drawer_title')
        )
      }
      description={detail && ts !== null ? `${formatClock(ts, locale, true)} · ${detail.request_id}` : undefined}
      className={styles.drawer}
    >
      {state.loading && <p className={styles.loadingNote}>{t('requests.loading')}</p>}
      {state.error && (
        <div className={styles.errorLine} role="alert">
          {state.error}
        </div>
      )}
      {detail && (
        <div className={styles.drawerBody}>
          <dl className={styles.metaGrid}>
            <Meta label={t('requests.meta_provider')} value={detail.provider} />
            <Meta label={t('requests.meta_account')} value={accountLabel(detail, showEmails)} />
            <Meta label={t('requests.meta_model')} value={detail.model} />
            <Meta label={t('requests.meta_response_model')} value={detail.response_model} />
            <Meta label={t('requests.meta_route')} value={`${detail.method} ${detail.path}`} mono />
            <Meta label={t('requests.meta_transport')} value={detail.transport} />
            <Meta label={t('requests.meta_client')} value={detail.client} />
            <Meta label={t('requests.meta_key')} value={keyLabel(detail.api_key_hash)} mono />
            <Meta label={t('requests.meta_session')} value={detail.session_id} mono />
            <Meta label={t('requests.meta_ip')} value={detail.client_ip} mono />
            <Meta label={t('requests.meta_latency')} value={formatMs(detail.latency_ms)} />
            <Meta label={t('requests.meta_ttft')} value={formatMs(detail.ttft_ms)} />
            <Meta label={t('requests.meta_upstream_status')} value={detail.upstream_status ? String(detail.upstream_status) : ''} />
            <Meta label={t('requests.meta_failure')} value={detail.failure_code} />
            <Meta label={t('requests.meta_input')} value={formatInt(detail.input_tokens)} />
            <Meta label={t('requests.meta_output')} value={formatInt(detail.output_tokens)} />
            <Meta label={t('requests.meta_reasoning')} value={formatInt(detail.reasoning_tokens)} />
            <Meta label={t('requests.meta_cache_read')} value={formatInt(detail.cache_read_tokens)} />
            <Meta label={t('requests.meta_cache_write')} value={formatInt(detail.cache_write_tokens)} />
            <Meta label={t('requests.meta_total')} value={formatInt(detail.total_tokens)} />
            <Meta
              label={t('requests.meta_cost')}
              value={rowCost(detail) === null ? t('requests.cost_unpriced') : formatUsd(rowCost(detail))}
            />
          </dl>

          {detail.error && (
            <div className={styles.errorLine} role="note">
              {detail.error}
            </div>
          )}

          <BodyBlock title={t('requests.block_request_body')} raw={detail.request_body} defaultOpen />
          <BodyBlock title={t('requests.block_response_body')} raw={detail.response_body} defaultOpen />
          <BodyBlock title={t('requests.block_request_headers')} raw={detail.request_headers} />
          <BodyBlock title={t('requests.block_response_headers')} raw={detail.response_headers} />
          {detail.quota_signals && <BodyBlock title={t('requests.block_quota_signals')} raw={detail.quota_signals} />}

          <h3 className={styles.sectionTitle}>
            {t('requests.block_upstream')}{' '}
            <span className={styles.blockMeta}>{t('requests.upstream_count', { count: detail.upstream?.length ?? 0 })}</span>
          </h3>
          {(detail.upstream ?? []).length === 0 && <p className={styles.loadingNote}>{t('requests.upstream_empty')}</p>}
          {(detail.upstream ?? []).map((exchange, index) => (
            <div key={index} className={styles.exchange}>
              <div className={styles.exchangeHead}>
                <span className={styles.mono}>#{index + 1}</span>
                <span className={`${styles.statusChip} ${exchange.status >= 400 ? styles.statusBad : styles.statusOk}`}>
                  {exchange.status || '—'}
                </span>
              </div>
              <BodyBlock title={t('requests.block_upstream_request')} raw={exchange.request} />
              <BodyBlock title={t('requests.block_upstream_response')} raw={exchange.response} />
            </div>
          ))}
        </div>
      )}
    </Sheet>
  );
}
