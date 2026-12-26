import { Alert, Button, Space, Tag } from 'antd';
import {
  ArrowDownToLine,
  Check,
  FilePlus2,
  ListChecks,
  LocateFixed,
} from 'lucide-react';
import type { Editor } from '@tiptap/core';
import AgentMarkdown from './AgentMarkdown';
import AgentResearchProgress from './AgentResearchProgress';
import AgentPlanEditor from './AgentPlanEditor';
import AgentAnswerFeedback from './AgentAnswerFeedback';
import AgentVerificationProgress from './AgentVerificationProgress';
import AgentActivityTimeline from './AgentActivityTimeline';
import AgentReplay from './AgentReplay';
import { AgentSkillSuggestions } from './AgentSkillPicker';
import { type WritingSkillSummary } from '@/api/agent-skills';
import { useNavigate } from 'react-router-dom';
import { type AgentCapabilities } from '@/api/document-agent';
import { type GraphResume } from '@/api/document-agent-graph';
import type {
  AgentCitation,
  AgentMode,
  ExecutionPlan,
} from '@/api/document-agent.types';
import { type TrackedEdit } from '@/lib/document-agent-editor';
import { type Turn } from './agent-turn';
import { downloadMarkdown, documentMarkdown } from './agent-document';

const labels: Record<string, string> = {
  queued: '等待执行',
  running: '执行中',
  paused: '已暂停',
  waiting_input: '等待确认或补充',
  routing: '理解需求',
  planning: '整理计划',
  executing: '执行中',
  reflecting: '检查内容',
  awaiting_review: '等待采纳',
  completed: '已完成',
  needs_input: '需要补充',
  stopped: '已停止',
  failed: '失败',
  interrupted: '已中断',
};

interface Actions {
  pauseGraph(turn: Turn): void;
  resumeGraph(turn: Turn, input: GraphResume): void;
  openGraphInput(turn: Turn, action: 'revise_plan' | 'answer'): void;
  stopGraph(turn: Turn): void;
  showCitation(citation: AgentCitation): void;
  apply(turn: Turn, ids: string[]): void;
  reject(turn: Turn, ids: string[]): void;
  chooseSkill(skill: WritingSkillSummary): void;
  start(
    text: string,
    nextMode?: AgentMode,
    confirmedPlan?: ExecutionPlan,
  ): void;
  setQuery(text: string): void;
  setMode(mode: AgentMode): void;
  update(id: string, patch: Partial<Turn>): void;
  saveDocument(turn: Turn): void;
  feedback(turn: Turn, action: string): void;
}

