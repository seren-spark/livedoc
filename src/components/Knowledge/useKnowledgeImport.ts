import { useEffect, useRef, useState } from 'react';
import { message } from 'antd';
import {
  getDocumentImport,
  uploadDocumentImport,
  retryDocumentImport,
  type DocumentImportRecord,
} from '@/api/rag';

const importStorageKey = 'livedoc:lastDocumentImportId';

export function useKnowledgeImport(isLoggedIn: boolean) {
  const generation = useRef(0);
  const [activeImport, setActiveImport] = useState<DocumentImportRecord | null>(
    null,
  );
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    if (!isLoggedIn) {
      setImporting(false);
      setActiveImport(null);
      return;
    }
    const request = ++generation.current;
    const importId = sessionStorage.getItem(importStorageKey);
    if (!importId)
      return () => {
        generation.current++;
      };
    void getDocumentImport(importId)
      .then((record) => {
        if (generation.current === request) setActiveImport(record);
      })
      .catch(() => {
        if (generation.current === request)
          sessionStorage.removeItem(importStorageKey);
      });
    return () => {
      generation.current++;
    };
  }, [isLoggedIn]);

  useEffect(() => {
    if (
      !activeImport ||
      !['uploaded', 'queued', 'parsing', 'retry_wait'].includes(
        activeImport.status,
      )
    ) {
      return;
    }
    let cancelled = false;
    let timer = 0;
    let attempt = 0;
    const poll = async () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') {
        timer = window.setTimeout(poll, 5000);
        return;
      }
      try {
        const next = await getDocumentImport(activeImport.import_id);
        if (cancelled) return;
        setActiveImport(next);
        attempt += 1;
        if (next.status === 'review_ready') {
          message.success('文档解析完成，可以进入原编辑器预览和修改');
          return;
        }
      } catch (error) {
        if (cancelled) return;
        console.error(error);
        attempt += 1;
      }
      timer = window.setTimeout(poll, Math.min(8000, 1500 * 1.5 ** attempt));
    };
    timer = window.setTimeout(poll, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeImport?.import_id, activeImport?.status]);
  const importFile = async (
    file: File,
    target: Parameters<typeof uploadDocumentImport>[1],
  ) => {
    const request = ++generation.current;
    setImporting(true);
    try {
      const record = await uploadDocumentImport(file, target);
      if (generation.current !== request) return;
      sessionStorage.setItem(importStorageKey, record.import_id);
      setActiveImport(record);
      message.success('上传成功，正在后台解析');
    } catch (error) {
      if (generation.current !== request) return;
      console.error(error);
      message.error('导入失败，请确认文件为 50MB 内的 PDF 或 DOCX');
    } finally {
      if (generation.current === request) setImporting(false);
    }
  };

  const retryImport = async () => {
    if (!activeImport) return;
    const request = ++generation.current;
    setImporting(true);
    try {
      const next = await retryDocumentImport(activeImport.import_id);
      if (generation.current !== request) return;
      setActiveImport(next);
      message.success('已重新加入解析队列');
    } catch (error) {
      if (generation.current !== request) return;
      console.error(error);
      message.error('重试失败');
    } finally {
      if (generation.current === request) setImporting(false);
    }
  };

  return { activeImport, importing, importFile, retryImport };
}
