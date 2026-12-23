import type { AgentEvent } from '@/api/document-agent.types';

const modelLabels: Record<string, string> = {
  understand: '理解需求',
  plan: '规划执行步骤',
  process: '整理资料',
  research: '分析研究资料',
  read: '分析已读资料',
  write: '生成回复',
  coverage: '检查问题覆盖',
  verify: '核验内容与引用',
  revise: '修订候选',
};

export interface SupplementActivity {
  round?: number;
  trigger?: 'supervisor' | 'coverage' | 'verification';
  reason?: string;
  question_ids: string[];
  questions?: { question_id: string; new_evidence: boolean }[];
  searches?: number;
  search_stop?: string;
}

export interface AgentActivity {
  id: string;
  label: string;
  status: string;
  startedAt?: number;
  durationMs?: number;
  supplement?: SupplementActivity;
}

export function updateAgentActivity(rows: AgentActivity[], event: AgentEvent, toolLabel: (name: string) => string): AgentActivity[] {
  const data = event.data;
  if (event.event === 'run_started' && data.graph && data.seq > 0) {
    return rows.map(row => row.status === 'running' || row.status === 'waiting'
      ? { ...row, status: 'interrupted' } : row);
  }
  let next: AgentActivity;
  switch (event.event) {
    case 'model_progress':
      next = { id: `model:${data.id}`, label: modelLabels[data.stage] ?? '等待模型响应', status: data.status,
        startedAt: data.status === 'running' ? data.at_ms : undefined, durationMs: data.duration_ms };
      break;
    case 'step':
      next = { id: `step:${data.id ?? 'plan'}`, label: data.description, status: data.status };
      break;
    case 'plan':
      if (!rows.some(row => row.id === 'step:plan')) return rows;
      next = { id: 'step:plan', label: '生成执行计划', status: 'done' };
      break;
    case 'tool_start':
    case 'tool_result':
      next = { id: `tool:${data.call_id}`, label: toolLabel(data.name),
        status: event.event === 'tool_start' ? 'running' : data.status === 'success' ? 'done' : 'failed' };
      break;
    case 'research_section':
      next = { id: `section:${data.section_id}`, label: `${data.reused ? '复用章节' : '撰写章节'} · ${data.title}`,
        status: data.status === 'writing' ? 'running' : data.status };
      break;
    case 'research_supplement':
      next = { id: `supplement:${data.id}`, label: data.round ? `第 ${data.round} 轮补查` : '停止追加补查',
        status: data.status, supplement: data as unknown as SupplementActivity,
        startedAt: data.status === 'running' ? data.at_ms : undefined };
      break;
    case 'research_progress':
      return rows.map(row => row.id === `supplement:${data.task_id}` && row.supplement
        ? { ...row, supplement: { ...row.supplement, searches: data.searches, search_stop: data.stop_reason } }
        : row);
    case 'verification':
      next = { id: 'verification', label: '核验证据',
        status: data.status === 'passed' ? 'done' : data.status === 'incomplete' ? 'failed' : 'running' };
      break;
    case 'reflection':
      next = { id: 'reflection', label: '检查候选',
        status: ['passed', 'revised'].includes(data.status) ? 'done' : data.status === 'incomplete' ? 'failed' : 'running' };
      break;
    case 'context_compacting':
    case 'context_compacted':
      next = { id: 'context', label: '整理长文上下文', status: event.event === 'context_compacting' ? 'running' : 'done' };
      break;
    case 'context_retrieved':
      next = { id: 'context-retrieved', label: '取回原证据片段', status: 'done' };
      break;
    default: return rows;
  }
  const previous = rows.find(row => row.id === next.id);
  if (!previous) return [...rows, next];
  // Updating a row preserves its original position in the timeline.
  return rows.map(row => row.id === next.id ? { ...next, startedAt: next.startedAt ?? row.startedAt } : row);
}
