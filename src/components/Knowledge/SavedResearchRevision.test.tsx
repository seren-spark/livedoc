// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { getSavedReportGaps, proposeResearchRevision, type ResearchRevision } from '@/api/research-report-revision';
import SavedResearchRevision from './SavedResearchRevision';

vi.mock('@/api/research-report-revision', () => ({
  getSavedReportGaps: vi.fn(),
  proposeResearchRevision: vi.fn(),
}));
vi.mock('antd', () => ({
  Alert: ({ message }: { message: string }) => <p role="alert">{message}</p>,
  Button: ({ children, disabled, loading, onClick }: { children: ReactNode; disabled?: boolean; loading?: boolean; onClick?: () => void }) =>
    <button disabled={disabled || loading} onClick={onClick}>{children}</button>,
  Modal: ({ children, open, title }: { children: ReactNode; open?: boolean; title?: string }) =>
    open ? <div role="dialog" aria-label={title}>{children}</div> : null,
  Space: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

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
