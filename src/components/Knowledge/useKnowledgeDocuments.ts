import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { message } from 'antd';
import {
  getRagMetrics,
  listKnowledgeDocuments,
  type DocumentRecord,
  type RagMetrics,
} from '@/api/rag';

interface Filters {
  page: number;
  pageSize: number;
  keyword: string;
  selectedFolder: string;
  selectedCategory: string | null;
  workspaceEnabled: boolean;
  selectedSpace: string;
  statusFilter: DocumentRecord['index_status'] | 'all';
  visibilityFilter: 'private' | 'team' | 'all';
}

type Query = NonNullable<Parameters<typeof listKnowledgeDocuments>[0]>;

function useDocumentQuery({
  page,
  pageSize,
  keyword,
  selectedFolder,
  selectedCategory,
  workspaceEnabled,
  selectedSpace,
  statusFilter,
  visibilityFilter,
}: Filters) {
  return useMemo<Query>(() => {
    const isTeamSpace = selectedSpace.startsWith('team:');
    return {
      page,
      page_size: pageSize,
      q: keyword.trim() || undefined,
      visibility:
        visibilityFilter !== 'all'
          ? visibilityFilter
          : selectedSpace === 'private'
            ? 'private'
            : isTeamSpace
              ? 'team'
              : undefined,
      team_id: isTeamSpace ? selectedSpace.slice(5) : undefined,
      tag:
        (selectedSpace !== 'private' || !workspaceEnabled) &&
        selectedFolder !== '全部文档'
          ? selectedFolder
          : undefined,
      category_id:
        selectedSpace === 'private' && workspaceEnabled
          ? (selectedCategory ?? undefined)
          : undefined,
      index_status: statusFilter !== 'all' ? statusFilter : undefined,
    };
  }, [
    page,
    pageSize,
    keyword,
    selectedFolder,
    selectedCategory,
    workspaceEnabled,
    selectedSpace,
    statusFilter,
    visibilityFilter,
  ]);
}

function useKnowledgeMetrics(isLoggedIn: boolean) {
  const [metrics, setMetrics] = useState<RagMetrics | null>(null);
  const [metricsWindow, setMetricsWindow] = useState<'24h' | '7d' | '30d'>(
    '24h',
  );
  const pending = useRef<AbortController | null>(null);
  const loadMetrics = useCallback(async () => {
    pending.current?.abort();
    if (!isLoggedIn) {
      setMetrics(null);
      return;
    }
    const request = new AbortController();
    pending.current = request;
    try {
      const data = await getRagMetrics(metricsWindow, request.signal);
      if (!request.signal.aborted) setMetrics(data);
    } catch (error) {
      if (!request.signal.aborted) console.error(error);
    }
  }, [isLoggedIn, metricsWindow]);
  useEffect(() => {
    void loadMetrics();
    return () => pending.current?.abort();
  }, [loadMetrics]);
  return { metrics, metricsWindow, setMetricsWindow, loadMetrics };
}

export function useKnowledgeDocuments(isLoggedIn: boolean, filters: Filters) {
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const query = useDocumentQuery(filters);
  const stats = useKnowledgeMetrics(isLoggedIn);
  const { loadMetrics } = stats;
  const pending = useRef<AbortController | null>(null);
  const current = useRef<Query | null>(null);

  // Invalidate before debounce. Old handlers cannot restart a previous query.
  useLayoutEffect(() => {
    current.current = isLoggedIn ? query : null;
    if (!isLoggedIn) {
      setDocs([]);
      setTotal(0);
      setLoading(false);
    }
    return () => {
      current.current = null;
      pending.current?.abort();
      pending.current = null;
    };
  }, [query, isLoggedIn]);

  const loadDocs = useCallback(
    async ({ background = false } = {}) => {
      if (current.current !== query) return;
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      if (!background) setLoading(true);
      try {
        const data = await listKnowledgeDocuments(query, request.signal);
        if (request.signal.aborted) return;
        setDocs(data.items);
        setTotal(data.total);
      } catch (error) {
        if (request.signal.aborted) return;
        if (!background)
          message.error('文档列表加载失败，请确认后端服务和登录状态');
        console.error(error);
      } finally {
        if (pending.current === request) {
          pending.current = null;
          setLoading(false);
        }
      }
    },
    [query],
  );
  useEffect(() => {
    if (!isLoggedIn) return;
    const timer = window.setTimeout(() => void loadDocs(), 250);
    return () => window.clearTimeout(timer);
  }, [isLoggedIn, loadDocs]);

  const hasActiveIndexJobs = docs.some((doc) =>
    ['queued', 'indexing'].includes(doc.index_status),
  );

  useEffect(() => {
    if (!isLoggedIn || !hasActiveIndexJobs) {
      return;
    }
    let cancelled = false;
    let timer = 0;
    let attempt = 0;
    const poll = async () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        timer = window.setTimeout(poll, 5000);
        return;
      }
      if (pending.current) {
        timer = window.setTimeout(poll, 2000);
        return;
      }
      await Promise.all([loadDocs({ background: true }), loadMetrics()]).catch(
        console.error,
      );
      if (cancelled) return;
      attempt += 1;
      timer = window.setTimeout(poll, Math.min(10_000, 2000 * 1.4 ** attempt));
    };
    timer = window.setTimeout(poll, 2000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hasActiveIndexJobs, isLoggedIn, loadMetrics, loadDocs]);
  return { ...stats, docs, total, loading, loadDocs };
}
