import type { AgentEvent } from '@/api/document-agent.types';
import type { ResearchBrief } from '@/api/agent-research';

export type Frame = {
  seq: number;
  id: string;
  parents: string[];
  role: string;
  status: string;
  tools: string[];
  metrics: string[];
  code?: string;
};

const metrics = {
  duration_ms: '耗时 (ms)', prompt_tokens: '输入 Token', completion_tokens: '输出 Token',
  model_requests: '模型请求', tool_calls: '工具调用', searches: '检索', evidence_count: '证据', compactions: '压缩',
};
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(v => typeof v === 'string') : [];

// Replay only structural data. No source bodies, model messages or tool arguments.
export function recordFrame(history: Frame[] | undefined, event: AgentEvent, brief?: ResearchBrief) {
  const d = event.data;
  if (!Number.isSafeInteger(d.seq) || d.seq <= (history?.at(-1)?.seq ?? -1)) return history;
  if (event.event === 'research_section' && typeof d.section_id === 'string') {
    const deps = brief?.sections?.find(section => section.id === d.section_id)?.depends_on ?? [];
    const section: Frame = {
      seq: d.seq, id: 'section:' + d.section_id, role: '章节',
      parents: deps.length ? deps.map(id => 'section:' + id) : ['primary'],
      status: d.reused ? 'reused' : d.status === 'writing' ? 'running' : d.status,
      tools: [], metrics: [],
    };
    return [...(history ?? []), section];
  }
  if (event.event !== 'worker_progress' || typeof d.node_id !== 'string') return history;
  const frame: Frame = {
    seq: d.seq, id: d.node_id, parents: strings(d.depends_on),
    role: d.capability === 'read' ? '阅读' : d.capability === 'search' ? '检索' : d.capability === 'compose' ? '撰写' : '主任务',
    status: d.status, tools: strings(d.tools),
    metrics: Object.entries(metrics).filter(([key]) => Number.isFinite(d[key]))
      .map(([key, label]) => label + ' ' + d[key]),
    code: typeof d.code === 'string' ? d.code : undefined,
  };
  return [...(history ?? []), frame];
}

export function projectFrames(history: Frame[], count: number) {
  const nodes = new Map<string, Frame & { attempt: number; level: number; column: number }>();
  const widths: number[] = [];
  for (const frame of history.slice(0, count)) {
    const prev = nodes.get(frame.id);
    const attempt = (prev?.attempt ?? 0) + Number(frame.status === 'running');
    nodes.set(frame.id, { ...frame, attempt: Math.max(1, attempt), level: 0, column: 0 });
  }
  // Replanning may change dependencies. Only draw edges to observed predecessors.
  const edges: { from: string; to: string }[] = [];
  for (const node of [...nodes.values()].sort((a, b) => a.seq - b.seq)) {
    for (const id of node.parents) {
      const parent = nodes.get(id);
      if (!parent || parent.seq >= node.seq) continue;
      node.level = Math.max(node.level, parent.level + 1);
      edges.push({ from: id, to: node.id });
    }
    node.column = widths[node.level] ?? 0;
    widths[node.level] = node.column + 1;
  }
  return { nodes, edges, widths };
}
