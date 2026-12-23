import { useEffect, useId, useState, type ReactNode } from 'react';
import type { AgentActivity, SupplementActivity } from './agent-activity';

const triggers = {
  supervisor: '研究步骤发现资料不足',
  coverage: '覆盖审查发现问题尚未回答',
  verification: '事实核验发现需要补充的证据',
};
const reasons: Record<string, string> = {
  user_stop: '用户已停止新增检索',
  budget: '剩余预算需要留给最终核验',
  round_limit: '已达到补查或纠错上限',
  no_sources: '没有可继续查询的资料范围',
  no_new_evidence: '没有找到新原文证据',
  time_budget: '为写作和核验预留时间',
  new_evidence: '已找到新原文证据',
  repeated_query: '搜索词重复',
  search_limit: '已达到本轮搜索次数上限',
  turn_limit: '已达到本轮执行上限',
  questions_addressed: '本轮已交付现有研究结果',
};
const states: Record<string, string> = {
  done: '完成',
  failed: '未完成',
  running: '进行中',
  waiting: '等待补充',
  interrupted: '已中断',
  skipped: '未启动',
  invalidated: '待重新执行',
};

function SupplementDetails({ supplement, questions }: { supplement: SupplementActivity; questions: Record<string, string> }) {
  const stop = supplement.search_stop && reasons[supplement.search_stop];
  return (
    <div className="agent-supplement-detail">
      {supplement.trigger && <p>{triggers[supplement.trigger]}</p>}
      {!!supplement.question_ids.length && <ul>
        {supplement.question_ids.map(id => {
          const result = supplement.questions?.find(question => question.question_id === id);
          return <li key={id}>{questions[id] ?? '研究简报中的问题'}
            {result && <small>{result.new_evidence ? ' · 有新证据' : ' · 无新证据'}</small>}
          </li>;
        })}
      </ul>}
      {supplement.reason && <p>{reasons[supplement.reason]}</p>}
      {typeof supplement.searches === 'number' && <small>搜索 {supplement.searches} 次{stop && stop !== reasons[supplement.reason ?? ''] ? ` · ${stop}` : ''}</small>}
    </div>
  );
}

export default function AgentActivityTimeline({ rows, status, statusLabel, reconnecting, questions, children }: {
  rows: AgentActivity[];
  status: string;
  statusLabel: string;
  reconnecting: boolean;
  questions: Record<string, string>;
  children?: ReactNode;
}) {
  const id = useId();
  const active = ['queued', 'routing', 'planning', 'running', 'executing', 'reflecting'].includes(status);
  const current = active && !reconnecting
    ? rows.reduce<AgentActivity | undefined>((latest, row) => row.status === 'running' ? row : latest, undefined)
    : undefined;
  const [override, setOverride] = useState<{ active: boolean; expanded: boolean }>();
  const expanded = override?.active === active ? override.expanded : active;
  const [now, setNow] = useState(Date.now);
  const startedAt = current?.startedAt;
  useEffect(() => {
    if (startedAt === undefined) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const headline = reconnecting ? '正在重新连接' : current?.label ?? statusLabel;
  return (
    <section className="agent-activity" aria-label="执行进度">
      <button className="agent-activity-toggle" type="button" aria-expanded={expanded} aria-controls={id}
        onClick={() => setOverride({ active, expanded: !expanded })}>
        {active && !reconnecting && <span className="agent-activity-indicator" aria-hidden="true" />}
        <span>{active ? headline : `查看执行过程 · ${statusLabel}`}</span>
        {startedAt !== undefined && <small aria-hidden="true">{Math.max(0, Math.floor((now - startedAt) / 1000))} 秒</small>}
        <span className="agent-activity-chevron" aria-hidden="true">{expanded ? '⌃' : '⌄'}</span>
      </button>
      <span className="agent-sr-only" role="status">{headline}</span>
      <div id={id} className="agent-activity-body" hidden={!expanded}>
        {!!rows.length && <ol className="agent-activity-rows">
          {rows.map(row => {
            const rowStatus = row.status === 'running' && (!active || reconnecting)
              ? reconnecting ? '同步中' : ['completed', 'awaiting_review'].includes(status) ? '已结束' : statusLabel
              : states[row.status] ?? row.status;
            return (
              <li key={row.id}>
                <div className="agent-activity-row">
                  <span>{row.label}</span>
                  <small>{rowStatus}
                    {row.durationMs !== undefined && row.durationMs >= 1000 ? ` · ${(row.durationMs / 1000).toFixed(1)} 秒` : ''}
                  </small>
                </div>
                {row.supplement && <SupplementDetails supplement={row.supplement} questions={questions} />}
              </li>
            );
          })}
        </ol>}
        {children}
      </div>
    </section>
  );
}
