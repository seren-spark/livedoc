// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import GithubSourceStatus from './GithubSourceStatus';

const api = vi.hoisted(() => ({ listGithubSources: vi.fn(), syncGithubSource: vi.fn() }));
vi.mock('@/api/github-sources', () => api);

it('ignores stale reads after sync and reloads documents on withdrawal, not heartbeat', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const element = document.createElement('div');
  const root = createRoot(element);
  const refresh = vi.fn();
  const old = { id: 'docs', repository: 'org/docs', state: 'pending', files: [] };
  const current = { ...old, state: 'ready', revision: 'new' };
  let resolve!: (rows: typeof old[]) => void;
  api.listGithubSources.mockResolvedValueOnce([old])
    .mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockResolvedValueOnce([{ ...current, checked_at: '2026-01-01' }])
    .mockResolvedValueOnce([]);
  api.syncGithubSource.mockResolvedValue(current);
  const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
  try {
    await act(async () => root.render(<GithubSourceStatus onSync={refresh} />));
    await tick();
    await act(async () => element.querySelector('button')!.click());
    await act(async () => resolve([old]));
    expect(element.textContent).toContain('已同步');
    await tick();
    expect(refresh).toHaveBeenCalledTimes(1);
    await tick();
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(element.textContent).toBe('');
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
