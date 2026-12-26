// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import AgentReplay from './AgentReplay';
import { projectFrames, recordFrame, type Frame } from './agent-replay';

const history: Frame[] = [];
function push(node_id: string, status: string, depends_on: string[] = []) {
  const next = recordFrame(history, { event: 'worker_progress', data: {
    run_id: 'r', seq: history.length + 1, node_id, status, depends_on, content: '私密原文',
    capability: 'search', ...(status === 'failed' ? { code: 'TIMEOUT' } : {}),
  } });
  history.push(next!.at(-1)!);
}
push('a', 'running');
push('b', 'running');
push('a', 'failed');
push('b', 'done');
push('a', 'running');
push('a', 'done');
push('c', 'running', ['a', 'b']);

it('projects parallel attempts without future data or duplicate frames', () => {
  expect(projectFrames(history, 2).widths).toEqual([2]);
  expect(projectFrames(history, 3).nodes.get('a')?.code).toBe('TIMEOUT');
  const final = projectFrames(history, history.length);
  expect(final.widths).toEqual([2, 1]);
  expect(final.nodes.get('a')?.attempt).toBe(2);
  expect(final.nodes.get('a')?.code).toBeUndefined();
  expect(JSON.stringify(history)).not.toContain('私密原文');
  expect(recordFrame(history, { event: 'worker_progress', data: { run_id: 'r', seq: 1, node_id: 'a' } })).toBe(history);
});

it('plays, pauses, seeks and returns to the latest event locally', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  const el = document.createElement('div');
  const root = createRoot(el);
  try {
    await act(async () => root.render(<AgentReplay history={history} status="running" />));
    const [toggle, latest] = el.querySelectorAll<HTMLButtonElement>('.replay-controls button');
    await act(async () => toggle.click());
    expect(el.querySelectorAll('.replay-node')).toHaveLength(1);
    await act(async () => vi.advanceTimersByTime(910));
    expect(el.querySelectorAll('.replay-node')).toHaveLength(2);
    await act(async () => toggle.click());
    const slider = el.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '3');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(el.textContent).toContain('TIMEOUT');
    await act(async () => latest.click());
    expect(el.querySelectorAll('path')).toHaveLength(2);
    expect(el.textContent).not.toContain('TIMEOUT');
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
