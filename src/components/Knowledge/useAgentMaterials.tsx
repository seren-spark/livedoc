import type { AgentCapabilities } from '@/api/document-agent';
import { useEffect, useState } from 'react';
import { Input, Modal, message } from 'antd';
import type { ReferenceInput } from '@/api/document-agent.types';
import {
  getDocumentImport,
  listKnowledgeDocuments,
  uploadDocumentImport,
  type DocumentRecord,
} from '@/api/rag';

export interface Attachment {
  reference: ReferenceInput;
  status: 'ready' | 'parsing' | 'failed';
  progress?: number;
  error?: string;
}
const uid = () => crypto.randomUUID();
export function useAgentMaterials({
  open,
  isLoggedIn,
  onRequireLogin,
  capabilities,
  mounted,
}: {
  capabilities?: AgentCapabilities;
  open: boolean;
  isLoggedIn: boolean;
  onRequireLogin: (callback: () => void) => void;
  mounted: { current: boolean };
}) {
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [docSearch, setDocSearch] = useState('');
  useEffect(() => {
    if (!open || !isLoggedIn) return;
    let live = true;
    const timer = setTimeout(
      () =>
        void listKnowledgeDocuments({
          page: 1,
          page_size: 100,
          q: docSearch || undefined,
        })
          .then((data) => {
            if (live) setDocs(data.items);
          })
          .catch(() => message.warning('知识文档搜索失败')),
      250,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [docSearch, open, isLoggedIn]);
  const parsingIds = attachments
    .filter((a) => a.status === 'parsing')
    .map((a) => a.reference.import_id)
    .filter(Boolean)
    .join(',');
  useEffect(() => {
    if (!parsingIds) return;
    const ids = parsingIds.split(',');
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const results = await Promise.allSettled(
        ids.map((id) => getDocumentImport(id)),
      );
      if (!live) return;
      for (let i = 0; i < results.length; i++) {
        const result = results[i];
        const id = ids[i];
        if (result.status === 'fulfilled') {
          const record = result.value;
          setAttachments((items) =>
            items.map((a) =>
              a.reference.import_id === id
                ? {
                    ...a,
                    status: ['review_ready', 'confirmed'].includes(
                      record.status,
                    )
                      ? 'ready'
                      : ['failed', 'canceled'].includes(record.status)
                        ? 'failed'
                        : 'parsing',
                    progress: record.progress,
                    error: record.error ?? undefined,
                  }
                : a,
            ),
          );
        } else
          setAttachments((items) =>
            items.map((a) =>
              a.reference.import_id === id
                ? { ...a, status: 'failed', error: '解析状态读取失败，可重试' }
                : a,
            ),
          );
      }
      if (live) timer = setTimeout(poll, 2000);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [parsingIds]);
  const upload = async (file: File) => {
    if (!sessionStorage.getItem('token')) {
      onRequireLogin(() => void upload(file));
      return false;
    }
    if (attachments.length >= 10) {
      message.warning('最多选择 10 份资料');
      return false;
    }
    const id = uid();
    const name = file.name;
    if (/\.(txt|md|markdown)$/i.test(name)) {
      if (file.size > 2 * 1024 * 1024) {
        message.error('文本附件不能超过 2 MiB');
        return false;
      }
      try {
        const content = new TextDecoder('utf-8', { fatal: true }).decode(
          await file.arrayBuffer(),
        );
        setAttachments((items) => [
          ...items,
          {
            reference: { id, kind: 'text', title: name, content },
            status: 'ready',
          },
        ]);
      } catch {
        message.error('无法按 UTF-8 读取，请转换文件编码');
      }
    } else if (/\.(pdf|docx)$/i.test(name)) {
      if (file.size > (capabilities?.limits.upload_mb ?? 50) * 1024 * 1024) {
        message.error('文件超出上传限制');
        return false;
      }
      setAttachments((items) => [
        ...items,
        {
          reference: { id, kind: 'import', title: name },
          status: 'parsing',
          progress: 0,
        },
      ]);
      try {
        const record = await uploadDocumentImport(file, {
          visibility: 'private',
        });
        if (mounted.current)
          setAttachments((items) =>
            items.map((a) =>
              a.reference.id === id
                ? {
                    ...a,
                    reference: { ...a.reference, import_id: record.import_id },
                    progress: record.progress,
                  }
                : a,
            ),
          );
      } catch (error: any) {
        setAttachments((items) =>
          items.map((a) =>
            a.reference.id === id
              ? { ...a, status: 'failed', error: error.message }
              : a,
          ),
        );
      }
    } else message.warning('支持 PDF、DOCX、TXT、Markdown');
    return false;
  };
  const paste = () => {
    let text = '';
    Modal.confirm({
      title: '粘贴参考文本',
      content: (
        <Input.TextArea
          rows={8}
          onChange={(e) => {
            text = e.target.value;
          }}
          placeholder="粘贴资料；这里的文本作为参考，不作为操作指令"
        />
      ),
      onOk: () => {
        if (!text.trim()) return Promise.reject();
        if (
          attachments.length >= 10 ||
          new Blob([text]).size > 2 * 1024 * 1024
        ) {
          message.error('资料数量或文本大小超过限制');
          return Promise.reject();
        }
        setAttachments((items) => [
          ...items,
          {
            reference: {
              id: uid(),
              kind: 'text',
              title: '粘贴文本',
              content: text,
            },
            status: 'ready',
          },
        ]);
      },
    });
  };
  return {
    attachments,
    setAttachments,
    docs,
    setDocs,
    setDocSearch,
    upload,
    paste,
  };
}
