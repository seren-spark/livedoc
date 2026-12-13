// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import type { AgentEvent } from '@/api/document-agent.types';

const api = vi.hoisted(() => ({
  control: vi.fn(),
  stream: vi.fn(),
  list: vi.fn(),
  subscribe: vi.fn(),
}));
vi.mock('@/contexts/authContext', () => ({
  useAuth: () => ({ isLoggedIn: true }),
}));
vi.mock('@/api/document-agent', () => ({
  agentCapabilities: async () => ({ enabled: true, graph_enabled: true }),
}));
vi.mock('@/api/document-agent-graph', () => ({
  controlGraphRun: api.control,
  listGraphRuns: api.list,
  subscribeGraphRun: api.subscribe,
  streamGraphDocumentAgent: api.stream,
}));
vi.mock('@/api/workspace', () => ({ getTemplates: async () => [] }));
vi.mock('@/api/rag', () => ({
  listKnowledgeDocuments: async () => ({ items: [] }),
}));
vi.mock('@/lib/document-agent-editor', () => ({
  documentKey: (id: { local_id: string }) => id.local_id,
  registerAgentSuggestions: () => () => {},
  setTracked: vi.fn(),
  captureSnapshot: (_: unknown, id: { local_id: string }) => ({
    docKey: id.local_id,
    wire: { json: {} },
  }),
}));
import DocumentAgentPanel from './DocumentAgentPanel';

const editor = { on: vi.fn(), off: vi.fn() } as unknown as Editor;
let root: Root;
const layout = document.createElement('style');
// rc-textarea reads numeric box dimensions that jsdom does not set by default.
layout.textContent =
  'textarea { padding: 2px !important; border: 1px solid !important; }';
const render = async (id: string) =>
  act(async () => {
    root.render(
      <MemoryRouter>
        <DocumentAgentPanel
          editor={editor}
          title="测试"
          identity={{ kind: 'unsaved', local_id: id }}
          open
          onClose={vi.fn()}
          onRequireLogin={vi.fn()}
        />
      </MemoryRouter>,
    );
  });
const answer = (text: string): AgentEvent => ({
  event: 'result',
  data: {
    run_id: 'run',
    seq: 1,
    result: { kind: 'answer', answer: text, citation_ids: [] },
  },
});
beforeEach(() => {
  vi.resetAllMocks();
  api.list.mockResolvedValue([]);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  document.head.appendChild(layout);
  sessionStorage.setItem('token', 'test');
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  layout.remove();
  sessionStorage.clear();
});
describe('document agent panel wiring', () => {
  it('sends a composer prompt, renders the response and ignores late events after a document switch', async () => {
    api.stream.mockImplementation(async (_request, emit) =>
      emit(answer('文稿建议')),
    );
    await render('first');
    const prompt = document.querySelectorAll<HTMLButtonElement>(
      '.agent-empty button',
    )[1];
    await act(async () => prompt.click());
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('button[aria-label="发送"]')!
        .click(),
    );
    expect(api.stream.mock.calls[0][0].query).toContain('编写一篇');
    expect(document.querySelector('.agent-markdown')?.textContent).toContain(
      '文稿建议',
    );
    await render('second');
    await act(async () => {
      api.stream.mock.calls[0][1](answer('旧文稿'));
    });
    expect(document.querySelector('.agent-turn')).toBeNull();
    expect(document.querySelector('.agent-empty')).not.toBeNull();
  });
  it('replays a restored graph into a single reply without starting another request', async () => {
    api.list.mockResolvedValue([
      {
        run_id: 'run',
        conversation_id: 'conversation',
        mode: 'agent',
        status: 'completed',
        payload: { query: '恢复问题', output_target: 'current_document' },
      },
    ]);
    api.subscribe.mockImplementation(async (_id, _json, emit) =>
      emit(answer('已恢复的回答')),
    );
    await render('saved');
    expect(document.querySelectorAll('.agent-turn')).toHaveLength(1);
    expect(document.querySelector('.agent-markdown')?.textContent).toContain(
      '已恢复的回答',
    );
    expect(api.stream).not.toHaveBeenCalled();
  });

  it('does not subscribe to a late resume response after switching documents', async () => {
    const paused = {
      run_id: 'run',
      conversation_id: 'conversation',
      mode: 'agent',
      status: 'paused',
      can_resume: true,
      payload: { query: '问题', output_target: 'current_document' },
    };
    api.list.mockResolvedValue([paused]);
    api.subscribe.mockResolvedValue(undefined);
    let complete!: (value: unknown) => void;
    api.control.mockReturnValue(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    await render('first');
    const resume = Array.from(document.querySelectorAll('button')).find(
      (button) => button.textContent?.includes('继续任务'),
    );
    await act(async () => resume!.click());
    expect(api.control).toHaveBeenCalledWith('run', 'resume', {
      action: 'continue',
    });
    const calls = api.subscribe.mock.calls.length;
    api.list.mockResolvedValue([]);
    await render('second');
    await act(async () => complete({ ...paused, status: 'running' }));
    expect(api.subscribe).toHaveBeenCalledTimes(calls);
    expect(document.querySelector('.agent-turn')).toBeNull();
  });
});
