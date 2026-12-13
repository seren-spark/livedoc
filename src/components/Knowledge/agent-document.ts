import type { AgentCitation, AgentResult } from '@/api/document-agent.types';

export function downloadMarkdown(title: string, markdown: string) {
  const url = URL.createObjectURL(
    new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.replace(/[<>:"/\\|?*]/g, '_') || '文稿'}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function documentMarkdown(
  result: Extract<AgentResult, { kind: 'document' }>,
  citations: AgentCitation[],
) {
  const sources = citations.filter((c) => result.citation_ids.includes(c.id));
  if (!sources.length) return result.markdown;
  let content = result.markdown;
  const lines = sources.map((c, i) => {
    content = content.replaceAll(`[${c.id}]`, `[${i + 1}]`);
    const url =
      c.url && /^https?:\/\//i.test(c.url)
        ? c.url
        : c.doc_id
          ? `${window.location.origin}/editor/draft?mode=knowledge&docId=${encodeURIComponent(c.doc_id)}`
          : c.import_id
            ? `${window.location.origin}/editor/draft?mode=knowledge&importId=${encodeURIComponent(c.import_id)}`
            : undefined;
    const title = c.title.replaceAll('[', '').replaceAll(']', '');
    return `${i + 1}. ${url ? `[${title}](${url.replace(/[()]/g, (c) => encodeURIComponent(c))})` : title}`;
  });
  return `${content}\n\n## 参考资料\n\n${lines.join('\n')}`;
}
