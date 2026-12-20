import { isAxiosError } from 'axios';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Drawer, Modal, Space, Tooltip, message } from 'antd';
import { X, Plus, BookOpen, Sparkles } from 'lucide-react';
import type { Editor } from '@tiptap/core';
import {
  registerSavedResearchReport,
  type ResearchRevision,
} from '@/api/research-report-revision';
import SavedResearchRevision from './SavedResearchRevision';
import AgentPreferencesDrawer from './AgentPreferencesDrawer';
import {
  getWritingSkill,
  type SkillSelection,
  type WritingSkillSummary,
} from '@/api/agent-skills';
import { useAgentPanelSize } from './useAgentPanelSize';
import {
  agentCapabilities,
  type AgentCapabilities,
} from '@/api/document-agent';
import type {
  DocumentIdentity,
  ExecutionPlan,
} from '@/api/document-agent.types';
import {
  createKnowledgeDocument,
  getKnowledgeDocument,
  type DocumentRecord,
} from '@/api/rag';
import {
  getTemplates,
  getCategoryTree,
  categoryMutation,
} from '@/api/workspace';
import {
  applySuggestions,
  currentTracked,
  documentKey,
  setTracked,
} from '@/lib/document-agent-editor';
import './DocumentAgentPanel.scss';
import './RagChatPanel.scss';
import { useAuth } from '@/contexts/authContext';
import { type Turn } from './agent-turn';
import { documentMarkdown } from './agent-document';
import { useAgentMaterials } from './useAgentMaterials';
import { useAgentCitations } from './useAgentCitations';
import { AgentReply } from './AgentReply';
import { AgentComposer } from './AgentComposer';
import { useAgentComposer } from './useAgentComposer';
import { useAgentRunRefs } from './useAgentRecovery';
import { useAgentRun } from './useAgentRun';

interface Props {
  editor: Editor | null;
  title: string;
  identity: DocumentIdentity;
  open: boolean;
  onClose: () => void;
  onRequireLogin: (callback: () => void) => void;
  canReviseSavedReport?: boolean;
  onAdoptResearchRevision?: (candidate: ResearchRevision) => Promise<void>;
}
function errorText(error: unknown, fallback = '操作失败，请稍后重试') {
  const detail = isAxiosError(error) ? error.response?.data?.message : undefined;
  if (typeof detail === 'string') return detail;
  return error instanceof Error ? error.message : fallback;
}

