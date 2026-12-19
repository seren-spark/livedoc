import { useEffect, useRef, useState } from 'react';
import { Button, Space, Tag, Typography, message } from 'antd';
import { listGithubSources, syncGithubSource, type GithubMarkdownSource } from '@/api/github-sources';

const labels: Record<GithubMarkdownSource['state'], string> = {
  pending: '等待同步',
  syncing: '正在同步',
  ready: '已同步',
  suspended: '已暂停访问',
  revoked: '来源已撤权或不可访问',
  error: '同步失败',
};

export default function GithubSourceStatus({ onSync }: { onSync: () => void }) {
  const [sources, setSources] = useState<GithubMarkdownSource[]>([]);
  const [busy, setBusy] = useState<string>();

  const generation = useRef(0);
  const syncing = useRef(false);
  const previous = useRef<GithubMarkdownSource[] | null>(null);
  const refresh = useRef(onSync);
  useEffect(() => { refresh.current = onSync; }, [onSync]);

  useEffect(() => {
    const load = async () => {
      if (syncing.current) return;
      const request = ++generation.current;
      const result = await listGithubSources().catch(() => null);
      if (request !== generation.current) return;
      // Exclude polling timestamps and transient sync states from list invalidation.
      const fingerprint = (items: GithubMarkdownSource[]) =>
        JSON.stringify(items.map(({ id, revision, files }) => [id, revision, files]));
      const changed = previous.current && fingerprint(previous.current) !== fingerprint(result ?? []);
      previous.current = result ?? [];
      setSources(previous.current);
      if (changed) refresh.current();
    };
    void load();
    const timer = window.setInterval(() => void load(), 15_000);
    return () => { generation.current++; window.clearInterval(timer); };
  }, []);

  if (!sources.length) return null;
  const sync = async (id: string) => {
    if (syncing.current) return;
    syncing.current = true;
    const request = ++generation.current;
    setBusy(id);
    try {
      const source = await syncGithubSource(id);
      if (request !== generation.current) return;
      previous.current = sources.map(item => item.id === id ? source : item);
      setSources(previous.current);
      refresh.current();
    } catch {
      if (request === generation.current) message.error('无法同步 GitHub 资料');
    } finally {
      syncing.current = false;
      if (request === generation.current) setBusy(undefined);
    }
  };

  return (
    <section className="knowledge-import-status" aria-label="GitHub 资料同步">
      {sources.map(source => (
        <div className="knowledge-import-status__heading" key={source.id}>
          <Space wrap>
            <Typography.Text strong>{source.repository}</Typography.Text>
            <Tag>{source.ref}</Tag>
            <Tag>{labels[source.state]}</Tag>
            {source.error && <Typography.Text type="warning">{source.error}</Typography.Text>}
            {source.files.length > 0 && <Typography.Text type="secondary">
              {source.files.filter(file => file.index_status === 'ready').length}/{source.files.length} 篇已索引
            </Typography.Text>}
            {source.checked_at && <Typography.Text type="secondary">{new Date(source.checked_at).toLocaleString()}</Typography.Text>}
          </Space>
          <Button size="small" loading={busy === source.id} disabled={Boolean(busy) || source.state === 'syncing'}
            onClick={() => void sync(source.id)}>立即同步</Button>
        </div>
      ))}
    </section>
  );
}
