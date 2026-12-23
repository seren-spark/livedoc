import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AgentResearchProgress from './AgentResearchProgress';
describe('research writing progress', () => {
  it('shows actual search allowances, zero allocation and the time reserve', () => {
    const html = renderToStaticMarkup(<AgentResearchProgress runId="run" progress={{
      a: { searches: 1, search_limit: 2 }, b: { searches: 0, search_limit: 0, stop_reason: 'time_budget' },
    }} />);
    expect(html).toContain('已搜索 1/2 次');
    expect(html).toContain('未安排新增检索');
    expect(html).toContain('为写作和核验预留时间');
  });
  it('orders parallel chapter events by the outline and identifies reuse', () => {
    const html = renderToStaticMarkup(<AgentResearchProgress runId="run" brief={{
      goal: '研究', audience: '', deliverable: '报告', constraints: [], unknowns: [], preferred_sources: [], questions: [],
      sections: [{ id: 'a', title: '背景', question_ids: [] }, { id: 'b', title: '结论', question_ids: [] }],
    }} sections={{ b: { title: '结论', status: 'done' }, a: { title: '背景', status: 'done', reused: true } }} />);
    expect(html).toContain('已复用');
    expect(html.indexOf('背景')).toBeLessThan(html.indexOf('结论'));
  });
  it.each([
    ['dismissed', '已驳回质疑'], ['skipped', '未执行'], ['inconclusive', '证据不足'],
    ['reviewing', '正在复核'], ['researching', '已安排补查'], ['pending', '等待核验'],
  ] as const)('renders challenge outcome %s', (status, label) => {
    const html = renderToStaticMarkup(<AgentResearchProgress runId="run" coverage={{
      candidate_version: 1, deliverable: true, completeness: 'complete', items: [],
      challenges: [{ question_id: 'q', claim: '建议选择甲', check: '是否可跨区？', source: null, suggestion: 'observe',
        outcome: { status, reason: '<script>受限</script>', candidate_version: 1 } }],
    }} />);
    expect(html).toContain(label);
    expect(html).not.toContain('<script>');
  });
  it('separates partially satisfied requirements from fact verification and adoption', () => {
    const html = renderToStaticMarkup(
      <AgentResearchProgress
        runId="run"
        coverage={{
          candidate_version: 1,
          deliverable: true,
          completeness: 'partial',
          items: [
            {
              question_id: 'q1',
              status: 'missing',
              locations: [],
              citation_ids: [],
              reason: '未找到实际案例',
              gap_declared: true,
            },
          ],
        }}
      />,
    );
    expect(html).toContain('部分满足，含资料缺口');
    expect(html).toContain('未找到实际案例');
    expect(html).not.toContain('已采纳');
    expect(html).not.toContain('事实核验通过');
  });
  it('renders all search tasks and their stopping reasons without source HTML execution', () => {
    const html = renderToStaticMarkup(
      <AgentResearchProgress
        runId="run"
        progress={{
          a: { searches: 3, stop_reason: 'search_limit' },
          b: { searches: 2, stop_reason: 'no_new_evidence' },
        }}
        brief={{
          goal: '<img src=x>',
          audience: '',
          deliverable: '文章',
          report_format: 'comparison',
          constraints: [],
          unknowns: [],
          preferred_sources: [],
          questions: [],
          sections: [],
        }}
      />,
    );
    expect(html).toContain('已搜索 3/3 次');
    expect(html).toContain('连续两次没有新增证据');
    expect(html).toContain('报告结构：对比报告');
    expect(html).toContain('&lt;img src=x&gt;');
    expect(html).not.toContain('<img');
  });
});
