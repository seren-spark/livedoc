import { Alert, Button, Modal, Space } from 'antd';
import { isAxiosError } from 'axios';
import { useEffect, useState } from 'react';
import { getSavedReportGaps, proposeResearchRevision, type ResearchRevision, type SavedReportGaps } from '@/api/research-report-revision';

interface Props {
  docId: string;
  version: number;
  sources: Array<{ id: string; title: string }>;
  disabled: boolean;
  onAdopt: (candidate: ResearchRevision) => Promise<void>;
}

function errorMessage(error: unknown): string {
  const message = isAxiosError(error) ? error.response?.data?.message ?? error.message
    : error instanceof Error ? error.message : undefined;
  return typeof message === 'string' ? message : '报告修订暂时无法处理';
}

export default function SavedResearchRevision({ docId, version, sources, disabled, onAdopt }: Props) {
  const [report, setReport] = useState<SavedReportGaps>();
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const [candidate, setCandidate] = useState<ResearchRevision>();
  useEffect(() => {
    const controller = new AbortController();
    void getSavedReportGaps(docId, controller.signal).then(setReport).catch((error: unknown) => {
      if (!controller.signal.aborted && (!isAxiosError(error) || ![403, 404].includes(error.response?.status ?? 0)))
        setError(errorMessage(error));
    });
    return () => controller.abort();
  }, [docId, version]);

  if (!report && !error) return null;
  const generate = async (question: string) => {
    setRunning(true);
    setError('');
    try {
      setCandidate(await proposeResearchRevision(docId, question, version, sources.map(source => source.id)));
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setRunning(false);
    }
  };
  const adopt = async () => {
    if (!candidate) return;
    setRunning(true);
    setError('');
    try {
      await onAdopt(candidate);
      setCandidate(undefined);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setRunning(false);
    }
  };
  return (
    <section className="saved-research-revision" aria-label="报告缺口">
      {error && <Alert type="warning" message={error} showIcon />}
      {report && <>
        <h3>补齐已保存报告</h3>
        {report.gaps.some(gap => gap.available) && (
          <p>{sources.length ? `本次新增资料：${sources.map(source => source.title).join('、')}`
            : '通过输入框旁的「添加资料」选择知识库文档，每次最多三份。'}</p>
        )}
        {!report.gaps.length && <p>这份报告没有已记录的资料缺口。</p>}
        <ul>
          {report.gaps.map(gap => (
            <li key={gap.id}>
              <strong>{gap.question}</strong>
              <p>{gap.section} · {gap.resolved ? '已补齐' : gap.reason}</p>
              {gap.available ? (
                <Button size="small" onClick={() => void generate(gap.id)}
                  disabled={disabled || running || Boolean(candidate) || report.document_version !== version ||
                    sources.length < 1 || sources.length > 3}>
                  生成局部修订
                </Button>
              ) : !gap.resolved && <p>原缺口段落已变化或无法唯一定位。</p>}
            </li>
          ))}
        </ul>
        {running && !candidate && <p role="status">正在生成并核验修订</p>}
      </>}
      <Modal open={Boolean(candidate)} title="核对局部修订" footer={null}
        onCancel={() => { if (!running) setCandidate(undefined); }}>
        {candidate && <div className="saved-research-preview">
          {error && <Alert type="warning" message={error} showIcon />}
          <p>{candidate.section} · {candidate.question}</p>
          <h4>原段落</h4><p>{candidate.before}</p>
          <h4>修订后</h4><p>{candidate.answer}</p>
          <h4>已核验的引用</h4>
          {candidate.citations.map((citation, index) => (
            <details key={citation.id}>
              <summary>来源 {index + 1} · {citation.title} · v{citation.version}</summary>
              <blockquote>{citation.snippet}</blockquote>
              <a href={`/editor/draft?mode=knowledge&docId=${encodeURIComponent(citation.doc_id!)}`}
                target="_blank" rel="noreferrer">打开原文</a>
            </details>
          ))}
          {disabled && <Alert type="warning" message="请先处理未保存修改，再重新生成修订。" />}
          <Space>
            <Button onClick={() => setCandidate(undefined)} disabled={running}>放弃修订</Button>
            <Button type="primary" loading={running} disabled={disabled || candidate.document_version !== version}
              onClick={() => void adopt()}>采纳并保存</Button>
          </Space>
        </div>}
      </Modal>
    </section>
  );
}
