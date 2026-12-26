import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@/api/document-agent.types';
import { reduceAgentTurn, type Turn } from './agent-turn';

const initial: Turn = {
  id: 'turn',
  query: '总结',
  mode: 'agent',
  target: 'current_document',
  status: 'running',
  steps: {},
  preview: '',
  citations: [],
  readCitations: [],
};
function event(
  event: string,
  data: Record<string, unknown>,
  seq = 1,
): AgentEvent {
  return { event, data: { run_id: 'run', seq, ...data } };
}

describe('agent turn event replay', () => {
  it('keeps worker and chapter dependencies in one ordered replay without raw bodies', () => {
    const turn = [
      event('research_brief', { brief: { sections: [{ id: 'b', depends_on: ['a'] }] } }, 1),
      event('worker_progress', { node_id: 'primary', status: 'done', prompt: '内部提示' }, 2),
      event('research_section', { section_id: 'a', status: 'done', reused: true }, 3),
      event('research_section', { section_id: 'b', status: 'writing' }, 4),
    ].reduce(reduceAgentTurn, initial);
    expect(turn.replay?.map(row => [row.status, row.parents])).toEqual([
      ['done', []], ['reused', ['primary']], ['running', ['section:a']],
    ]);
    expect(JSON.stringify(turn.replay)).not.toContain('内部提示');
  });
  it('keeps only summary fields even when an older server replays detailed coverage', () => {
    const next = reduceAgentTurn(initial, event('research_coverage', {
      candidate_version: 1, deliverable: true, completeness: 'complete',
      challenges: [{ claim: '私密原句' }], recovery: { instruction: '私密指令' }, items: [{ reason: '私密资料' }],
    }, 7));
    expect(next.researchCoverage).toEqual({
      seq: 7, candidate_version: 1, deliverable: true, completeness: 'complete', challenge_count: 1,
    });
    expect(JSON.stringify(next)).not.toContain('私密');
  });
  it('replaying the same stream from the same initial state is deterministic', () => {
    const events = [
      event('model_progress', {
        id: 'write',
        stage: 'write',
        status: 'running',
        at_ms: 25,
      }),
      event('delta', { text: '部分' }, 2),
      event('delta', { text: '结果' }, 3),
      event(
        'model_progress',
        { id: 'write', stage: 'write', status: 'done', duration_ms: 80 },
        4,
      ),
    ];
    const result = events.reduce(reduceAgentTurn, initial);
    expect(result).toEqual(events.reduce(reduceAgentTurn, initial));
    expect(result.preview).toBe('部分结果');
    expect(result.activity).toMatchObject([
      { id: 'model:write', startedAt: 25, durationMs: 80, status: 'done' },
    ]);
    expect(initial.preview).toBe('');
    expect(initial.activity).toBeUndefined();
  });

  it('keeps synthetic snapshot, result and done with the same cursor', () => {
    const result = { kind: 'document', document_id: 'saved' };
    const turn = [
      event('graph_connection', { message: '重连中' }),
      event('graph_state', {
        status: 'completed',
        payload: { research_workflow: true },
      }),
      event('result', {
        result,
        citations: [{ id: 'source' }],
        feedback: { document: 'created' },
      }),
      event('done', { status: 'completed' }),
    ].reduce(reduceAgentTurn, initial);
    expect(turn).toMatchObject({
      runId: 'run',
      status: 'completed',
      result,
      researchEnabled: true,
      createdId: 'saved',
      citations: [{ id: 'source' }],
    });
    expect(turn.connection).toBeUndefined();
  });

  it('keeps approval and clarification actions from the waiting snapshot', () => {
    const plan = { goal: '写报告' };
    const waiting = (value: object) =>
      event('graph_state', {
        status: 'waiting_input',
        payload: {},
        waiting: { value },
      });
    const first = reduceAgentTurn(initial, waiting({ type: 'plan', plan }));
    const second = reduceAgentTurn(
      first,
      waiting({ type: 'clarification', question: '范围？' }),
    );
    expect(first.result).toEqual({ kind: 'plan', plan });
    expect(second.result).toEqual({
      kind: 'clarification',
      question: '范围？',
      choices: [],
    });
    expect(reduceAgentTurn(second, event('route', {})).status).toBe(
      'waiting_input',
    );
  });

  it('marks invalidated and reused steps without mutating previous messages', () => {
    const previous = reduceAgentTurn(
      initial,
      event('step', { id: 'a', description: '阅读', status: 'done' }),
    );
    const revised = reduceAgentTurn(
      previous,
      event('replanning', { invalidated_steps: ['a'], reused_steps: ['b'] }, 2),
    );
    expect(revised.steps).toEqual({
      a: { description: '阅读', status: 'invalidated' },
      b: { description: 'b', status: 'done' },
    });
    expect(previous.steps).toEqual({
      a: { description: '阅读', status: 'done' },
    });
  });

  it('keeps sources read by tools separate from citations in the final answer', () => {
    const call = { name: 'read_reference', call_id: 'read' };
    const turn = [
      event('tool_start', call),
      event(
        'tool_result',
        { ...call, status: 'success', citations: [{ id: 'a' }, { id: 'b' }] },
        2,
      ),
      event(
        'result',
        {
          result: { kind: 'answer' },
          citations: [{ id: 'b' }],
          feedback: { answer: 'helpful' },
        },
        3,
      ),
    ].reduce(reduceAgentTurn, initial);
    expect(turn.steps.read).toEqual({
      description: '读取参考资料',
      status: 'done',
    });
    expect(turn.activity).toHaveLength(1);
    expect(turn.readCitations).toHaveLength(2);
    expect(turn.citations).toEqual([{ id: 'b' }]);
    expect(turn.answerFeedback).toBe('helpful');
  });

  it('merges progress by task and chapter and keeps the verification outcome', () => {
    const turn = [
      event('research_progress', { task_id: 'a', searches: 1 }),
      event('research_progress', { task_id: 'b', searches: 2 }, 2),
      event(
        'research_section',
        { section_id: 'first', title: '概述', status: 'writing' },
        3,
      ),
      event('research_section', { section_id: 'first', title: '概述', status: 'done', reused: true }, 4),
      event('verification', { status: 'passed' }, 5),
    ].reduce(reduceAgentTurn, initial);
    expect(turn).toMatchObject({
      researchEnabled: true,
      researchProgress: { a: { searches: 1 }, b: { searches: 2 } },
      researchSections: { first: { title: '概述', status: 'done', reused: true } },
      verification: { status: 'passed' },
    });
    expect(turn.activity).toContainEqual(expect.objectContaining({ id: 'section:first', label: '复用章节 · 概述' }));
  });

  it('removes the candidate on failure so it cannot be adopted', () => {
    const candidate = reduceAgentTurn(
      initial,
      event('result', { result: { kind: 'document' } }),
    );
    const failed = reduceAgentTurn(
      candidate,
      event('error', { message: '校验失败' }, 2),
    );
    expect(failed).toMatchObject({ status: 'failed', error: '校验失败' });
    expect(failed.result).toBeUndefined();
    expect(candidate.result).toBeDefined();
  });
});
