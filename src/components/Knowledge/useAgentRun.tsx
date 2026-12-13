import { useEffect, useState } from 'react';
import { Input, Modal, message } from 'antd';
import type { Editor } from '@tiptap/core';
import {
  agentFeedback,
  streamDocumentAgent,
  type AgentCapabilities,
} from '@/api/document-agent';
import {
  streamGraphDocumentAgent,
  subscribeGraphRun,
  controlGraphRun,
  type GraphResume,
} from '@/api/document-agent-graph';
import type {
  AgentEvent,
  AgentMode,
  DocumentIdentity,
  ExecutionPlan,
} from '@/api/document-agent.types';
import { type KnowledgeScope } from '@/api/rag';
import {
  captureSnapshot,
  documentKey,
  restoreAgentSelection,
  setTracked,
  trackEdits,
  type LocalSnapshot,
  type TrackedEdit,
} from '@/lib/document-agent-editor';
import { reduceAgentTurn, type Turn } from './agent-turn';
import type { useAgentComposer } from './useAgentComposer';
import { type useAgentRunRefs, useAgentRecovery } from './useAgentRecovery';
import type { Attachment } from './useAgentMaterials';

interface RunOptions {
  editor: Editor | null;
  title: string;
  identity: DocumentIdentity;
  open: boolean;
  isLoggedIn: boolean;
  capabilities?: AgentCapabilities;
  composer: ReturnType<typeof useAgentComposer>;
  attachments: Attachment[];
  refs: ReturnType<typeof useAgentRunRefs>;
}
const uid = () => crypto.randomUUID();
export function useAgentRun({
  editor,
  title,
  identity,
  open,
  isLoggedIn,
  capabilities,
  composer,
  attachments,
  refs,
}: RunOptions) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [tracked, setTrackedState] = useState<TrackedEdit[]>([]);
  const [busy, setBusy] = useState(false);
  const {
    controller,
    conversation,
    snapshot,
    revision,
    activeTurn,
    generation,
    eventCursor,
    identityRef,
    mounted,
    restoredRun,
    graphSnapshot,
    selectionNeedsRestore,
    pendingGraphStop,
  } = refs;
  const {
    target,
    thinking,
    web,
    scope,
    template,
    skillSelection,
    setPreferencesRefresh,
    setPreferencesUpdated,
    setQuery,
  } = composer;
  const key = documentKey(identity);
  const update = (id: string, patch: Partial<Turn>) =>
    setTurns((items) =>
      items.map((t) => (t.id === id ? { ...t, ...patch } : t)),
    );
  const handleAgentEvent =
    (id: string, token: number, local: LocalSnapshot) =>
    (event: AgentEvent) => {
      if (!editor) return;

      if (
        !mounted.current ||
        token !== generation.current ||
        documentKey(identityRef.current) !== local.docKey
      )
        return;
      const d = event.data;
      if (
        Number.isSafeInteger(d.seq) &&
        d.seq > (eventCursor.current.get(d.run_id) ?? 0)
      )
        eventCursor.current.set(d.run_id, d.seq);
      if (event.event === 'preferences_updated') {
        setPreferencesRefresh((value) => value + 1);
        setPreferencesUpdated(true);
      }
      if (event.event === 'run_started') {
        if (d.graph) graphSnapshot.current = true;
        if (d.graph && pendingGraphStop.current) {
          pendingGraphStop.current = false;
          void controlGraphRun(d.run_id, 'stop')
            .then((run) => update(id, { graph: run, status: run.status }))
            .catch((error) =>
              message.warning(error.response?.data?.message ?? error.message),
            );
        }
        restoredRun.current = d.run_id;
        try {
          if (!selectionNeedsRestore.current)
            sessionStorage.setItem(
              `livedoc:agent:last:${local.docKey}`,
              JSON.stringify({
                runId: d.run_id,
                selection: local.selection,
                graph: Boolean(d.graph),
              }),
            );
        } catch {
          /* The live result remains usable when browser storage is full. */
        }
      }
      setTurns((items) =>
        items.map((turn) =>
          turn.id === id ? reduceAgentTurn(turn, event) : turn,
        ),
      );
      if (event.event === 'result' && d.result?.kind === 'edits') {
        try {
          const edits = d.result.edits.filter(
            (edit: any) =>
              !['accepted', 'rejected'].includes(d.feedback?.[edit.id]),
          );
          if (
            d.graph_restored &&
            selectionNeedsRestore.current &&
            d.selection
          ) {
            let saved: any;
            try {
              saved = JSON.parse(
                sessionStorage.getItem(`livedoc:agent:last:${local.docKey}`) ??
                  'null',
              );
            } catch {
              /* optional */
            }
            restoreAgentSelection(
              editor,
              local,
              d.selection,
              saved?.selection ?? local.selection,
              edits,
            );
            selectionNeedsRestore.current = false;
          }
          trackEdits(editor, local, edits);
        } catch (error: any) {
          update(id, {
            status: 'failed',
            error: error.message,
            result: undefined,
          });
        }
      }
    };

  const resetRun = () => {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    activeTurn.current = null;
    eventCursor.current.clear();
    pendingGraphStop.current = false;
    graphSnapshot.current = false;
    selectionNeedsRestore.current = false;
    setBusy(false);
    setTurns([]);
    conversation.current = uid();
    snapshot.current = null;
    restoredRun.current = null;
    if (editor && !editor.isDestroyed) setTracked(editor, []);
  };
  useEffect(() => {
    resetRun();
  }, [key, editor]);
  useEffect(() => {
    if (!isLoggedIn) resetRun();
  }, [isLoggedIn]);
  useAgentRecovery({
    refs,
    editor,
    identity,
    title,
    open,
    isLoggedIn,
    busy,
    capabilities,
    setTurns,
    setBusy,
    setTrackedState,
    handleAgentEvent,
  });
  const feedback = (
    turn: Turn,
    action: string,
    editId?: string,
    docId?: string,
  ) => {
    if (turn.runId)
      void agentFeedback(turn.runId, action, editId, docId)
        .then((result) => {
          if (mounted.current)
            setTurns((items) =>
              items.map((item) =>
                item.id === turn.id && item.status !== 'completed'
                  ? { ...item, status: result.status }
                  : item,
              ),
            );
        })
        .catch(() => message.warning('操作已完成，但采纳记录上报失败'));
  };
  const execute = async (
    text: string,
    nextMode: AgentMode,
    confirmedPlan?: ExecutionPlan,
  ) => {
    if (!editor) return;
    const token = ++generation.current;
    restoredRun.current = null;
    const local = captureSnapshot(
      editor,
      identityRef.current,
      title,
      revision.current,
    );
    snapshot.current = local;
    selectionNeedsRestore.current = false;
    graphSnapshot.current = Boolean(capabilities?.graph_enabled);
    pendingGraphStop.current = false;
    setTracked(editor, []);
    const id = uid();
    activeTurn.current = id;
    const frozenTarget = target;
    const frozenSkill =
      capabilities?.skills_enabled === true ? skillSelection : undefined;
    setTurns((items) => [
      ...items,
      {
        id,
        query: text,
        mode: nextMode,
        target: frozenTarget,
        status: 'routing',
        steps: {},
        preview: '',
        citations: [],
        readCitations: [],
      },
    ]);
    setQuery('');
    setBusy(true);
    const abort = new AbortController();
    controller.current = abort;
    const knowledgeScope: KnowledgeScope | undefined =
      scope === 'none'
        ? undefined
        : {
            private: scope === 'private',
            public: scope === 'public',
            team: scope === 'team',
            document_ids: attachments
              .filter((a) => a.reference.kind === 'document')
              .map((a) => a.reference.doc_id!),
          };
    try {
      const stream = capabilities?.graph_enabled
        ? streamGraphDocumentAgent
        : streamDocumentAgent;
      await stream(
        {
          request_id: uid(),
          conversation_id: conversation.current,
          mode: nextMode,
          output_target: frozenTarget,
          query: text,
          deep_thinking: thinking,
          allow_web: web,
          editor_snapshot: local.wire,
          references: attachments.map((a) => a.reference),
          knowledge_scope: knowledgeScope,
          template_id: template,
          ...(frozenSkill
            ? {
                skill_id: frozenSkill.skill.skill_id,
                skill_revision: frozenSkill.skill.revision,
                skill_inputs: { ...frozenSkill.inputs },
              }
            : {}),
          confirmed_plan: confirmedPlan,
        },
        handleAgentEvent(id, token, local),
        abort.signal,
      );
    } catch (error: any) {
      if (token === generation.current && mounted.current)
        update(id, {
          status: error.name === 'AbortError' ? 'stopped' : 'failed',
          error: error.name === 'AbortError' ? undefined : error.message,
          result: undefined,
        });
    } finally {
      if (token === generation.current && mounted.current) {
        controller.current = null;
        setBusy(false);
      }
    }
  };
  const resumeGraph = async (turn: Turn, input: GraphResume) => {
    if (!editor || !turn.runId || busy) return;
    const abort = new AbortController();
    const token = ++generation.current;
    const local =
      snapshot.current ??
      captureSnapshot(editor, identityRef.current, title, revision.current);
    snapshot.current = local;
    activeTurn.current = turn.id;
    controller.current?.abort();
    controller.current = abort;
    setBusy(true);
    try {
      const run = await controlGraphRun(turn.runId, 'resume', input);
      if (abort.signal.aborted || generation.current !== token) return;
      update(turn.id, {
        graph: run,
        status: run.status,
        error: undefined,
        result: undefined,
      });
      await subscribeGraphRun(
        turn.runId,
        local.wire.json,
        handleAgentEvent(turn.id, token, local),
        abort.signal,
        eventCursor.current.get(turn.runId) ?? 0,
      );
    } catch (error: any) {
      if (!abort.signal.aborted)
        message.warning(error.response?.data?.message ?? error.message);
    } finally {
      if (mounted.current && token === generation.current) {
        controller.current = null;
        setBusy(false);
      }
    }
  };
  const pauseGraph = async (turn: Turn) => {
    try {
      const run = await controlGraphRun(turn.runId!, 'pause');
      update(turn.id, { graph: run, status: run.status });
    } catch (error: any) {
      message.warning(error.response?.data?.message ?? error.message);
    }
  };
  const stopGraph = async (turn: Turn) => {
    try {
      const run = await controlGraphRun(turn.runId!, 'stop');
      update(turn.id, { graph: run, status: run.status });
      if (activeTurn.current === turn.id && run.status === 'stopped') {
        controller.current?.abort();
        controller.current = null;
        setBusy(false);
      }
    } catch (error: any) {
      message.warning(error.response?.data?.message ?? error.message);
    }
  };
  const openGraphInput = (turn: Turn, action: 'revise_plan' | 'answer') => {
    let text = '';
    Modal.confirm({
      title: action === 'revise_plan' ? '调整计划' : '补充回答',
      content: (
        <Input.TextArea
          autoFocus
          maxLength={4000}
          onChange={(event) => {
            text = event.target.value;
          }}
        />
      ),
      onOk: () => {
        if (!text.trim()) return Promise.reject(new Error('请输入内容'));
        return resumeGraph(turn, { action, text });
      },
    });
  };
  const onStop = () => {
    const turn = turns.find((t) => t.id === activeTurn.current);
    if (turn?.graph) void stopGraph(turn);
    else {
      if (graphSnapshot.current) pendingGraphStop.current = true;
      controller.current?.abort();
    }
  };
  return {
    turns,
    tracked,
    busy,
    update,
    feedback,
    execute,
    resumeGraph,
    pauseGraph,
    stopGraph,
    openGraphInput,
    onStop,
    resetRun,
  };
}
