// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useKnowledgeDocuments } from './useKnowledgeDocuments';

const api = vi.hoisted(() => ({
  getRagMetrics: vi.fn().mockResolvedValue({}),
  listKnowledgeDocuments: vi.fn(),
}));
vi.mock('@/api/rag', () => api);

function List({ category }: { category: string }) {
  const { docs } = useKnowledgeDocuments(true, {
    selectedCategory: category,
    selectedSpace: 'private',
    workspaceEnabled: true,
    page: 1,
    pageSize: 20,
    keyword: '',
    selectedFolder: '全部文档',
    statusFilter: 'all',
    visibilityFilter: 'all',
  });
  return <div>{docs[0]?.title}</div>;
}

it('cancels obsolete category reads, ignores late responses and stops polling on unmount', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const el = document.createElement('div');
  const root = createRoot(el);
  const result = (title: string) => ({
    items: [{ title, index_status: 'queued' }],
    total: 1,
  });
  let finish = () => {};
  api.listKnowledgeDocuments
    .mockResolvedValueOnce(result('A'))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve(result('late A'));
      }),
    )
    .mockResolvedValue(result('B'));
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  let unmounted = false;
  try {
    await act(async () => root.render(<List category="A" />));
    await tick(250);
    expect(el.textContent).toBe('A');
    await tick(2000);
    const pending = api.listKnowledgeDocuments.mock.calls[1][1] as AbortSignal;
    await act(async () => root.render(<List category="B" />));
    expect(pending.aborted).toBe(true);
    await tick(250);
    await act(async () => finish());
    expect(el.textContent).toBe('B');
    await tick(2000);
    expect(api.listKnowledgeDocuments).toHaveBeenLastCalledWith(
      expect.objectContaining({ category_id: 'B' }),
      expect.any(AbortSignal),
    );
    const count = api.listKnowledgeDocuments.mock.calls.length;
    await act(async () => root.unmount());
    unmounted = true;
    await tick(20000);
    expect(api.listKnowledgeDocuments).toHaveBeenCalledTimes(count);
  } finally {
    if (!unmounted) await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
