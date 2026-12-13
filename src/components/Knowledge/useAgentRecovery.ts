import { useEffect, useRef } from 'react';
import { message } from 'antd';
import type { Editor } from '@tiptap/core';
import { restoreAgentRun, type AgentCapabilities } from '@/api/document-agent';
import { subscribeGraphRun, listGraphRuns } from '@/api/document-agent-graph';
import type { AgentEvent, DocumentIdentity } from '@/api/document-agent.types';
import {
  captureSnapshot,
  documentKey,
  mapSnapshot,
  registerAgentSuggestions,
  restoreAgentSelection,
  trackEdits,
  type LocalSnapshot,
  type TrackedEdit,
} from '@/lib/document-agent-editor';
import { type Turn } from './agent-turn';

const uid = () => crypto.randomUUID();
export function useAgentRunRefs(identity: DocumentIdentity) {
  const controller = useRef<AbortController | null>(null);
  const conversation = useRef<string>(uid());
  const snapshot = useRef<LocalSnapshot | null>(null);
  const revision = useRef(0);
  const activeTurn = useRef<string | null>(null);
  const generation = useRef(0);
  const eventCursor = useRef(new Map<string, number>());
  const identityRef = useRef(identity);
  identityRef.current = identity;
  const mounted = useRef(true);
  const restoredRun = useRef<string | null>(null);
  const graphSnapshot = useRef(false);
  const selectionNeedsRestore = useRef(false);
  const pendingGraphStop = useRef(false);
  return {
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
  };
}

interface RecoveryOptions {
  refs: ReturnType<typeof useAgentRunRefs>;
  editor: Editor | null;
  identity: DocumentIdentity;
  title: string;
  open: boolean;
  isLoggedIn: boolean;
  busy: boolean;
  capabilities?: AgentCapabilities;
  setTurns: import('react').Dispatch<import('react').SetStateAction<Turn[]>>;
  setBusy: (busy: boolean) => void;
  setTrackedState: (edits: TrackedEdit[]) => void;
  handleAgentEvent: (
    id: string,
    token: number,
    local: LocalSnapshot,
  ) => (event: AgentEvent) => void;
}

