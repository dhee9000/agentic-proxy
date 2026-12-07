/**
 * Data hook for the Requests page: cursor-paginated list plus a lazily loaded
 * detail for the selected row. Three terminal states besides data: the sink
 * is disabled, ClickHouse is unreachable, or the backend lacks the endpoint.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { isAgenticNotFound } from '@/services/api/agenticQuota';
import {
  agenticRequestsApi,
  isClickHouseUnavailable,
  isQueryDisabled,
  type AgenticRequestDetail,
  type AgenticRequestRow,
  type PeriodSelection,
  type RequestFilters,
} from '@/services/api/agenticRequests';
import { isPeriodReady, periodKey } from './period';

export const PAGE_SIZE = 100;

export type ArchiveAvailability = 'unknown' | 'ok' | 'disabled' | 'unreachable' | 'unsupported';

export interface RequestsListState {
  availability: ArchiveAvailability;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  rows: AgenticRequestRow[];
  nextCursor?: string;
  updatedAt: number;
}

export interface RequestDetailState {
  loading: boolean;
  error: string;
  detail: AgenticRequestDetail | null;
}

const initialList: RequestsListState = {
  availability: 'unknown',
  loading: false,
  loadingMore: false,
  error: '',
  rows: [],
  updatedAt: 0,
};

export function classifyError(err: unknown): { availability: ArchiveAvailability; message: string } {
  if (isAgenticNotFound(err)) return { availability: 'unsupported', message: '' };
  const message = err instanceof Error ? err.message : String(err);
  if (isClickHouseUnavailable(err)) return { availability: 'unreachable', message };
  return { availability: 'ok', message };
}

export function useRequests(connected: boolean, period: PeriodSelection, filters: RequestFilters) {
  const [list, setList] = useState<RequestsListState>(initialList);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RequestDetailState>({ loading: false, error: '', detail: null });
  const requestRef = useRef(0);
  const filtersKey = JSON.stringify(filters);
  const periodId = periodKey(period);

  const load = useCallback(
    async (cursor?: string) => {
      if (!connected || !isPeriodReady(period)) {
        setList(initialList);
        return;
      }
      const requestId = ++requestRef.current;
      const isCurrent = () => requestId === requestRef.current;
      setList((prev) => ({ ...prev, loading: !cursor, loadingMore: !!cursor, error: '' }));
      try {
        const result = await agenticRequestsApi.requests(period, filters, PAGE_SIZE, cursor);
        if (!isCurrent()) return;
        if (isQueryDisabled(result)) {
          setList({ ...initialList, availability: 'disabled', updatedAt: Date.now() });
          return;
        }
        setList((prev) => ({
          availability: 'ok',
          loading: false,
          loadingMore: false,
          error: '',
          rows: cursor ? [...prev.rows, ...(result.rows ?? [])] : (result.rows ?? []),
          nextCursor: result.next_cursor,
          updatedAt: Date.now(),
        }));
      } catch (err: unknown) {
        if (!isCurrent()) return;
        const { availability, message } = classifyError(err);
        setList((prev) => ({
          ...prev,
          availability,
          loading: false,
          loadingMore: false,
          error: message,
          rows: cursor ? prev.rows : [],
          nextCursor: cursor ? prev.nextCursor : undefined,
        }));
      }
    },
    // filtersKey/periodId stand in for the object identities.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [connected, filtersKey, periodId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const loadMore = useCallback(() => {
    if (list.nextCursor && !list.loadingMore) void load(list.nextCursor);
  }, [list.loadingMore, list.nextCursor, load]);

  const reload = useCallback(() => load(), [load]);

  useEffect(() => {
    if (!selectedId) {
      setDetail({ loading: false, error: '', detail: null });
      return;
    }
    let cancelled = false;
    setDetail({ loading: true, error: '', detail: null });
    agenticRequestsApi
      .request(selectedId)
      .then((result) => {
        if (cancelled) return;
        if (isQueryDisabled(result)) {
          setDetail({ loading: false, error: '', detail: null });
          return;
        }
        setDetail({ loading: false, error: '', detail: result.row });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setDetail({ loading: false, error: err instanceof Error ? err.message : String(err), detail: null });
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  return { list, reload, loadMore, selectedId, setSelectedId, detail };
}
