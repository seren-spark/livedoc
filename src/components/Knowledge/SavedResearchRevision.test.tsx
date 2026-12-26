// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { dismissReportUpdate, getSavedReportGaps, proposeResearchRevision, type ResearchRevision } from '@/api/research-report-revision';
import SavedResearchRevision from './SavedResearchRevision';
import { ignoreReportException, setReportDiscovery } from '@/api/research-report-revision';

vi.mock('@/api/research-report-revision', () => ({
  getSavedReportGaps: vi.fn(),
  ignoreReportException: vi.fn(),
  setReportDiscovery: vi.fn(),
  dismissReportUpdate: vi.fn(),
  retryReportCheck: vi.fn(),
  proposeResearchRevision: vi.fn(),
}));
vi.mock('antd', () => ({
  Switch: ({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) =>
    <button role="switch" onClick={() => onChange(!checked)}>反例</button>,
  Alert: ({ message }: { message: string }) => <p role="alert">{message}</p>,
  Button: ({ children, disabled, loading, onClick }: { children: ReactNode; disabled?: boolean; loading?: boolean; onClick?: () => void }) =>
    <button disabled={disabled || loading} onClick={onClick}>{children}</button>,
  Modal: ({ children, open, title }: { children: ReactNode; open?: boolean; title?: string }) =>
    open ? <div role="dialog" aria-label={title}>{children}</div> : null,
  Space: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

it('enables private discovery and lets the owner inspect and ignore a possible exception', async () => {
  const report = { document_version: 1, gaps: [], tracked: 1, watch_enabled: true };
  vi.mocked(getSavedReportGaps).mockResolvedValueOnce(report).mockResolvedValue({ ...report,
    discovery_enabled: true, updates: [{ target_id: 't', state: 'review', question: '回滚', section: '规则',
      ignore_token: 'token', possible_exception: true, exception_title: '附录', exception_quote: '禁止回滚。' }] });
  const host = document.createElement('div');
  const root = createRoot(host);
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => root.render(<SavedResearchRevision docId="d" version={1}
      sources={[]} disabled={false} onAdopt={vi.fn()} />));
    await act(async () => host.querySelector<HTMLButtonElement>('[role=switch]')!.click());
    expect(setReportDiscovery).toHaveBeenCalledWith('d', true);
    expect(host.querySelector('blockquote')?.textContent).toBe('禁止回滚。');
    await act(async () => [...host.querySelectorAll('button')].find(b => b.textContent === '忽略本次反例')!.click());
    expect(ignoreReportException).toHaveBeenCalledWith('d', 't', 'token');
  } finally {
    await act(async () => root.unmount());
    globals.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});

it('shows the gap, exact source and before/after without adopting until the user confirms', async () => {
  const candidate: ResearchRevision = {
    revision_id: 'revision', document_version: 3, section: '实际案例', question: '有什么案例',
    before: '资料未记录案例。', answer: '生产环境完成数据库回滚。',
    citations: [{ id: 'r1', kind: 'document', doc_id: 'notes', title: '演练记录', version: 2, snippet: '生产环境完成数据库回滚。' }],
  };
  vi.mocked(getSavedReportGaps).mockResolvedValue({ document_version: 3, gaps: [{
    id: 'q3', question: candidate.question, section: candidate.section, reason: '缺少案例', resolved: false, available: true,
  }] });
  vi.mocked(proposeResearchRevision).mockResolvedValue(candidate);
  const adopt = vi.fn(async () => {});
  const host = document.createElement('div');
  const root = createRoot(host);
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => root.render(<SavedResearchRevision docId="report" version={3}
      sources={[{ id: 'notes', title: '演练记录' }]} disabled={false} onAdopt={adopt} />));
    const click = (label: string) => act(async () => {
      const button = [...host.querySelectorAll('button')].find(element => element.textContent === label);
      expect(button).toBeDefined();
      button!.click();
    });
    expect(host.textContent).toContain('有什么案例');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await click('生成局部修订');
    expect(proposeResearchRevision).toHaveBeenCalledWith('report', 'q3', 3, ['notes']);
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain(candidate.before);
    expect(host.querySelector('details blockquote')?.textContent).toContain(candidate.citations[0]!.snippet);
    expect(adopt).not.toHaveBeenCalled();
    await click('采纳并保存');
    expect(adopt).toHaveBeenCalledExactlyOnceWith(candidate);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    globals.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});

it('shows verified updates without requiring attachments, protects unsaved edits and dismisses explicitly', async () => {
  const candidate: ResearchRevision = {
    revision_id: 'auto', document_version: 3, section: '回滚规则', question: '回滚窗口',
    before: '回滚窗口为48小时。', answer: '回滚窗口为24小时。',
    changes: [{ title: '演练记录', from: 1, to: 2 }],
    citations: [{ id: 'r1', kind: 'document', doc_id: 'notes', title: '演练记录', version: 2, snippet: '24小时' }],
  };
  const pending = { target_id: 'window', section: candidate.section, question: candidate.question, state: 'ready' as const, candidate };
  const report = { document_version: 3, gaps: [], tracked: 3, updates: [pending, {
    target_id: 'waiting', section: '范围', question: '范围', state: 'checking' as const, retry_attempt: 2,
  }, {
    target_id: 'other', section: '案例', question: '历史案例', state: 'unavailable' as const,
  }] };
  vi.mocked(getSavedReportGaps).mockResolvedValueOnce(report).mockResolvedValue({ ...report, updates: [] });
  vi.mocked(dismissReportUpdate).mockResolvedValue(undefined);
  const adopt = vi.fn(async () => {});
  const host = document.createElement('div');
  const root = createRoot(host);
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const button = (label: string) => [...host.querySelectorAll('button')].find(el => el.textContent === label);
  try {
    await act(async () => root.render(<SavedResearchRevision docId="report" version={3}
      sources={[]} disabled onAdopt={adopt} />));
    expect(host.textContent).toContain('来源已删除或无法访问');
    expect(host.textContent).toContain('等待第 2 次自动重试');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => button('查看修订')!.click());
    expect(host.textContent).toContain('v1 → v2');
    expect(host.textContent).toContain(candidate.answer);
    expect(button('采纳并保存')?.disabled).toBe(true);
    await act(async () => button('放弃修订')!.click());
    expect(dismissReportUpdate).toHaveBeenCalledWith('report', 'auto');
    expect(button('查看修订')).toBeUndefined();
    expect(adopt).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    globals.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});
