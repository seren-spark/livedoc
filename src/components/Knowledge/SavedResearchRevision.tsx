import { Alert, Button, Modal, Space, Switch } from 'antd';
import { ignoreReportException, setReportDiscovery } from '@/api/research-report-revision';
import { isAxiosError } from 'axios';
import { useEffect, useState } from 'react';
import { dismissReportUpdate, retryReportCheck, getSavedReportGaps, proposeResearchRevision, type ResearchRevision, type SavedReportGaps } from '@/api/research-report-revision';

const updateLabels = {
  checking: '资料有变化，正在检查结论和引用',
  ready: '新段落已通过引用核验，等待你确认',
  review: '原段落已变化或证据不足，请人工复核',
  unavailable: '来源已删除或无法访问，请人工复核',
  expired: '预览已过期，请重新核验',
  failed: '本次核验未完成，原文已保留',
  paused: '后台检查已关闭，原文已保留',
};

interface Props {
  docId: string;
  version: number;
  sources: { id: string; title: string }[];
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
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const data = await getSavedReportGaps(docId, controller.signal);
        if (controller.signal.aborted) return;
        setReport(data);
        setCandidate(previous => previous?.changes
          ? data.updates?.find(item => item.candidate?.revision_id === previous.revision_id)?.candidate
          : previous);
        if (!data.tracked) return;
        timer = setTimeout(refresh, data.updates?.some(item => item.state === 'checking') ? 3000 : 15000);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (isAxiosError(error) && [403, 404].includes(error.response?.status ?? 0)) {
          setReport(undefined);
          setCandidate(undefined);
          return;
        }
        setError(errorMessage(error));
        timer = setTimeout(refresh, 30000);
      }
    };
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [docId, version, reload]);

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
  const update = async (action: () => Promise<void>) => {
    setRunning(true);
    setError('');
    try {
      await action();
      setCandidate(undefined);
      setReload(n => n + 1);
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
        {!!report.tracked && <>
          <h3>资料变更</h3>
          <p>已关联 {report.tracked} 个段落。仅在你采纳后修改正文。</p>
          {(report.watch_enabled || report.discovery_enabled) && <>
            <label>发现新增反例 <Switch size="small" aria-label="发现新增反例"
              checked={!!report.discovery_enabled} disabled={disabled || running || !!candidate}
              onChange={enabled => void update(() => setReportDiscovery(docId, enabled))} /></label>
            <p>开启后，后台会检查你在同一空间新增或更新的私有知识文档。相关摘录会交给模型核验，可能产生调用费用。关闭会撤销尚未采纳的跨文档反例候选。</p>
          </>}
          {report.document_version !== version && <Alert type="warning" message="报告版本已变化，请刷新后再核对。" />}
          <ul>
            {report.updates?.map(item => (
              <li key={item.target_id}>
                <strong>{item.section} · {item.question}</strong>
                {item.possible_exception && <p>新增资料可能改变这条结论的适用条件。</p>}
                {item.exception_quote && <details>
                  <summary>查看疑似反例 · {item.exception_title}</summary>
                  <blockquote>{item.exception_quote}</blockquote>
                </details>}
                {item.ignore_token && ['review', 'failed', 'unavailable'].includes(item.state) &&
                  <Button size="small" disabled={running || disabled || Boolean(candidate)}
                    onClick={() => void update(() => ignoreReportException(docId, item.target_id, item.ignore_token!))}>
                    忽略本次反例
                  </Button>}
                <p role="status">{item.state === 'checking' && item.retry_attempt
                  ? `核验暂未完成，等待第 ${item.retry_attempt} 次自动重试` : updateLabels[item.state]}</p>
                {item.claim_count !== undefined && <p>资料版本变化涉及 {item.affected_count} / {item.claim_count} 条已关联结论。</p>}
                {item.candidate && <Button size="small" disabled={running || Boolean(candidate) || report.document_version !== version}
                  onClick={() => { setError(''); setCandidate(item.candidate); }}>查看修订</Button>}
                {['failed', 'review', 'expired'].includes(item.state) && <Button size="small"
                  disabled={running || disabled || Boolean(candidate)}
                  onClick={() => void update(() => retryReportCheck(docId, item.target_id))}>重新核验</Button>}
              </li>
            ))}
          </ul>
        </>}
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
          {candidate.changes?.map((change, i) => (
            <p key={i}>{change.title} · {change.from ? `v${change.from} → ` : '新增资料 '}v{change.to}</p>
          ))}
          <h4>原段落</h4><p>{candidate.before}</p>
          <h4>修订后</h4><p>{candidate.answer}</p>
          <h4>已核验的引用</h4>
          {candidate.citations.map((citation, index) => (
            <details key={citation.id}>
              <summary>来源 {index + 1} · {citation.title} · v{citation.version}</summary>
              <blockquote>{citation.snippet}</blockquote>
              {citation.doc_id && <a href={`/editor/draft?mode=knowledge&docId=${encodeURIComponent(citation.doc_id)}`}
                target="_blank" rel="noreferrer">打开原文</a>}
            </details>
          ))}
          {disabled && <Alert type="warning" message="请先处理未保存修改，再重新生成修订。" />}
          <Space>
            <Button onClick={() => candidate.changes
              ? void update(() => dismissReportUpdate(docId, candidate.revision_id))
              : setCandidate(undefined)} disabled={running}>放弃修订</Button>
            <Button type="primary" loading={running} disabled={disabled || candidate.document_version !== version}
              onClick={() => void adopt()}>采纳并保存</Button>
          </Space>
        </div>}
      </Modal>
    </section>
  );
}
