// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { AgentEvent } from '@/api/document-agent.types';
import AgentActivityTimeline from './AgentActivityTimeline';
import { updateAgentActivity, type AgentActivity } from './agent-activity';

const event = (name: string, seq: number, data: Record<string, unknown>): AgentEvent =>
  ({ event: name, data: { ...data, run_id: 'report', seq } });
const append = (rows: AgentActivity[], value: AgentEvent) => updateAgentActivity(rows, value, name => name);

it('retains ordered rounds when progress is replayed and clears a previous execution’s wait', () => {
  const frames = [
    event('model_progress', 1, { id: 'pending', stage: 'plan', status: 'running', at_ms: 1000 }),
    event('research_supplement', 2, { id: 'first', round: 1, trigger: 'coverage', question_ids: ['q2'], status: 'running', at_ms: 1100 }),
    event('research_progress', 3, { task_id: 'first', searches: 1 }),
    event('run_started', 4, { graph: true }),
    event('research_supplement', 5, { id: 'first', round: 1, trigger: 'coverage', question_ids: ['q2'], status: 'running', at_ms: 1200 }),
    event('research_supplement', 6, { id: 'first', round: 1, trigger: 'coverage', question_ids: ['q2'], status: 'done',
      reason: 'new_evidence', questions: [{ question_id: 'q2', new_evidence: true }] }),
    event('research_supplement', 7, { id: 'skip:1', question_ids: ['q3'], status: 'skipped', reason: 'budget' }),
  ];
  const live = frames.slice(0, 3).reduce(append, []);
  expect(live[1]?.supplement?.searches).toBe(1);
  const resumed = frames.slice(3).reduce(append, live);
  expect(resumed).toEqual(frames.reduce(append, []));
  expect(resumed.map(row => [row.id, row.status])).toEqual([
    ['model:pending', 'interrupted'], ['supplement:first', 'done'], ['supplement:skip:1', 'skipped'],
  ]);
  expect(resumed.filter(row => row.supplement?.round)).toHaveLength(1);
});

it('opens while waiting, stops its clock on pause, and exposes accessible round details on demand', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(2000);
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const rows = [
    event('research_supplement', 1, { id: 'first', round: 1, trigger: 'coverage', question_ids: ['q2'], status: 'done',
      reason: 'no_new_evidence', questions: [{ question_id: 'q2', new_evidence: false }] }),
    event('model_progress', 2, { id: 'verify', stage: 'verify', status: 'running', at_ms: 2000 }),
  ].reduce(append, []);
  const render = (status: string, statusLabel: string) => act(async () => root.render(
    <AgentActivityTimeline rows={rows} status={status} statusLabel={statusLabel}
      reconnecting={false} questions={{ q2: '回滚窗口是多少？' }} />,
  ));
  try {
    await render('running', '正在执行');
    const toggle = host.querySelector('button')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.textContent).toContain('核验内容与引用');
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(toggle.textContent).toContain('2 秒');
    await render('paused', '已暂停');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(toggle.textContent).toContain('已暂停');
    expect(toggle.textContent).not.toContain('秒');
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('.agent-activity-body')?.textContent).toContain('回滚窗口是多少？');
    expect(host.querySelector('.agent-activity-body')?.textContent).toContain('没有找到新原文证据');
  } finally {
    await act(async () => root.unmount());
    globals.IS_REACT_ACT_ENVIRONMENT = previous;
    vi.useRealTimers();
  }
});
