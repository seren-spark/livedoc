import { useEffect, useRef, useState } from 'react';
import {
  getAgentResearch,
  type ResearchBrief,
  type ResearchCoverage,
  type ResearchCoverageSummary,
  type ResearchNote,
  type ResearchDetails,
} from '@/api/agent-research';
import type { AgentResult, AgentCitation } from '@/api/document-agent.types';

export interface ResearchProgress {
  task_id?: string;
  searches: number;
  search_limit?: number;
  stop_reason?: string;
  question_id?: string;
}
const nodeLabels: Record<string, string> = {
  prepare: '准备资料', research_brief: '研究简报', make_plan: '制订计划', decide_next: '调度',
  execute_step: '执行步骤', compose: '撰写', review_candidate: '检查覆盖', verify_evidence: '核验证据',
  recover_candidate: '修订', deliver: '交付',
};
const stops: Record<string, string> = {
  user_stop: '用户已停止新增检索',
  budget: '为写作和核验保留预算',
  time_budget: '为写作和核验预留时间',
  search_limit: '达到本步骤搜索上限',
  no_new_evidence: '连续两次没有新增证据',
  repeated_query: '停止重复查询',
  questions_addressed: '已交付发现与剩余缺口',
  turn_limit: '达到步骤轮数上限',
};
const labels = {
  covered: '已覆盖',
  partial: '部分覆盖',
  missing: '缺少资料或内容',
  conflicted: '存在冲突',
};
const outcomes = {
  pending: '等待核验', researching: '已安排补查', reviewing: '正在复核',
  resolved: '已解决', dismissed: '已驳回质疑', inconclusive: '证据不足', skipped: '未执行',
};
const reportFormats: Record<NonNullable<ResearchBrief['report_format']>, string> = {
  comparison: '对比报告',
  overview: '调研综述',
  checklist: '清单报告',
  custom: '按要求组织',
};
export default function AgentResearchProgress({
  runId,
  brief: suppliedBrief,
  coverage: suppliedCoverage,
  summary,
  progress,
  result,
  sections,
  taskLabels,
  citations,
}: {
  runId: string;
  brief?: ResearchBrief;
  coverage?: ResearchCoverage;
  summary?: ResearchCoverageSummary;
  progress?: Record<string, ResearchProgress>;
  result?: AgentResult;
  sections?: Record<string, { title: string; status: string; reused?: boolean }>;
  taskLabels?: Record<string, string>;
  citations?: AgentCitation[];
}) {
  const [brief, setBrief] = useState(suppliedBrief);
  const [coverage, setCoverage] = useState(suppliedCoverage);
  const [costs, setCosts] = useState<ResearchDetails['node_costs']>();
  const [notes, setNotes] = useState<ResearchNote[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [located, setLocated] = useState('');
  const generation = useRef(0);
  useEffect(() => {
    setBrief(suppliedBrief);
  }, [runId, suppliedBrief]);
  const load = async (offset = 0) => {
    const current = ++generation.current;
    setPending(true);
    setError('');
    try {
      const data = await getAgentResearch(runId, undefined, offset);
      if (current !== generation.current) return;
      setBrief(data.brief ?? undefined);
      if (!offset || data.node_costs) setCosts(data.node_costs);
      setCoverage(data.coverage ?? undefined);
      setNotes((previous) =>
        offset ? [...previous, ...data.notes] : data.notes,
      );
      setNext(data.next_offset);
    } catch (error) {
      const response = error && typeof error === 'object' && 'response' in error
        ? error.response as { status?: number; data?: { message?: unknown } } | undefined
        : undefined;
      if (current !== generation.current) return;
      if (!offset || [401, 403, 404, 409, 410].includes(response?.status ?? 0)) {
        setNotes([]);
        setNext(null);
        setLocated('');
        setCosts(undefined);
        setCoverage(undefined);
        setBrief(undefined);
      }
      const message = response?.data?.message;
      setError(typeof message === 'string' ? message : '研究记录暂时无法读取，请重试');
    } finally {
      if (current === generation.current) setPending(false);
    }
  };
  useEffect(() => {
    // A second decision may arrive for the same candidate. Only the authorized API supplies details.
    setCoverage(suppliedCoverage);
    setNotes([]);
    setLocated('');
    setNext(null);
    setPending(false);
    setError('');
    setCosts(undefined);
    if (open) void load();
    return () => { generation.current++; };
  }, [runId, suppliedCoverage, summary?.seq, open]);
  const overview = coverage ?? summary;
  const order = new Map(brief?.sections.map((section, index) => [section.id, index]));
  const orderedSections = Object.entries(sections ?? {}).sort(
    ([a], [b]) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size),
  );
  const locate = (item: ResearchCoverage['items'][number]) => {
    const location = item.locations[0];
    const text =
      result?.kind === 'document'
        ? result.markdown
        : result?.kind === 'answer'
          ? result.answer
          : result?.kind === 'edits'
            ? result.edits.find((e) => e.id === location?.edit_id)
                ?.content_markdown
            : undefined;
    setLocated(
      location && text
        ? text.slice(location.start, location.end)
        : '候选尚未交付，完成后可查看对应内容',
    );
  };
  return (
    <section className="agent-research" aria-label="研究写作进度">
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          研究写作
          {overview
            ? overview.deliverable
              ? overview.completeness === 'complete'
                ? ' · 要求已覆盖'
                : ' · 部分满足，含资料缺口'
              : ' · 正在处理缺项'
            : ' · 收集与核对资料'}
          {!open && !!summary?.challenge_count && ` · ${summary.challenge_count} 项初稿质疑`}
        </summary>
        {coverage?.gain && <p>上轮 {coverage.gain.previous_gaps} 项缺口，本轮解决 {coverage.gain.resolved.length} 项，当前剩余 {coverage.gain.remaining.length} 项。</p>}
        {!!coverage?.comparison?.length && <details>
          <summary>对照表检查 · {coverage.comparison.length} 格</summary>
          {coverage.comparison.map(cell => <div key={JSON.stringify([cell.option, cell.dimension])}>
            {cell.option} · {cell.dimension} · {{ cited: '已标引用', uncited: '引用缺失', missing: '未填写', conflict: '来源冲突', insufficient: '资料不足' }[cell.state]}
          </div>)}
        </details>}
        {coverage?.challenges && <details>
          <summary>初稿反证审查 · {coverage.challenges.length} 项质疑</summary>
          {coverage.challenges.length === 0 && <p>本轮没有可展示的质疑。</p>}
          {coverage.challenges.map(item => <div key={item.question_id}>
            <strong>{item.outcome ? outcomes[item.outcome.status]
              : { research: '建议补查', repair: '建议复核原文并修订', observe: '仅记录' }[item.suggestion]}</strong>
            <p>初稿原句「{item.claim}」</p>
            <p>待核实问题：{item.check}</p>
            {item.source
              ? <p>相关原文 [{item.source.id}]「{item.source.quote}」</p>
              : <p>提出质疑时尚无反证，不能据此推翻结论。</p>}
            {item.outcome && <>
              <p>候选版本 {item.outcome.candidate_version} · {item.outcome.reason}</p>
              {item.outcome.revised_claim && <p>复核后的原句「{item.outcome.revised_claim}」</p>}
              {!!item.outcome.evidence_ids?.length && <p>复核依据 · {item.outcome.evidence_ids.map(id =>
                citations?.find(c => c.id === id)?.title ?? `[${id}]`).join('、')}</p>}
            </>}
          </div>)}
        </details>}
        {!!costs?.length && <details><summary>各节点模型用量</summary>
          {costs.map(row => <div key={row.node}>{nodeLabels[row.node] ?? row.node} · {row.requests} 次请求 · {row.tokens} 已知 Token · {row.ms} ms
            {row.unknown > 0 && ` · ${row.unknown} 次用量未知`}{row.failures > 0 && ` · ${row.failures} 次失败`}</div>)}
        </details>}
        {brief && (
          <>
            <h4>{brief.goal}</h4>
            {brief.report_format && <p>报告结构：{reportFormats[brief.report_format]}</p>}
            <p>
              {brief.audience && `读者：${brief.audience} · `}
              {brief.deliverable}
            </p>
            {!!brief.unknowns.length && (
              <p>尚未明确：{brief.unknowns.join('；')}</p>
            )}
            {!!brief.constraints.length && (
              <p>写作要求：{brief.constraints.join('；')}</p>
            )}
            <ol>
              {brief.questions.map((q) => (
                <li key={q.id}>{q.text}</li>
              ))}
            </ol>
          </>
        )}
        {!!Object.keys(progress ?? {}).length && (
          <ul>
            {Object.entries(progress ?? {}).map(
              ([id, item]) =>
                (item.searches > 0 || item.search_limit === 0 || item.stop_reason === 'time_budget') && (
                  <li key={id}>
                    {taskLabels?.[id] ?? '研究资料'}：{item.search_limit === 0
                      ? '未安排新增检索' : `已搜索 ${item.searches}/${item.search_limit ?? 3} 次`}
                    {item.stop_reason &&
                      `，${stops[item.stop_reason] ?? item.stop_reason}`}
                  </li>
                ),
            )}
          </ul>
        )}
        {!!orderedSections.length && (
          <ol aria-label="章节写作进度">
            {orderedSections.map(([id, section]) => (
              <li key={id}>
                {section.title} ·{' '}
                {section.reused ? '已复用' : section.status === 'done' ? '已生成' : '正在写作'}
              </li>
            ))}
          </ol>
        )}
        {coverage && (
          <>
            <p>要求覆盖 · 候选版本 {coverage.candidate_version}</p>
            <ul>
              {coverage.items.map((item) => (
                <li key={item.question_id} data-status={item.status}>
                  <strong>
                    {brief?.questions.find((q) => q.id === item.question_id)
                      ?.text ?? item.question_id}
                    ：{labels[item.status]}
                  </strong>
                  <p>
                    {item.reason}
                    {item.gap_declared && '（草稿已明确说明缺口或分歧）'}
                  </p>
                  {!!item.locations.length && (
                    <button type="button" onClick={() => locate(item)}>
                      查看对应内容
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {located && (
          <blockquote
            className="agent-research-location"
            aria-label="对应文章内容"
          >
            {located}
          </blockquote>
        )}
        {!!notes.length && (
          <div aria-label="研究明细">
            <h4>研究明细</h4>
            {notes.map((note, index) => (
              <details key={`${note.task_id}:${note.question_id}:${index}`}>
                <summary>
                  {brief?.questions.find((q) => q.id === note.question_id)
                    ?.text ?? note.question_id}
                </summary>
                <ul>
                  {note.findings.map((finding, i) => (
                    <li key={i}>
                      {finding.statement}
                      <small>
                        来源：
                        {finding.evidence_ids
                          .map(
                            (id) =>
                              citations?.find((c) => c.id === id)?.title ??
                              '已读资料',
                          )
                          .join('、')}
                      </small>
                    </li>
                  ))}
                </ul>
                {!!note.missing.length && (
                  <p>缺口：{note.missing.join('；')}</p>
                )}
                {!!note.conflicts.length && (
                  <p>
                    冲突：{note.conflicts.map((c) => c.description).join('；')}
                  </p>
                )}
              </details>
            ))}
          </div>
        )}
        {pending && <p role="status">正在读取研究记录</p>}
        {error && <p role="alert">{error}</p>}
        <button type="button" disabled={pending} onClick={() => void load()}>
          刷新研究记录
        </button>
        {next !== null && (
          <button
            type="button"
            disabled={pending}
            onClick={() => void load(next)}
          >
            更多研究明细
          </button>
        )}
      </details>
    </section>
  );
}