interface Props {
  turn: Turn;
  tracked?: TrackedEdit[];
  editor: Editor | null;
  capabilities?: AgentCapabilities;
  busy: boolean;
  isLoggedIn: boolean;
  skillLoading: boolean;
  saving?: string;
  actions: Actions;
}
export function AgentReply({
  turn,
  tracked,
  editor,
  capabilities,
  busy,
  isLoggedIn,
  skillLoading,
  saving,
  actions,
}: Props) {
  const {
    pauseGraph,
    resumeGraph,
    openGraphInput,
    stopGraph,
    showCitation,
    apply,
    reject,
    chooseSkill,
    start,
    setQuery,
    setMode,
    update,
    saveDocument,
    feedback,
  } = actions;
  const navigate = useNavigate();
  const used = new Set(turn.citations.map((c) => c.id));
  const otherSources = turn.readCitations.filter((c) => !used.has(c.id));
  return (
    <article className="agent-turn">
      <div className="agent-question">
        {turn.query}
        <small>
          {turn.mode.toUpperCase()} ·{' '}
          {turn.target === 'new_document' ? '独立文稿' : '当前文档'}
        </small>
      </div>
      <AgentActivityTimeline
        rows={turn.activity ?? []}
        status={turn.status}
        statusLabel={
          turn.status === 'awaiting_review' && turn.result?.kind === 'plan'
            ? '等待确认计划'
            : (labels[turn.status] ?? turn.status)
        }
        reconnecting={Boolean(turn.connection)}
        questions={Object.fromEntries(
          turn.researchBrief?.questions.map((q) => [q.id, q.text]) ?? [],
        )}
      >
        {!!turn.replay?.length && <AgentReplay key={turn.runId} history={turn.replay} status={turn.status} />}
        <AgentVerificationProgress
          verification={turn.verification}
          replanning={turn.replanning}
          steps={turn.steps}
          waiting={turn.graph?.waiting}
        />
        {turn.researchEnabled && turn.runId && (
          <AgentResearchProgress
            runId={turn.runId}
            brief={turn.researchBrief}
            summary={turn.researchCoverage}
            progress={turn.researchProgress}
            result={turn.result}
            sections={turn.researchSections}
            citations={[...turn.readCitations, ...turn.citations]}
            taskLabels={Object.fromEntries(
              Object.entries(turn.steps).map(([id, step]) => [
                id,
                step.description,
              ]),
            )}
          />
        )}
      </AgentActivityTimeline>
      {capabilities?.skills_enabled === true &&
        isLoggedIn &&
        turn.skillSuggestions && (
          <AgentSkillSuggestions
            skills={turn.skillSuggestions}
            disabled={busy || skillLoading}
            onChoose={(skill) => void chooseSkill(skill)}
          />
        )}
      {turn.graph && (
        <Space wrap style={{ marginBottom: 8 }}>
          {turn.status === 'running' && (
            <Button
              size="small"
              aria-label="暂停任务"
              disabled={turn.graph.pause_requested}
              onClick={() => void pauseGraph(turn)}
            >
              {turn.graph.pause_requested ? '正在暂停' : '暂停'}
            </Button>
          )}
          {turn.graph.can_resume &&
            ['paused', 'interrupted'].includes(turn.status) && (
              <>
                <Button size="small" disabled={busy} onClick={() => void resumeGraph(turn, { action: 'continue' })}>
                  继续任务
                </Button>
                {turn.graph.payload.research_workflow && (
                  <Button size="small" disabled={busy} onClick={() => void resumeGraph(turn, {
                    action: 'continue',
                    research_mode: turn.graph?.payload.research_mode === 'stop_search' ? 'allow_search' : 'stop_search',
                  })}>
                    {turn.graph.payload.research_mode === 'stop_search' ? '恢复检索并继续' : '停止新增检索，继续写作与核验'}
                  </Button>
                )}
              </>
            )}
          {[
            'queued',
            'running',
            'paused',
            'waiting_input',
            'interrupted',
          ].includes(turn.status) && (
            <Button size="small" danger onClick={() => void stopGraph(turn)}>
              停止任务
            </Button>
          )}
          {turn.status === 'waiting_input' &&
            turn.graph.waiting?.value.type === 'clarification' && (
              <Button
                size="small"
                disabled={busy}
                onClick={() => openGraphInput(turn, 'answer')}
              >
                补充回答
              </Button>
            )}
          {turn.connection && <span>{turn.connection}</span>}
        </Space>
      )}
      {turn.error && <Alert type="error" message={turn.error} />}
      {turn.result?.kind === 'plan' && (
        <div className="agent-plan">
          <h4>{turn.result.plan.goal}</h4>
          <ol>
            {turn.result.plan.steps.map((step) => (
              <li key={step.id}>{step.description}</li>
            ))}
          </ol>
          {!!turn.result.plan.outline.length && (
            <p>章节：{turn.result.plan.outline.join(' / ')}</p>
          )}
          {!!turn.result.plan.constraints.length && (
            <p>{turn.result.plan.constraints.join('；')}</p>
          )}
          <Space>
            <AgentPlanEditor
              plan={turn.result.plan}
              maxSteps={capabilities?.limits.max_plan_steps ?? 5}
              disabled={busy}
              onSave={(plan) =>
                update(turn.id, { result: { kind: 'plan', plan } })
              }
            />
            <Button
              type="primary"
              icon={<ListChecks size={15} />}
              disabled={busy}
              onClick={() => {
                if (turn.result?.kind !== 'plan') return;
                if (turn.graph) {
                  void resumeGraph(turn, {
                    action: 'approve_plan',
                    plan: turn.result.plan,
                  });
                  return;
                }
                setMode('agent');
                void start(turn.query, 'agent', turn.result.plan);
              }}
            >
              按此计划执行
            </Button>
            <Button
              onClick={() => {
                if (turn.graph) {
                  openGraphInput(turn, 'revise_plan');
                  return;
                }
                setMode('plan');
                setQuery('调整上面的计划：');
              }}
            >
              调整计划
            </Button>
          </Space>
        </div>
      )}
      {turn.result?.kind === 'clarification' && (
        <div className="agent-plan">
          <p>{turn.result.question}</p>
          <Space wrap>
            {turn.result.choices.map((choice) => (
              <Button
                key={choice}
                disabled={busy}
                onClick={() =>
                  turn.graph
                    ? void resumeGraph(turn, {
                        action: 'answer',
                        text: choice,
                      })
                    : void start(choice)
                }
              >
                {choice}
              </Button>
            ))}
          </Space>
        </div>
      )}
      {(turn.result?.kind === 'answer' || turn.result?.kind === 'document') && (
        <div className="agent-markdown">
          <AgentMarkdown
            citations={turn.citations}
            onCitationClick={showCitation}
          >
            {turn.result.kind === 'answer'
              ? turn.result.answer
              : turn.result.markdown}
          </AgentMarkdown>
        </div>
      )}
      {!turn.result && turn.preview && (
        <div className="agent-markdown">
          <AgentMarkdown
            citations={turn.readCitations}
            onCitationClick={showCitation}
          >
            {turn.preview}
          </AgentMarkdown>
          {turn.status === 'failed' || turn.status === 'stopped' ? (
            <small>未完成候选，仅供查看</small>
          ) : null}
        </div>
      )}
      {turn.result?.kind === 'answer' && (
        <Space wrap>
          {turn.runId && turn.status === 'completed' && (
            <AgentAnswerFeedback
              runId={turn.runId}
              disabled={!isLoggedIn}
              initialValue={turn.answerFeedback}
            />
          )}
          <Button
            type="text"
            onClick={() => {
              setMode('agent');
              setQuery(`基于上面的回答编写文档：${turn.query}`);
            }}
          >
            基于此回答编写
          </Button>
        </Space>
      )}
      {turn.result?.kind === 'edits' && tracked && (
        <div className="agent-edits">
          <Space>
            <Button
              type="primary"
              disabled={
                !tracked.some((e) => e.status === 'pending') ||
                tracked.some((e) => e.status === 'conflict')
              }
              onClick={() =>
                apply(
                  turn,
                  tracked
                    .filter((e) => e.status === 'pending')
                    .map((e) => e.edit.id),
                )
              }
            >
              全部接受
            </Button>
            <Button
              onClick={() =>
                reject(
                  turn,
                  tracked
                    .filter((e) => ['pending', 'conflict'].includes(e.status))
                    .map((e) => e.edit.id),
                )
              }
            >
              全部拒绝
            </Button>
          </Space>
          {tracked.map((item) => (
            <div className={`agent-edit ${item.status}`} key={item.edit.id}>
              <div className="agent-edit-heading">
                <strong>{item.edit.explanation}</strong>
                <Tag>
                  {
                    {
                      pending: '待采纳',
                      accepted: '已接受',
                      rejected: '已拒绝',
                      conflict: '目标已变更',
                    }[item.status]
                  }
                </Tag>
              </div>
              <div className="agent-before">
                原文：{item.before.slice(0, 1200)}
              </div>
              {item.edit.operation !== 'delete' && (
                <div className="agent-after">
                  <AgentMarkdown
                    citations={turn.citations}
                    onCitationClick={showCitation}
                  >
                    {item.edit.content_markdown}
                  </AgentMarkdown>
                </div>
              )}
              <Space>
                <Button
                  size="small"
                  icon={<LocateFixed size={13} />}
                  onClick={() =>
                    editor
                      ?.chain()
                      .focus()
                      .setTextSelection({
                        from: item.from,
                        to: item.to,
                      })
                      .scrollIntoView()
                      .run()
                  }
                >
                  定位
                </Button>
                <Button
                  size="small"
                  icon={<Check size={13} />}
                  disabled={item.status !== 'pending'}
                  onClick={() => apply(turn, [item.edit.id])}
                >
                  接受
                </Button>
                <Button
                  size="small"
                  disabled={!['pending', 'conflict'].includes(item.status)}
                  onClick={() => reject(turn, [item.edit.id])}
                >
                  拒绝
                </Button>
              </Space>
            </div>
          ))}
        </div>
      )}
      {turn.result?.kind === 'document' && (
        <Space wrap>
          <Button
            type="primary"
            icon={<FilePlus2 size={15} />}
            loading={saving === turn.id}
            disabled={!!turn.createdId || turn.documentRejected}
            onClick={() => void saveDocument(turn)}
          >
            保存私有草稿
          </Button>
          {turn.createdId && (
            <Button
              onClick={() =>
                navigate(`/editor/draft?mode=knowledge&docId=${turn.createdId}`)
              }
            >
              打开编辑
            </Button>
          )}
          <Button
            icon={<ArrowDownToLine size={15} />}
            onClick={() => {
              if (turn.result?.kind !== 'document') return;
              downloadMarkdown(turn.result.title, documentMarkdown(turn.result, turn.citations));
            }}
          >
            下载 Markdown
          </Button>
          {!turn.createdId && !turn.documentRejected && (
            <Button
              onClick={() => {
                update(turn.id, {
                  documentRejected: true,
                  status: 'completed',
                });
                feedback(turn, 'discarded');
              }}
            >
              放弃文稿
            </Button>
          )}
        </Space>
      )}
      {!!turn.citations.length && (
        <details className="agent-sources">
          <summary>引用来源 · {turn.citations.length}</summary>
          {turn.citations.map((c, index) => (
            <button key={c.id} onClick={() => showCitation(c)}>
              [{index + 1}] {c.title}
              {c.version !== undefined ? ` · v${c.version}` : ''}
            </button>
          ))}
        </details>
      )}
      {!!otherSources.length && (
        <details className="agent-sources">
          <summary>
            {turn.result ? '其他已读取资料' : '已读取资料'} ·{' '}
            {otherSources.length}
          </summary>
          {otherSources.map((c) => (
            <button key={c.id} onClick={() => showCitation(c)}>
              {c.title}
            </button>
          ))}
        </details>
      )}
    </article>
  );
}
