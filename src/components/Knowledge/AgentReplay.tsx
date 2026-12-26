import { useEffect, useState } from 'react';
import { projectFrames, type Frame } from './agent-replay';
import './agent-replay.css';

const states: Record<string, string> = {
  running: '执行中', failed: '失败', waiting: '待澄清', done: '已完成', reused: '已复用',
};
const label = (node: Frame) => node.role + (node.id === 'primary' ? '' : ' ' + node.id.slice(node.id.indexOf(':') + 1));

export default function AgentReplay({ history, status }: { history: Frame[]; status: string }) {
  const [cursor, seek] = useState<number | null>(null);
  const [playing, play] = useState(false);
  const [selected, select] = useState('');
  const count = Math.min(cursor ?? history.length, history.length);
  const current = history[count - 1];
  const { nodes, widths, edges } = projectFrames(history, count);
  const active = nodes.get(selected) ?? nodes.get(current.id)!;
  const width = Math.max(...widths) * 138;
  const x = (node: typeof active) => (width - widths[node.level] * 138) / 2 + node.column * 138 + 69;
  const y = (node: typeof active) => node.level * 80;
  const finished = cursor === null && ['failed', 'stopped', 'completed', 'awaiting_review'].includes(status);
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      if (count >= history.length) play(false);
      else seek(count + 1);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [playing, count, history.length]);
  return <section className="agent-replay" aria-label="执行依赖图">
    <header><strong>执行依赖图</strong><small>{cursor === null ? '最新' : '回放'} · {count} / {history.length}</small></header>
    <div className="replay-controls">
      <button type="button" onClick={() => {
        if (!playing) { select(''); if (count === history.length) seek(1); }
        play(!playing);
      }}>{playing ? '暂停' : '播放'}</button>
      <input type="range" aria-label="执行事件" min={1} max={history.length} value={count}
        onChange={e => { play(false); select(''); seek(Number(e.target.value)); }} />
      <button type="button" disabled={cursor === null} onClick={() => { play(false); seek(null); select(''); }}>最新</button>
    </div>
    <div className="replay-scroll">
      <div style={{ width, height: widths.length * 80 - 22, position: 'relative', margin: 'auto' }}>
        <svg width={width} height="100%" aria-hidden="true">
          {edges.map(({ from, to }) => {
            const a = nodes.get(from)!, b = nodes.get(to)!;
            return <path key={JSON.stringify([from, to])} fill="none" stroke="currentColor"
              opacity={to === active.id || from === active.id ? 0.85 : 0.28}
              d={`M${x(a)} ${y(a)+54} C${x(a)} ${y(a)+72},${x(b)} ${y(b)-16},${x(b)} ${y(b)} m-4 -5 l4 5 4 -5`} />;
          })}
        </svg>
        {[...nodes.values()].map(node => <button key={node.id} type="button" className="replay-node"
          style={{ left: x(node) - 63, top: y(node) }} aria-pressed={node.id === active.id}
          title={label(node)} onClick={() => { play(false); select(node.id); }}>
          <span>{label(node)}</span>
          <small data-state={node.status}>{finished && node.status === 'running' ? '无结束记录' : states[node.status] ?? node.status}</small>
        </button>)}
      </div>
    </div>
    <div className="replay-detail">
      <strong>{label(active)} · 第 {active.attempt} 次</strong>
      {active.parents.length > 0 && <div>依赖 {active.parents.map(id => id === 'primary' ? '主任务' : id.split(':').slice(1).join(':')).join('、')}</div>}
      {active.metrics.length > 0 && <div>{active.metrics.join(' · ')}</div>}
      {active.tools.length > 0 && <div>工具 {active.tools.join('、')}</div>}
      {active.code && <div>错误码 {active.code}</div>}
    </div>
  </section>;
}
