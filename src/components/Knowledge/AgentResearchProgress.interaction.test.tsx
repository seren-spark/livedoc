// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const api = vi.hoisted(() => ({ getAgentResearch: vi.fn() }));
vi.mock('@/api/agent-research', () => api);
import AgentResearchProgress from './AgentResearchProgress';
let root: Root, element: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  api.getAgentResearch.mockReset();
  element = document.createElement('div');
  document.body.appendChild(element);
  root = createRoot(element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  element.remove();
});
describe('research panel interactions', () => {
  it('refreshes the same version on a new progress signal and ignores stale authorized results', async () => {
    const summary = { seq: 1, candidate_version: 1, deliverable: true, completeness: 'complete' as const, challenge_count: 1 };
    const render = (seq: number) => act(async () => root.render(
      <AgentResearchProgress runId="run" summary={{ ...summary, seq }} />,
    ));
    let finish!: (data: unknown) => void;
    const pending = new Promise(resolve => { finish = resolve; });
    api.getAgentResearch.mockReturnValueOnce(pending).mockResolvedValueOnce({
      coverage: { ...summary, items: [], challenges: [{
        question_id: 'q', claim: '优先选择甲', check: '是否适用于跨区？', suggestion: 'research',
        outcome: { status: 'resolved', reason: '已补充部署条件', candidate_version: 1,
          revised_claim: '同区部署优先选择甲', evidence_ids: ['e2'] },
      }] }, notes: [], next_offset: null,
    });
    await render(1);
    expect(element.textContent).toContain('1 项初稿质疑');
    expect(api.getAgentResearch).not.toHaveBeenCalled();
    await act(async () => {
      const details = element.querySelector('details')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    await render(2);
    expect(element.textContent).toContain('已解决');
    expect(element.textContent).toContain('同区部署优先选择甲');
    expect(element.textContent).toContain('[e2]');
    api.getAgentResearch.mockRejectedValueOnce({ response: { status: 403 } });
    await render(3);
    await act(async () => { finish({ notes: [], coverage: { ...summary, items: [], challenges: [
      { question_id: 'old', claim: '已过期的原文', suggestion: 'observe' },
    ] } }); });
    expect(element.textContent).not.toContain('已过期的原文');
    expect(element.textContent).not.toContain('同区部署优先选择甲');
    expect(element.querySelector('[role=alert]')).toBeTruthy();
  });
  it('loads on expansion, pages notes and locates an exact candidate excerpt', async () => {
    const coverage = {
      candidate_version: 1,
      gain: { previous_gaps: 2, resolved: ['q1'], remaining: ['q2'] },
      comparison: [{ option: 'Atlas', dimension: '延迟', state: 'conflict' }],
      challenges: [
        { question_id: 'q1', claim: '默认选 Atlas', check: '跨区是否仍有优势？', source: null, suggestion: 'research' },
        { question_id: 'q2', claim: '全场景更快', check: '测试覆盖哪些区域？', source: { id: 'e1', quote: '仅测同一区域' }, suggestion: 'repair' },
      ],
      deliverable: true,
      completeness: 'complete',
      items: [
        {
          question_id: 'q1',
          status: 'covered',
          locations: [{ field: 'markdown', start: 0, end: 6 }],
          citation_ids: ['e1'],
          reason: '已回答',
          gap_declared: false,
        },
      ],
    };
    const note = {
      question_id: 'q1',
      task_id: 'research',
      findings: [{ statement: '第一份明细', evidence_ids: ['e1'] }],
      missing: [],
      conflicts: [],
    };
    api.getAgentResearch
      .mockResolvedValueOnce({
        brief: null,
        coverage,
        notes: [note],
        node_costs: [{ node: 'verify_evidence', requests: 2, tokens: 65, ms: 420, unknown: 1, failures: 1 }],
        total: 11,
        next_offset: 10,
      })
      .mockResolvedValueOnce({
        brief: null,
        coverage,
        notes: [
          {
            ...note,
            findings: [{ statement: '第二份明细', evidence_ids: ['e1'] }],
          },
        ],
        total: 11,
        next_offset: null,
      });
    await act(async () =>
      root.render(
        <AgentResearchProgress
          runId="run"
          result={{
            kind: 'document',
            document_id: 'doc',
            title: '标题',
            markdown: '准确文章内容 [e1]',
            citation_ids: ['e1'],
          }}
        />,
      ),
    );
    expect(api.getAgentResearch).not.toHaveBeenCalled();
    await act(async () => {
      const details = element.querySelector('details')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(element.textContent).toContain('第一份明细');
    expect(element.textContent).toContain('本轮解决 1 项');
    expect(element.textContent).toContain('Atlas · 延迟 · 来源冲突');
    expect(element.textContent).toContain('初稿反证审查 · 2 项质疑');
    expect(element.textContent).toContain('建议补查');
    expect(element.textContent).toContain('跨区是否仍有优势？');
    expect(element.textContent).toContain('提出质疑时尚无反证');
    expect(element.textContent).toContain('相关原文 [e1]「仅测同一区域」');
    expect(element.textContent).toContain('65 已知 Token');
    expect(element.textContent).toContain('1 次用量未知');
    const click = async (text: string) =>
      act(async () => {
        const button = [...element.querySelectorAll('button')].find(
          (b) => b.textContent === text,
        )!;
        button.click();
      });
    await click('查看对应内容');
    expect(element.querySelector('blockquote')?.textContent).toBe(
      '准确文章内容',
    );
    await click('更多研究明细');
    expect(api.getAgentResearch).toHaveBeenLastCalledWith('run', undefined, 10);
    expect(element.textContent).toContain('第一份明细');
    expect(element.textContent).toContain('本轮解决 1 项');
    expect(element.textContent).toContain('Atlas · 延迟 · 来源冲突');
    expect(element.textContent).toContain('65 已知 Token');
    expect(element.textContent).toContain('1 次用量未知');
    expect(element.textContent).toContain('第二份明细');
    api.getAgentResearch.mockRejectedValueOnce({ response: { status: 403, data: { message: '权限失效' } } });
    await click('刷新研究记录');
    expect(element.textContent).toContain('权限失效');
    expect(element.textContent).not.toContain('第一份明细');
    expect(element.textContent).not.toContain('第二份明细');
    expect(element.textContent).not.toContain('准确文章内容');
    expect(element.textContent).not.toContain('Atlas · 延迟');
  });
  it('shows permission failures and lets the user retry', async () => {
    api.getAgentResearch.mockRejectedValue({
      response: { data: { message: '资料权限已撤回' } },
    });
    await act(async () => root.render(<AgentResearchProgress runId="run" />));
    await act(async () => {
      const details = element.querySelector('details')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(element.querySelector('[role=alert]')?.textContent).toBe(
      '资料权限已撤回',
    );
    api.getAgentResearch.mockResolvedValue({
      brief: null,
      coverage: null,
      notes: [],
      next_offset: null,
    });
    await act(async () => {
      [...element.querySelectorAll('button')]
        .find((b) => b.textContent === '刷新研究记录')!
        .click();
    });
    expect(element.querySelector('[role=alert]')).toBeNull();
  });
});