export default function DocumentAgentPanel({
  editor,
  title,
  identity,
  open,
  onClose,
  onRequireLogin,
  canReviseSavedReport,
  onAdoptResearchRevision,
}: Props) {
  const { isLoggedIn } = useAuth();
  const panelSize = useAgentPanelSize();
  const composer = useAgentComposer();
  const {
    setQuery,
    mode,
    setMode,
    setTemplates,
    skillSelection,
    setSkillSelection,
    setSkillPickerOpen,
    skillLoading,
    setSkillLoading,
    preferencesOpen,
    setPreferencesOpen,
    preferencesRefresh,
    setPreferencesRefresh,
    setPreferencesUpdated,
  } = composer;
  const skillLoadGeneration = useRef(0);
  const reportedConflicts = useRef(new Set<string>());
  const [capabilities, setCapabilities] = useState<AgentCapabilities>();
  const [capabilityError, setCapabilityError] = useState('');
  const [saving, setSaving] = useState<string>();
  const refs = useAgentRunRefs(identity);
  const { snapshot, revision, activeTurn, generation, identityRef, mounted } =
    refs;
  const scroll = useRef<HTMLDivElement>(null);
  const materials = useAgentMaterials({
    open,
    isLoggedIn,
    onRequireLogin,
    capabilities,
    mounted,
  });
  const { attachments, setAttachments, setDocs } = materials;
  const showCitation = useAgentCitations({
    onClose,
    editor,
    identity,
    title,
    revision,
    attachments,
  });
  const key = documentKey(identity);
  const {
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
  } = useAgentRun({
    editor,
    title,
    identity,
    open,
    isLoggedIn,
    capabilities,
    composer,
    attachments,
    refs,
  });
  const changeSkill = (selection?: SkillSelection) => {
    if (!selection) {
      skillLoadGeneration.current++;
      setSkillLoading(false);
    }
    setSkillSelection(selection);
  };
  const chooseSkill = async (summary: WritingSkillSummary) => {
    if (busy || capabilities?.skills_enabled !== true || !isLoggedIn) return;
    const requestToken = ++skillLoadGeneration.current;
    const taskToken = generation.current;
    setSkillLoading(true);
    try {
      const skill = await getWritingSkill(summary.skill_id);
      if (
        !mounted.current ||
        requestToken !== skillLoadGeneration.current ||
        taskToken !== generation.current
      )
        return;
      if (!skill.enabled) throw new Error('此写作流程已停用，请选择其他流程');
      const inputs = Object.fromEntries(
        skill.parameters.flatMap(({ name, required, options }) =>
          required && options?.length === 1 ? [[name, options[0].value]] : [],
        ),
      );
      setSkillSelection({ skill, inputs });
      setSkillPickerOpen(true);
      if (skill.revision !== summary.revision)
        message.info('已读取最新版本，请查看流程与参数');
    } catch (error) {
      if (
        mounted.current &&
        requestToken === skillLoadGeneration.current &&
        taskToken === generation.current
      )
        message.warning(errorText(error));
    } finally {
      if (requestToken === skillLoadGeneration.current) setSkillLoading(false);
    }
  };
  useEffect(() => {
    setAttachments([]);
    skillLoadGeneration.current++;
    setSkillSelection(undefined);
    setSkillPickerOpen(false);
    setSkillLoading(false);
    setPreferencesOpen(false);
  }, [key, editor]);
  useEffect(() => {
    if (!isLoggedIn) {
      skillLoadGeneration.current++;
      setSkillSelection(undefined);
      setSkillPickerOpen(false);
      setSkillLoading(false);
      setPreferencesOpen(false);
      setPreferencesUpdated(false);
      setPreferencesRefresh(0);
    }
  }, [isLoggedIn, editor]);
  useEffect(() => {
    if (!open) setPreferencesOpen(false);
  }, [open]);
  useEffect(() => {
    if (!open || !sessionStorage.getItem('token')) return;
    let live = true;
    Promise.allSettled([agentCapabilities(), getTemplates()]).then(
      (results) => {
        if (!live) return;
        if (results[0].status === 'fulfilled') {
          setCapabilities(results[0].value);
          setCapabilityError('');
        } else setCapabilityError('无法加载助手能力，请确认后端服务与登录状态');
        if (results[1].status === 'fulfilled') setTemplates(results[1].value);
      },
    );
    return () => {
      live = false;
    };
  }, [open, isLoggedIn]);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [turns]);
  const pending =
    tracked.some((t) => t.status === 'pending' || t.status === 'conflict') ||
    turns.some(
      (t) =>
        t.result?.kind === 'document' &&
        !t.createdId &&
        !t.documentRejected &&
        t.status === 'awaiting_review',
    );
  useEffect(() => {
    const turn = turns.find((t) => t.id === activeTurn.current);
    if (!turn?.runId) return;
    for (const item of tracked)
      if (item.status === 'conflict') {
        const key = `${turn.runId}:${item.edit.id}`;
        if (reportedConflicts.current.has(key)) continue;
        reportedConflicts.current.add(key);
        feedback(turn, 'conflict', item.edit.id);
      }
  }, [tracked, turns]);
  const discard = () => {
    const last = turns.find((t) => t.id === activeTurn.current);
    if (last) {
      if (last.result?.kind === 'document') {
        update(last.id, { documentRejected: true, status: 'completed' });
        feedback(last, 'discarded');
      }
      for (const item of editor ? currentTracked(editor) : [])
        if (['pending', 'conflict'].includes(item.status))
          feedback(last, 'rejected', item.edit.id);
    }
    if (editor) setTracked(editor, []);
  };
  const start = async (
    text: string,
    nextMode = mode,
    confirmedPlan?: ExecutionPlan,
  ) => {
    if (!editor || busy || !text.trim()) return;
    if (skillLoading) {
      message.warning('请等待写作流程读取完成');
      return;
    }
    if (capabilities?.skills_enabled === true && skillSelection) {
      const missing = skillSelection.skill.parameters.filter(
        (parameter) =>
          parameter.required && !skillSelection.inputs[parameter.name]?.trim(),
      );
      if (missing.length) {
        message.warning(
          `请填写流程参数${missing.map((parameter) => parameter.label).join('、')}`,
        );
        setSkillPickerOpen(true);
        return;
      }
    }
    if (!sessionStorage.getItem('token')) {
      onRequireLogin(() => void start(text, nextMode, confirmedPlan));
      return;
    }
    if (attachments.some((a) => a.status !== 'ready')) {
      message.warning('请等待资料解析完成，或移除失败附件');
      return;
    }
    if (pending) {
      Modal.confirm({
        title: '先处理当前候选',
        content: '继续会放弃当前未采纳的建议和文稿，已经采纳的正文保留。',
        okText: '放弃候选并继续',
        cancelText: '保留并先处理',
        onOk: () => {
          discard();
          void execute(text, nextMode, confirmedPlan);
        },
      });
      return;
    }
    await execute(text, nextMode, confirmedPlan);
  };
  const apply = (turn: Turn, ids: string[]) => {
    if (!editor || !snapshot.current) return;
    try {
      applySuggestions(editor, ids, identityRef.current, snapshot.current);
      ids.forEach((id) => feedback(turn, 'accepted', id));
      message.success('修改已应用，保存状态见编辑器顶部');
    } catch (error) {
      message.error(errorText(error));
    }
  };
  const reject = (turn: Turn, ids: string[]) => {
    if (!editor) return;
    setTracked(
      editor,
      currentTracked(editor).map((e) =>
        ids.includes(e.edit.id) ? { ...e, status: 'rejected' } : e,
      ),
    );
    ids.forEach((id) => feedback(turn, 'rejected', id));
  };
  const saveDocument = async (turn: Turn) => {
    if (turn.result?.kind !== 'document' || saving) return;
    setSaving(turn.id);
    const result = turn.result;
    try {
      let doc: DocumentRecord | undefined;
      try {
        doc = await getKnowledgeDocument(result.document_id);
      } catch (error) {
        if (!isAxiosError(error) || error.response?.status !== 404) throw error;
      }
      if (!doc) {
        const markdown = documentMarkdown(result, turn.citations);
        doc = await createKnowledgeDocument({
          doc_id: result.document_id,
          title: result.title,
          content: markdown,
          editor_content: editor?.schema
            .nodeFromJSON(editor.markdown.parse(markdown))
            .toJSON(),
          visibility: 'private',
          source_type: 'draft',
          index_now: false,
        });
      }
      if (turn.researchEnabled && turn.runId) {
        await registerSavedResearchReport(doc.doc_id, turn.runId).catch(() => {
          message.warning(
            '报告已保存，暂时无法关联缺口记录。重新打开报告可重试。',
          );
        });
      }
      if (result.category_id) {
        try {
          const tree = await getCategoryTree();
          await categoryMutation('/assign', {
            ids: [doc.doc_id],
            category_id: result.category_id,
            expected_tree_revision: tree.revision,
          });
        } catch {
          message.warning('文稿已保存，分类分配失败，可在知识库重新移动');
        }
      }
      setDocs((items) => [
        doc,
        ...items.filter((item) => item.doc_id !== doc.doc_id),
      ]);
      update(turn.id, { createdId: doc.doc_id, status: 'completed' });
      feedback(turn, 'created', undefined, doc.doc_id);
      message.success('已保存为私有草稿');
    } catch (error) {
      message.error(
        errorText(error, '保存失败，文稿仍保留，可重试'),
      );
    } finally {
      if (mounted.current) setSaving(undefined);
    }
  };
  const newConversation = () => {
    const reset = () => {
      discard();
      resetRun();
      setAttachments([]);
    };
    if (pending)
      Modal.confirm({
        title: '新建对话',
        content: '放弃未采纳候选，已应用正文保留。',
        onOk: reset,
      });
    else reset();
  };
  const { isNarrow } = panelSize;
  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement={isNarrow ? 'bottom' : 'right'}
      width={isNarrow ? '100%' : panelSize.width}
      height={isNarrow ? '100%' : undefined}
      mask={false}
      rootClassName={`rag-chat-drawer agent-drawer ${panelSize.resizing ? 'is-resizing' : ''}`}
      styles={{ body: { padding: 0 }, header: { display: 'none' } }}
      destroyOnHidden={false}
    >
      {!isNarrow && (
        <div className="agent-resize-handle" {...panelSize.handleProps} />
      )}
      <section className="document-agent" aria-label="文档助手">
        <header>
          <div className="agent-brand">
            <span>
              <Sparkles size={18} />
            </span>
            <div>
              <strong>文档助手</strong>
              <small>理解资料 · 规划 · 编写</small>
            </div>
          </div>
          <Space>
            <Tooltip title="新对话">
              <Button
                type="text"
                aria-label="新对话"
                icon={<Plus size={17} />}
                onClick={newConversation}
              />
            </Tooltip>
            <Button
              type="text"
              aria-label="关闭"
              icon={<X size={17} />}
              onClick={onClose}
            />
          </Space>
        </header>
        <div className="agent-conversation" ref={scroll}>
          {capabilities?.preview && (
            <Alert
              type="warning"
              showIcon
              message="界面测试预览"
              description="此服务使用固定示例响应，不会按你的问题调用真实模型。请勿将测试结果作为正式文稿保存。"
            />
          )}
          {capabilityError && (
            <Alert type="warning" message={capabilityError} />
          )}
          {open &&
            isLoggedIn &&
            capabilities?.graph_enabled &&
            identity.kind === 'knowledge' &&
            onAdoptResearchRevision && (
              <SavedResearchRevision
                key={identity.doc_id}
                docId={identity.doc_id}
                version={identity.persisted_version}
                sources={attachments.flatMap(({ reference, status }) =>
                  status === 'ready' &&
                  reference.kind === 'document' &&
                  reference.doc_id &&
                  reference.doc_id !== identity.doc_id
                    ? [{ id: reference.doc_id, title: reference.title }]
                    : [],
                )}
                disabled={!canReviseSavedReport || busy || pending}
                onAdopt={onAdoptResearchRevision}
              />
            )}
          {!turns.length && (
            <div className="agent-empty">
              <BookOpen size={32} />
              <h3>从一个想法，写成一份文档</h3>
              <p>
                描述需求，添加资料，或选中正文。
                <br />
                每项修改由你决定是否采纳。
              </p>
              {[
                '为当前文档制定修改计划',
                '根据资料编写一篇结构完整的文稿',
                '检查当前文档并提出改进建议',
              ].map((q) => (
                <button
                  key={q}
                  onClick={() => {
                    setQuery(q);
                    if (q.includes('计划')) setMode('plan');
                  }}
                >
                  {q}
                  <span>↗</span>
                </button>
              ))}
            </div>
          )}
          {turns.map((turn) => (
            <AgentReply
              key={turn.id}
              turn={turn}
              tracked={turn.id === activeTurn.current ? tracked : undefined}
              editor={editor}
              capabilities={capabilities}
              busy={busy}
              isLoggedIn={isLoggedIn}
              skillLoading={skillLoading}
              saving={saving}
              actions={{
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
              }}
            />
          ))}
        </div>
        <AgentComposer
          composer={composer}
          materials={materials}
          capabilities={capabilities}
          busy={busy}
          isLoggedIn={isLoggedIn}
          start={start}
          changeSkill={changeSkill}
          chooseSkill={chooseSkill}
          onStop={onStop}
        />
      </section>
      {capabilities?.preferences_enabled === true && isLoggedIn && (
        <AgentPreferencesDrawer
          open={open && preferencesOpen}
          onClose={() => setPreferencesOpen(false)}
          refreshKey={preferencesRefresh}
        />
      )}
    </Drawer>
  );
}