export function useAgentRecovery({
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
}: RecoveryOptions) {
  const key = documentKey(identity);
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
  } = refs;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!open && graphSnapshot.current) {
      generation.current++;
      controller.current?.abort();
      controller.current = null;
      setBusy(false);
    }
  }, [open]);
  useEffect(() => {
    if (!editor) return;
    const unregister = registerAgentSuggestions(editor, setTrackedState);
    const transaction = ({ transaction: tr }: any) => {
      if (tr.docChanged) {
        revision.current++;
        if (snapshot.current) mapSnapshot(snapshot.current, tr);
        if (snapshot.current && restoredRun.current) {
          try {
            sessionStorage.setItem(
              `livedoc:agent:last:${snapshot.current.docKey}`,
              JSON.stringify({
                runId: restoredRun.current,
                selection: snapshot.current.selection,
                graph: graphSnapshot.current,
              }),
            );
          } catch {
            /* Recovery markers are optional when browser storage is unavailable. */
          }
        }
      }
    };
    editor.on('transaction', transaction);
    return () => {
      editor.off('transaction', transaction);
      unregister();
    };
  }, [editor]);
  useEffect(() => {
    if (!isLoggedIn) return;
    if (!open || !editor || busy || capabilities?.graph_enabled) return;
    const storageKey = `livedoc:agent:last:${key}`;
    let marker: {
      runId: string;
      graph?: boolean;
      selection: { from: number; to: number };
    };
    try {
      marker = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null');
    } catch {
      sessionStorage.removeItem(storageKey);
      return;
    }
    if (!marker?.runId || marker.graph || marker.runId === restoredRun.current)
      return;
    const token = generation.current;
    const baseline = JSON.stringify(editor.getJSON());
    let live = true;
    void restoreAgentRun(marker.runId, editor.getJSON())
      .then((run) => {
        if (
          !live ||
          token !== generation.current ||
          editor.isDestroyed ||
          documentKey(identityRef.current) !== key
        )
          return;
        if (documentKey(run.payload.identity) !== key)
          throw new Error('候选结果不属于当前文档');
        const delivery = run.payload.delivery;
        restoredRun.current = run.run_id;
        const result = delivery?.result;
        if (result?.kind === 'edits' && run.status === 'awaiting_review') {
          if (JSON.stringify(editor.getJSON()) !== baseline)
            throw new Error('正文已变化，请重新生成修改建议');
          const local = captureSnapshot(
            editor,
            identityRef.current,
            title,
            revision.current,
          );
          const edits = result.edits.filter(
            (edit) =>
              !['accepted', 'rejected'].includes(
                run.payload.feedback?.[edit.id],
              ),
          );
          restoreAgentSelection(
            editor,
            local,
            delivery.selection,
            marker.selection,
            edits,
          );
          snapshot.current = local;
          trackEdits(editor, local, edits);
        }
        conversation.current = run.conversation_id;
        activeTurn.current = run.run_id;
        setTurns([
          {
            id: run.run_id,
            runId: run.run_id,
            query: run.payload.query,
            mode: run.mode,
            target: run.payload.output_target,
            status: run.status,
            steps: {},
            preview: '',
            result,
            citations: delivery?.citations ?? [],
            readCitations: [],
            createdId:
              run.payload.feedback?.document === 'created'
                ? run.payload.document_id
                : undefined,
            documentRejected: run.payload.feedback?.document === 'discarded',
            answerFeedback:
              run.payload.feedback?.answer === 'incorrect'
                ? 'incorrect'
                : run.payload.feedback?.answer === 'helpful'
                  ? 'helpful'
                  : undefined,
            error:
              run.payload.error ??
              (!delivery ? '上次任务未交付完整结果，请重新生成' : undefined),
          },
        ]);
      })
      .catch((error) => {
        if (live && token === generation.current)
          message.warning(
            error.response?.data?.message ??
              error.message ??
              '上次结果恢复失败',
          );
      });
    return () => {
      live = false;
    };
  }, [open, isLoggedIn, key, editor, busy]);
  useEffect(() => {
    if (!open || !editor || !isLoggedIn) return;
    let live = true;
    const token = generation.current;
    const abort = new AbortController();
    void listGraphRuns(key)
      .then(async (runs) => {
        if (
          !live ||
          token !== generation.current ||
          !runs.length ||
          controller.current
        )
          return;
        let marker: any;
        try {
          marker = JSON.parse(
            sessionStorage.getItem(`livedoc:agent:last:${key}`) ?? 'null',
          );
        } catch {
          /* optional */
        }
        if (marker?.runId && !marker.graph && !capabilities?.graph_enabled)
          return;
        const run = runs[0];
        if (!run) return;
        graphSnapshot.current = true;
        selectionNeedsRestore.current = true;
        const local = captureSnapshot(
          editor,
          identityRef.current,
          title,
          revision.current,
        );
        snapshot.current = local;
        conversation.current = run.conversation_id;
        restoredRun.current = run.run_id;
        activeTurn.current = run.run_id;
        controller.current = abort;
        eventCursor.current.set(run.run_id, 0);
        setBusy(['queued', 'running'].includes(run.status));
        setTurns([
          {
            id: run.run_id,
            runId: run.run_id,
            graph: run,
            query: run.payload.query,
            mode: run.mode,
            target: run.payload.output_target,
            status: run.status,
            steps: {},
            preview: '',
            citations: [],
            readCitations: [],
          },
        ]);
        try {
          await subscribeGraphRun(
            run.run_id,
            local.wire.json,
            handleAgentEvent(run.run_id, token, local),
            abort.signal,
          );
        } catch (error: any) {
          if (live && !abort.signal.aborted)
            message.warning(error.response?.data?.message ?? error.message);
        } finally {
          if (
            live &&
            token === generation.current &&
            controller.current === abort
          ) {
            controller.current = null;
            setBusy(false);
          }
        }
      })
      .catch(() => {
        /* Legacy deployments may not expose resumable tasks. */
      });
    return () => {
      live = false;
      abort.abort();
      if (controller.current === abort) controller.current = null;
    };
  }, [open, key, editor, isLoggedIn, capabilities?.graph_enabled]);
}
