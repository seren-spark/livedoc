import { recordFrame, type Frame } from './agent-replay';
import { type ResearchProgress } from './AgentResearchProgress';
import type { ResearchBrief, ResearchCoverageSummary } from '@/api/agent-research';
import { updateAgentActivity, type AgentActivity } from './agent-activity';
import { type WritingSkillSummary } from '@/api/agent-skills';
import { type GraphRun } from '@/api/document-agent-graph';
import type {
  AgentEvent,
  AgentCitation,
  AgentMode,
  AgentResult,
  OutputTarget,
  AgentVerification,
  AgentReplanning,
} from '@/api/document-agent.types';

export interface Turn {
  id: string;
  query: string;
  mode: AgentMode;
  target: OutputTarget;
  status: string;
  runId?: string;
  graph?: GraphRun;
  connection?: string;
  steps: Record<string, { description: string; status: string }>;
  activity?: AgentActivity[];
  replay?: Frame[];
  preview: string;
  result?: AgentResult;
  citations: AgentCitation[];
  readCitations: AgentCitation[];
  error?: string;
  verification?: AgentVerification;
  researchEnabled?: boolean;
  researchBrief?: ResearchBrief;
  researchCoverage?: ResearchCoverageSummary;
  researchProgress?: Record<string, ResearchProgress>;
  researchSections?: Record<string, { title: string; status: string; reused?: boolean }>;
  replanning?: AgentReplanning;
  skillSuggestions?: WritingSkillSummary[];
  createdId?: string;
  documentRejected?: boolean;
  answerFeedback?: 'helpful' | 'incorrect';
}

function toolLabel(name: string) {
  return (
    (
      {
        read_current_document: '读取当前正文',
        read_reference: '读取参考资料',
        read_knowledge_document: '追读知识文档',
        read_task_evidence: '取回原证据片段',
        search_knowledge_base: '检索知识库',
        list_templates: '查找模板',
        read_template: '读取模板',
        list_categories: '读取分类',
        propose_document_edits: '生成修改建议',
        propose_new_document: '编写独立文稿',
        submit_plan: '生成计划',
        finish_answer: '整理结果',
        request_clarification: '确认需求',
      } as Record<string, string>
    )[name] ?? (name?.startsWith('mcp__') ? '读取联网资料' : name)
  );
}

// Transport ordering, persistence and editor effects belong to the run, outside this transition.
export function reduceAgentTurn(turn: Turn, event: AgentEvent): Turn {
  const d = event.data;
  const next: Turn = {
    ...turn,
    runId: d.run_id,
    activity: updateAgentActivity(turn.activity ?? [], event, toolLabel),
    replay: recordFrame(turn.replay, event, turn.researchBrief),
  };
  switch (event.event) {
    case 'graph_state': {
      const state = d as unknown as GraphRun;
      const waiting = state.waiting?.value;
      return {
        ...next,
        graph: state,
        researchEnabled: Boolean(state.payload.research_workflow),
        status: state.status,
        connection: undefined,
        error: state.payload.error,
        ...(waiting?.type === 'plan'
          ? {
              result: {
                kind: 'plan',
                plan: waiting.plan!,
              } as AgentResult,
            }
          : {}),
        ...(waiting?.type === 'clarification'
          ? {
              result: {
                kind: 'clarification',
                question: waiting.question!,
                choices: waiting.choices ?? [],
              } as AgentResult,
            }
          : {}),
      };
    }
    case 'graph_connection':
      return { ...next, connection: d.message };
    case 'route':
      return { ...next, status: turn.graph?.status ?? 'executing' };
    case 'step':
      return {
        ...next,
        steps: {
          ...turn.steps,
          [d.id ?? 'plan']: {
            description: d.description,
            status: d.status,
          },
        },
        status: turn.graph?.status ?? 'executing',
      };
    case 'tool_start':
      return {
        ...next,
        steps: {
          ...turn.steps,
          [d.call_id]: {
            description: toolLabel(d.name),
            status: 'running',
          },
        },
      };
    case 'tool_result':
      return {
        ...next,
        steps: {
          ...turn.steps,
          [d.call_id]: {
            description: toolLabel(d.name),
            status: d.status === 'success' ? 'done' : 'failed',
          },
        },
        readCitations: d.citations ?? turn.readCitations,
      };
    case 'delta':
      return { ...next, preview: turn.preview + d.text };
    case 'reflection':
      return { ...next, status: turn.graph?.status ?? 'reflecting' };
    case 'verification':
      return { ...next, verification: d as unknown as AgentVerification };
    case 'research_brief':
      return { ...next, researchEnabled: true, researchBrief: d.brief };
    case 'research_coverage':
      return {
        ...next,
        researchEnabled: true,
        researchCoverage: {
          seq: d.seq,
          candidate_version: d.candidate_version,
          deliverable: d.deliverable,
          completeness: d.completeness,
          challenge_count: d.challenge_count ?? d.challenges?.length ?? 0,
        },
      };
    case 'research_progress':
      return {
        ...next,
        researchEnabled: true,
        researchProgress: {
          ...turn.researchProgress,
          [d.task_id ?? 'research']: d as unknown as ResearchProgress,
        },
      };
    case 'research_section':
      return {
        ...next,
        researchEnabled: true,
        researchSections: {
          ...turn.researchSections,
          [d.section_id]: { title: d.title, status: d.status, reused: d.reused === true },
        },
      };
    case 'skill_suggestions':
      return { ...next, skillSuggestions: d.skills ?? [] };
    case 'replanning': {
      const replanning = d as unknown as AgentReplanning;
      const steps = { ...turn.steps };
      for (const stepId of replanning.invalidated_steps)
        steps[stepId] = {
          description: steps[stepId]?.description ?? stepId,
          status: 'invalidated',
        };
      for (const stepId of replanning.reused_steps)
        steps[stepId] = {
          description: steps[stepId]?.description ?? stepId,
          status: 'done',
        };
      return { ...next, replanning, steps };
    }
    case 'result':
      return {
        ...next,
        result: d.result,
        citations: d.citations ?? [],
        createdId:
          d.feedback?.document === 'created'
            ? d.result?.document_id
            : turn.createdId,
        documentRejected:
          d.feedback?.document === 'discarded' || turn.documentRejected,
        answerFeedback: d.feedback?.answer ?? turn.answerFeedback,
      };
    case 'error':
      return { ...next, error: d.message, status: 'failed', result: undefined };
    case 'done':
      return { ...next, status: d.status };
    default:
      return next;
  }
}
