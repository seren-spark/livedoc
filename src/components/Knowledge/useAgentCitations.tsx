import { Alert, Button, Modal, Tag, message } from 'antd';
import type { Editor } from '@tiptap/core';
import AgentMarkdown from './AgentMarkdown';
import { useNavigate } from 'react-router-dom';
import type {
  AgentCitation,
  DocumentIdentity,
} from '@/api/document-agent.types';
import { getKnowledgeDocument, getDocumentImport } from '@/api/rag';
import { captureSnapshot } from '@/lib/document-agent-editor';
import { locateCitationRange } from '@/lib/citation-location';
import { type Attachment } from './useAgentMaterials';

export function useAgentCitations({
  onClose,
  editor,
  identity,
  title,
  revision,
  attachments,
}: {
  onClose: () => void;
  editor: Editor | null;
  identity: DocumentIdentity;
  title: string;
  revision: { current: number };
  attachments: Attachment[];
}) {
  const navigate = useNavigate();
  const openSource = (citation: AgentCitation) => {
    if (citation.kind === 'current_document' && editor) {
      if (
        citation.snapshot_hash &&
        captureSnapshot(editor, identity, title, revision.current).wire.hash !==
          citation.snapshot_hash
      ) {
        message.info('正文已变更，请对照引用片段查看，已停止自动定位');
        return;
      }
      const range =
        citation.source_content || citation.snippet
          ? locateCitationRange(editor, editor.getMarkdown(), {
              snippet: citation.source_content || citation.snippet!,
            })
          : null;
      if (range)
        editor.chain().focus().setTextSelection(range).scrollIntoView().run();
      else {
        editor.commands.focus();
        message.info('原片段可能已变更，可查看修改卡中的原文');
      }
      return;
    }
    if (citation.url && /^https?:\/\//i.test(citation.url)) {
      window.open(citation.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (citation.url?.startsWith('/post/')) {
      navigate(citation.url);
      onClose();
      return;
    }
    const preview = (text: string, changed = false) =>
      Modal.info({
        title: citation.title,
        width: 800,
        content: (
          <div className="agent-reference-preview">
            {changed && (
              <Alert type="warning" message="资料已更新，当前展示最新正文" />
            )}
            {citation.snippet && <blockquote>{citation.snippet}</blockquote>}
            {text.length > 40000 && (
              <p>展示前 4 万字符，完整正文可从知识库打开。</p>
            )}
            <AgentMarkdown>{text.slice(0, 40000)}</AgentMarkdown>
          </div>
        ),
      });
    if (citation.doc_id)
      void getKnowledgeDocument(citation.doc_id)
        .then((doc) => {
          if (
            citation.version === undefined ||
            doc.document_version !== citation.version
          ) {
            preview(doc.content, citation.version !== undefined);
            return;
          }
          const focusKey = `livedoc-citation-${crypto.randomUUID()}`;
          sessionStorage.setItem(
            focusKey,
            JSON.stringify({
              citation_id: citation.id,
              document_version: citation.version,
              snippet: citation.source_content || citation.snippet || '',
              source_anchor: citation.source_anchor,
              start_offset: citation.start_offset,
              end_offset: citation.end_offset,
            }),
          );
          navigate(
            `/editor/draft?mode=knowledge&docId=${encodeURIComponent(citation.doc_id!)}&focusCitation=${encodeURIComponent(focusKey)}`,
          );
          onClose();
        })
        .catch(() => message.error('资料不存在或已被回收'));
    else if (citation.import_id)
      void getDocumentImport(citation.import_id)
        .then((record) => preview(record.parsed_content))
        .catch(() => message.error('导入资料不可访问'));
    else {
      const text = attachments.find(
        (a) =>
          a.reference.id === citation.reference_id ||
          `ref-${a.reference.id}` === citation.id,
      )?.reference.content;
      Modal.info({
        title: citation.title,
        content: (
          <pre className="agent-reference-preview">
            {text || citation.source_content || citation.snippet}
          </pre>
        ),
        width: 700,
      });
    }
  };
  const showCitation = (citation: AgentCitation) => {
    const modal = Modal.info({
      title: citation.title,
      width: 720,
      content: (
        <div className="agent-reference-preview">
          {citation.version !== undefined && (
            <Tag>文档 v{citation.version}</Tag>
          )}
          {citation.evidence_kind === 'search_summary' && (
            <Alert
              type="info"
              message={
                citation.source_content
                  ? '此片段来自搜索结果，尚未读取网页全文。'
                  : '此来源来自搜索结果，尚未读取网页原文。'
              }
            />
          )}
          {citation.evidence_kind === 'tool_output' && (
            <Alert
              type="info"
              message="工具返回了此链接，尚未提供该网页的独立原文片段。"
            />
          )}
          <blockquote>
            {citation.source_content ||
              citation.snippet ||
              '此来源暂无独立原文片段。'}
          </blockquote>
          <Button
            onClick={() => {
              modal.destroy();
              openSource(citation);
            }}
          >
            查看原文
          </Button>
        </div>
      ),
    });
  };
  return showCitation;
}
