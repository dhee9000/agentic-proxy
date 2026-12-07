/**
 * Playground page (agentic-proxy): send a prompt through the hub to any
 * catalog model with a client access key, streamed, and see which credential
 * served it and what it cost in tokens. Replaces hand-written curl checks.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Collapsible } from '@/components/ui/Collapsible';
import { Select } from '@/components/ui/Select';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { IconEye, IconEyeOff, IconRefreshCw, IconSidebarPlayground } from '@/components/ui/icons';
import headerStyles from '@/features/quota/components/QuotaHeader.module.scss';
import agenticStyles from '@/features/quota/components/QuotaHeaderAgentic.module.scss';
import type { PlaygroundError, PlaygroundTurnDetails } from '@/services/api/playground';
import { maskAccessKey } from './accessKey';
import { usePlayground, type ConversationTurn, type CredentialSummary } from './usePlayground';
import styles from './Playground.module.scss';

const formatMs = (value: number | undefined): string =>
  value === undefined ? '–' : value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;

const formatCount = (value: number | undefined): string =>
  value === undefined ? '–' : value.toLocaleString();

const errorHintKey = (error: PlaygroundError): string | null => {
  if (error.status === 401 || error.status === 403) return 'playground.hint_401';
  // The hub answers an unknown model with 400 + code model_not_found, not a bare 404.
  if (error.status === 404 || error.body.includes('model_not_found')) return 'playground.hint_404';
  if (error.status === 429) return 'playground.hint_429';
  if (error.status === 0) return 'playground.hint_network';
  return null;
};

function TurnDetails({
  details,
  credentials,
  showEmails,
}: {
  details: PlaygroundTurnDetails;
  credentials: Map<string, CredentialSummary>;
  showEmails: boolean;
}) {
  const { t } = useTranslation();
  const credential = details.trace?.authIndex ? credentials.get(details.trace.authIndex) : undefined;
  const credentialLabel = credential
    ? [credential.provider, credential.name, showEmails ? credential.email : undefined]
        .filter(Boolean)
        .join(' · ')
    : details.trace?.authIndex || undefined;
  const modelMismatch = details.returnedModel && details.returnedModel !== details.requestedModel;

  const rows: Array<[string, string | undefined, string?]> = [
    [t('playground.detail_model'), details.requestedModel],
    [
      t('playground.detail_model_returned'),
      details.returnedModel ?? '–',
      modelMismatch ? styles.detailWarn : undefined,
    ],
    [t('playground.detail_status'), String(details.status)],
    [t('playground.detail_latency'), formatMs(details.latencyMs)],
    [t('playground.detail_ttft'), formatMs(details.firstTokenMs)],
    [t('playground.detail_prompt_tokens'), formatCount(details.usage?.promptTokens)],
    [t('playground.detail_completion_tokens'), formatCount(details.usage?.completionTokens)],
    ...(details.usage?.cacheReadTokens !== undefined
      ? [[t('playground.detail_cache_read'), formatCount(details.usage.cacheReadTokens)] as [string, string]]
      : []),
    ...(details.usage?.reasoningTokens !== undefined
      ? [[t('playground.detail_reasoning_tokens'), formatCount(details.usage.reasoningTokens)] as [string, string]]
      : []),
    [t('playground.detail_finish'), details.finishReason ?? '–'],
    [t('playground.detail_credential'), credentialLabel ?? '–'],
    ...(details.provider ? [[t('playground.detail_provider'), details.provider] as [string, string]] : []),
  ];

  return (
    <Collapsible label={t('playground.turn_details')} className={styles.details} flush>
      <dl className={styles.detailGrid}>
        {rows.map(([label, value, cls]) => (
          <div key={label} className={styles.detailRow}>
            <dt>{label}</dt>
            <dd className={cls}>{value}</dd>
          </div>
        ))}
        <div className={styles.detailRow}>
          <dt>{t('playground.detail_request_id')}</dt>
          <dd>
            {details.requestId ? (
              <Link to={`/requests?id=${encodeURIComponent(details.requestId)}`} className={styles.requestLink}>
                {details.requestId}
              </Link>
            ) : (
              '–'
            )}
          </dd>
        </div>
        {details.trace && (
          <div className={styles.detailRow}>
            <dt>{t('playground.detail_trace')}</dt>
            <dd className={styles.detailMono}>{details.trace.raw}</dd>
          </div>
        )}
      </dl>
    </Collapsible>
  );
}

function TurnError({ error }: { error: PlaygroundError }) {
  const { t } = useTranslation();
  const hintKey = errorHintKey(error);
  return (
    <div className={styles.error} role="alert">
      <div className={styles.errorHead}>
        <span className={styles.errorStatus}>
          {error.status ? t('playground.error_status', { status: error.status }) : t('playground.error_failed')}
        </span>
        {hintKey && <span className={styles.errorHint}>{t(hintKey)}</span>}
      </div>
      <pre className={styles.errorBody}>{error.body || t('playground.error_empty_body')}</pre>
    </div>
  );
}

function Turn({
  turn,
  credentials,
  showEmails,
}: {
  turn: ConversationTurn;
  credentials: Map<string, CredentialSummary>;
  showEmails: boolean;
}) {
  const { t } = useTranslation();
  const isUser = turn.role === 'user';
  return (
    <article className={isUser ? styles.turnUser : styles.turnAssistant}>
      <header className={styles.turnRole}>
        {isUser ? t('playground.role_user') : t('playground.role_assistant')}
      </header>
      {turn.reasoning && (
        <Collapsible label={t('playground.reasoning')} className={styles.reasoning} flush>
          <pre className={styles.reasoningBody}>{turn.reasoning}</pre>
        </Collapsible>
      )}
      {(turn.content || turn.pending) && (
        <div className={styles.turnBody}>
          {turn.content}
          {turn.pending && <span className={styles.cursor} aria-hidden="true" />}
        </div>
      )}
      {turn.error && <TurnError error={turn.error} />}
      {turn.details && <TurnDetails details={turn.details} credentials={credentials} showEmails={showEmails} />}
    </article>
  );
}

export function PlaygroundPage() {
  const { t } = useTranslation();
  const pg = usePlayground();
  const [prompt, setPrompt] = useState('');
  const [panelOpen, setPanelOpen] = useState(true);
  const [showKey, setShowKey] = useState(false);
  const [showEmails, setShowEmails] = useState(false);
  const [modelQuery, setModelQuery] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const modelOptions = useMemo(() => {
    const query = modelQuery.trim().toLowerCase();
    const filtered = query
      ? pg.models.filter((model) => model.id.toLowerCase().includes(query))
      : pg.models;
    const options = filtered.map((model) => ({
      value: model.id,
      label: model.ownedBy ? `${model.id}  ·  ${model.ownedBy}` : model.id,
    }));
    // Keep the current selection visible even when the filter hides it.
    if (pg.settings.model && !options.some((option) => option.value === pg.settings.model)) {
      options.unshift({ value: pg.settings.model, label: pg.settings.model });
    }
    return options;
  }, [modelQuery, pg.models, pg.settings.model]);

  const keyOptions = useMemo(
    () => pg.configuredKeys.map((key) => ({ value: key, label: maskAccessKey(key) })),
    [pg.configuredKeys]
  );

  useEffect(() => {
    const node = listRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [pg.turns]);

  const canSend = Boolean(prompt.trim() && pg.accessKey.trim() && pg.settings.model) && !pg.busy;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend) return;
    const text = prompt;
    setPrompt('');
    void pg.send(text);
  };

  const onComposerKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };

  const lastDetails = [...pg.turns].reverse().find((turn) => turn.details)?.details;

  return (
    <div className={styles.page}>
      <header className={headerStyles.header}>
        <div className={headerStyles.copy}>
          <h1 className={headerStyles.title}>{t('playground.title')}</h1>
          <p className={headerStyles.meta}>
            <span className={pg.models.length ? headerStyles.metaLoaded : headerStyles.metaMuted}>
              {t('playground.meta_models', { count: pg.models.length })}
            </span>
            {lastDetails && (
              <>
                <span className={headerStyles.metaDot}>·</span>
                <span className={headerStyles.metaTotal}>
                  {t('playground.meta_last', {
                    latency: formatMs(lastDetails.latencyMs),
                    tokens: formatCount(lastDetails.usage?.totalTokens),
                  })}
                </span>
              </>
            )}
          </p>
        </div>
        <div className={headerStyles.actions}>
          <button
            type="button"
            className={agenticStyles.secondaryAction}
            aria-pressed={showEmails}
            onClick={() => setShowEmails((value) => !value)}
          >
            {showEmails ? <IconEyeOff size={14} /> : <IconEye size={14} />}
            {t(showEmails ? 'quota_management.hide_emails' : 'quota_management.show_emails')}
          </button>
          <button
            type="button"
            className={agenticStyles.secondaryAction}
            onClick={() => pg.clear()}
            disabled={pg.turns.length === 0}
          >
            {t('playground.clear')}
          </button>
          <button
            type="button"
            className={agenticStyles.secondaryAction}
            aria-pressed={panelOpen}
            onClick={() => setPanelOpen((value) => !value)}
          >
            {t(panelOpen ? 'playground.hide_settings' : 'playground.show_settings')}
          </button>
        </div>
      </header>

      <div className={panelOpen ? styles.body : styles.bodyWide}>
        <section className={styles.conversation} aria-label={t('playground.conversation')}>
          <div className={styles.messages} ref={listRef}>
            {pg.turns.length === 0 ? (
              <div className={styles.empty}>
                <IconSidebarPlayground size={22} />
                <p>{t('playground.empty')}</p>
              </div>
            ) : (
              pg.turns.map((turn) => (
                <Turn key={turn.id} turn={turn} credentials={pg.credentials} showEmails={showEmails} />
              ))
            )}
          </div>
          <form className={styles.composer} onSubmit={submit}>
            <textarea
              className={styles.composerInput}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={onComposerKey}
              placeholder={t('playground.composer_placeholder')}
              rows={3}
              aria-label={t('playground.composer_label')}
            />
            <div className={styles.composerActions}>
              <span className={styles.composerHint}>{t('playground.composer_hint')}</span>
              {pg.busy ? (
                <button type="button" className={agenticStyles.secondaryAction} onClick={pg.stop}>
                  {t('playground.stop')}
                </button>
              ) : (
                <button type="submit" className={headerStyles.primaryAction} disabled={!canSend}>
                  {t('playground.send')}
                </button>
              )}
            </div>
          </form>
        </section>

        {panelOpen && (
          <aside className={styles.settings} aria-label={t('playground.settings')}>
            <div className={styles.field}>
              <label htmlFor="pg-access-key">{t('playground.access_key')}</label>
              {keyOptions.length > 0 && (
                <Select
                  value={keyOptions.some((option) => option.value === pg.accessKey) ? pg.accessKey : ''}
                  options={keyOptions}
                  onChange={pg.setAccessKey}
                  placeholder={t('playground.access_key_pick')}
                  ariaLabel={t('playground.access_key_pick')}
                  size="sm"
                />
              )}
              <div className={styles.keyRow}>
                <input
                  id="pg-access-key"
                  className="input"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={pg.accessKey}
                  onChange={(event) => pg.setAccessKey(event.target.value)}
                  placeholder={t('playground.access_key_placeholder')}
                />
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => setShowKey((value) => !value)}
                  aria-label={t(showKey ? 'playground.hide_key' : 'playground.show_key')}
                >
                  {showKey ? <IconEyeOff size={14} /> : <IconEye size={14} />}
                </button>
              </div>
              <p className={styles.fieldNote}>{t('playground.access_key_note')}</p>
            </div>

            <div className={styles.field}>
              <div className={styles.fieldHead}>
                <label htmlFor="pg-model-filter">{t('playground.model')}</label>
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => void pg.reloadModels()}
                  disabled={pg.modelsLoading || !pg.accessKey.trim()}
                  aria-label={t('playground.reload_models')}
                >
                  <IconRefreshCw size={14} className={pg.modelsLoading ? headerStyles.spinning : undefined} />
                </button>
              </div>
              <input
                id="pg-model-filter"
                className="input"
                value={modelQuery}
                onChange={(event) => setModelQuery(event.target.value)}
                placeholder={t('playground.model_filter_placeholder')}
                disabled={pg.models.length === 0}
              />
              <Select
                value={pg.settings.model}
                options={modelOptions}
                onChange={(model) => pg.updateSettings({ model })}
                placeholder={t('playground.model_placeholder')}
                ariaLabel={t('playground.model')}
                disabled={pg.models.length === 0}
                size="sm"
              />
              {pg.modelsError && (
                <p className={styles.fieldError}>
                  {pg.modelsError.status
                    ? t('playground.models_error', { status: pg.modelsError.status })
                    : t('playground.models_error_network')}
                </p>
              )}
              {!pg.modelsError && !pg.accessKey.trim() && (
                <p className={styles.fieldNote}>{t('playground.models_need_key')}</p>
              )}
            </div>

            <div className={styles.field}>
              <label htmlFor="pg-system">{t('playground.system_prompt')}</label>
              <textarea
                id="pg-system"
                className={styles.systemInput}
                rows={4}
                value={pg.settings.systemPrompt}
                onChange={(event) => pg.updateSettings({ systemPrompt: event.target.value })}
                placeholder={t('playground.system_prompt_placeholder')}
              />
            </div>

            <div className={styles.fieldPair}>
              <div className={styles.field}>
                <label htmlFor="pg-max-tokens">{t('playground.max_tokens')}</label>
                <input
                  id="pg-max-tokens"
                  className="input"
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={pg.settings.maxTokens}
                  onChange={(event) => pg.updateSettings({ maxTokens: event.target.value })}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="pg-temperature">{t('playground.temperature')}</label>
                <input
                  id="pg-temperature"
                  className="input"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  inputMode="decimal"
                  value={pg.settings.temperature}
                  onChange={(event) => pg.updateSettings({ temperature: event.target.value })}
                  placeholder={t('playground.temperature_placeholder')}
                />
              </div>
            </div>

            <div className={styles.field}>
              <ToggleSwitch
                checked={pg.settings.stream}
                onChange={(stream) => pg.updateSettings({ stream })}
                label={t('playground.stream')}
              />
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

export default PlaygroundPage;
