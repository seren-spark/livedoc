import { expect, test, type Page, type Route } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Editor } from '@tiptap/core';
import type { AgentRequest } from '../src/api/document-agent';
import type { AgentResult } from '../src/api/document-agent.types';

const id = 'portfolio-run';
const excerpt = 'Beacon 主实例保留回档点 72 小时。';
const source = '发布记录正文。' + excerpt;
const resultText = '已从后台恢复报告。';
const frame = (event: string, seq: number, data = {}) =>
  `event: ${event}\ndata: ${JSON.stringify({ ...data, seq, run_id: id })}\n\n`;
const json = (route: Route, data: unknown) => route.fulfill({ json: data });
const events = (route: Route, ...frames: string[]) =>
  route.fulfill({ contentType: 'text/event-stream', body: frames.join('') });
const editorJson = (page: Page) => page.evaluate(() =>
  (window as unknown as { portfolioEditor: Editor }).portfolioEditor.getJSON());
const ask = async (page: Page, query: string) => {
  await page.locator('.agent-composer textarea').fill(query);
  await page.getByRole('button', { name: '发送', exact: true }).click();
};
const answer = (text: string, citation_ids: string[] = []): AgentResult => ({ kind: 'answer', answer: text, citation_ids });

async function setup(
  page: Page,
  agentRoute: (route: Route, path: string) => Promise<unknown>,
  graph = false,
  skills = false,
) {
  await page.route('**/e2e-api/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/e2e-api'.length);
    if (path === '/ai/agent/capabilities') return json(route, {
      enabled: true, graph_enabled: graph, workspace_enabled: false, skills_enabled: skills,
      limits: { upload_mb: 50, references: 10, max_tool_calls: 24, total_seconds: 60 },
    });
    if (path === '/documents' && route.request().method() === 'GET') return json(route, { items: [] });
    if (path.endsWith('/feedback')) return json(route, { ok: true });
    return agentRoute(route, path);
  });
  await page.goto('/e2e/editor.html');
  await expect(page.locator('.tiptap p').first()).toHaveText('原始说明。');
  await expect(page.getByRole('button', { name: '发送', exact: true })).toBeVisible();
}

test('导入附件后可从回答引用打开原文', async ({ page }) => {
  await setup(page, async (route, path) => {
    if (path === '/document-imports') {
      expect(route.request().postData()).toContain('beacon.docx');
      return json(route, { import_id: 'beacon-import', progress: 0 });
    }
    if (path === '/document-imports/beacon-import') {
      return json(route, { import_id: 'beacon-import', status: 'review_ready', progress: 100, parsed_content: source });
    }
    if (path === '/ai/agent') {
      const request = route.request().postDataJSON() as AgentRequest;
      expect(request.references).toEqual([expect.objectContaining({ kind: 'import', import_id: 'beacon-import' })]);
      return events(route, frame('run_started', 1), frame('result', 2, {
        result: answer('回档窗口为 72 小时。[beacon-proof]', ['beacon-proof']),
        citations: [{ id: 'beacon-proof', kind: 'import', import_id: 'beacon-import', title: 'Beacon 发布记录', snippet: excerpt }],
      }), frame('done', 3, { status: 'completed' }));
    }
    if (path === '/ai/agent/runs') return json(route, []);
    return route.fulfill({ status: 404 });
  });
  await page.getByRole('button', { name: '添加资料', exact: true }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'beacon.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from('Controlled document import fixture'),
  });
  await expect(page.getByText('已就绪', { exact: true })).toBeVisible();
  await ask(page, '说明回档窗口并引用原文。');
  await page.getByRole('button', { name: '查看来源：Beacon 发布记录', exact: true }).click();
  await page.getByRole('button', { name: '查看原文', exact: true }).click();
  await expect(page.getByText(source, { exact: true })).toBeVisible();
});

test('GitHub 引用能定位到长文后半段的重复片段', async ({ page }) => {
  const docId = 'ghsrc_long';
  const prefix = excerpt + '前文'.repeat(25000) + '定位上下文';
  await setup(page, async (route, path) => {
    if (path === '/ai/agent/runs') return json(route, []);
    if (path === `/documents/${docId}`) return json(route, {
      doc_id: docId, document_version: 3, content: prefix + excerpt + '后续说明',
    });
    if (path !== '/ai/agent') return route.fulfill({ status: 404 });
    return events(route, frame('run_started', 1), frame('result', 2, {
      result: answer('核对后半段。[long]', ['long']),
      citations: [{ id: 'long', kind: 'document', doc_id: docId, version: 3, title: '长篇记录',
        start_offset: prefix.length, end_offset: prefix.length + excerpt.length, snippet: excerpt }],
    }), frame('done', 3, { status: 'completed' }));
  });
  await ask(page, '查看回档记录。');
  await page.getByRole('button', { name: '查看来源：长篇记录' }).click();
  await page.getByRole('button', { name: '查看原文', exact: true }).click();
  const mark = page.locator('.agent-reference-preview mark');
  await expect(mark).toHaveText(excerpt);
  await expect(mark).toBeInViewport();
  await expect(mark.locator('..')).toContainText('定位上下文' + excerpt + '后续说明');
});

test('暂停的研究任务可在原任务中停止新增检索', async ({ page }) => {
  let submitted: unknown;
  const run = () => ({
    run_id: id, conversation_id: 'portfolio-conversation', mode: 'agent', status: submitted ? 'completed' : 'paused',
    stage: 'execute_step', revision: 5, last_seq: submitted ? 2 : 1, pause_requested: false, can_resume: !submitted,
    payload: { identity: { kind: 'unsaved', local_id: 'portfolio' }, query: '研究回档规则', output_target: 'current_document', research_workflow: true },
  });
  await setup(page, async (route, path) => {
    if (path === '/ai/agent/runs') return json(route, [run()]);
    if (path === `/ai/agent/runs/${id}`) return json(route, run());
    if (path === `/ai/agent/runs/${id}/resume`) {
      submitted = route.request().postDataJSON();
      return json(route, run());
    }
    if (path === `/ai/agent/runs/${id}/events`) return events(route, frame('done', submitted ? 2 : 1, { status: run().status }));
    if (path === `/ai/agent/${id}/restore`) return json(route, {
      ...run(), payload: { ...run().payload, delivery: { result: answer(resultText), citations: [], candidate_version: 0 } },
    });
    return route.fulfill({ status: 404 });
  }, true);
  await page.getByRole('button', { name: '停止新增检索，继续写作与核验' }).click({ timeout: 8000 });
  await expect.poll(() => submitted).toMatchObject({ expected_revision: 5, action: 'continue', research_mode: 'stop_search' });
  await expect(page.getByText(resultText, { exact: true })).toBeVisible();
});

test('GitHub 历史引用失效后停止预览和外链跳转', async ({ page }) => {
  const docId = 'ghsrc_browser-fixture';
  await page.context().route('https://github.com/livedoc-fixture/**', route => route.abort());
  let sourceStatus = 200;
  let version = 1;
  await setup(page, async (route, path) => {
    if (path === '/ai/agent/runs') return json(route, []);
    if (path === `/documents/${docId}`) {
      if (sourceStatus !== 200) return route.fulfill({ status: sourceStatus, json: { message: 'Document not found.' } });
      return json(route, { doc_id: docId, document_version: version, content: source });
    }
    if (path !== '/ai/agent') return route.fulfill({ status: 404 });
    return events(route, frame('run_started', 1), frame('result', 2, {
      result: answer('请核对 GitHub 资料原文。[github-proof]', ['github-proof']),
      citations: [{ id: 'github-proof', kind: 'document', doc_id: docId, version: 1, title: 'GitHub 发布记录',
        url: 'https://github.com/livedoc-fixture/docs/blob/main/beacon.md', snippet: excerpt }],
    }), frame('done', 3, { status: 'completed' }));
  });
  await ask(page, '核对发布记录。');
  const reference = page.getByRole('button', { name: '查看来源：GitHub 发布记录' });
  const viewOriginal = page.getByRole('button', { name: '查看原文', exact: true });
  await reference.click();
  await expect(viewOriginal).toBeVisible();
  version = 2;
  await viewOriginal.click();
  await expect(page.getByText('引用的 GitHub 资料版本已失效', { exact: true })).toBeVisible();
  await expect(viewOriginal).toHaveCount(0);
  sourceStatus = 404;
  await reference.click();
  await expect(page.getByText('GitHub 资料已失效或不可访问', { exact: true })).toBeVisible();
  await expect(viewOriginal).toHaveCount(0);
  expect(page.context().pages()).toHaveLength(1);
});

for (const example of [
  { options: 'Atlas、Cedar', dimensions: '部署方式、故障恢复', scope: '部署试点备忘',
    source: 'Atlas 为 API 配置独立工作进程，Cedar 将任务放在同一进程。',
    rows: ['| 部署方式 | 独立工作进程 [comparison-source] | 同一进程 [comparison-source] |', '| 故障恢复 | 资料不足 | 资料不足 |'],
    conclusion: '两种方案的故障恢复时间均缺少资料。' },
  { options: 'Beacon、Lumen', dimensions: '保留周期、审批方式', scope: '保留策略备忘',
    source: 'Beacon 报告保留 7 天，Lumen 报告保留 14 天。',
    rows: ['| 保留周期 | 7 天 [comparison-source] | 14 天 [comparison-source] |', '| 审批方式 | 资料不足 | 资料不足 |'],
    conclusion: '资料未说明两种方案的审批方式。' },
]) {
  test(`技术方案对比报告可复用 · ${example.options}`, async ({ page }, testInfo) => {
    let request: AgentRequest | undefined;
    const skill = {
      skill_id: 'builtin-technical-comparison', name: '技术方案对比报告', description: '按维度核对原始资料。',
      revision: 1, enabled: true, workflow: 'research_writing', builtin: true,
      parameters: [
        { name: 'options', label: '候选方案', required: true },
        { name: 'dimensions', label: '对比维度', required: true },
        { name: 'source_scope', label: '资料范围与口径', required: true },
        { name: 'report_format', label: '报告结构', required: true, options: [{ value: 'comparison', label: '对比报告' }] },
      ],
      steps: [], acceptance: [],
    };
    let draftSaved = false;
    const run = () => ({
      run_id: id, conversation_id: 'portfolio-conversation', mode: 'agent', status: 'awaiting_review',
      stage: 'completed', revision: 1, last_seq: 2, pause_requested: false, can_resume: false,
      payload: { identity: { kind: 'unsaved', local_id: 'portfolio' }, query: request?.query, output_target: 'new_document' },
    });
    await setup(page, async (route, path) => {
      if (path === '/ai/skills') return json(route, [skill]);
      if (path === `/ai/skills/${skill.skill_id}`) return json(route, skill);
      if (path === '/documents') {
        expect(route.request().postDataJSON()).toMatchObject({ visibility: 'private', index_now: false });
        draftSaved = true;
        return route.fulfill({ status: 201, json: { doc_id: 'technical-comparison-draft' } });
      }
      if (path === '/ai/agent/runs') {
        if (route.request().method() === 'GET') return json(route, []);
        request = route.request().postDataJSON() as AgentRequest;
        expect(request).toMatchObject({
          output_target: 'new_document', skill_id: skill.skill_id, skill_revision: 1,
          skill_inputs: { options: example.options, dimensions: example.dimensions, source_scope: example.scope, report_format: 'comparison' },
          references: [{ title: `${example.scope}.md`, content: example.source, kind: 'text' }],
        });
        return json(route, run());
      }
      if (path === `/ai/agent/runs/${id}`) return json(route, run());
      if (path === `/ai/agent/runs/${id}/events`) return events(route, frame('done', 2));
      if (path === `/ai/agent/${id}/restore`) return json(route, {
        ...run(), payload: { ...run().payload, delivery: { candidate_version: 0,
          result: { kind: 'document', title: example.scope,
            markdown: [`## 结论\n\n${example.source}[comparison-source]`, '## 证据对照', [
              `| 维度 | ${example.options.split('、').join(' | ')} |`, '| --- | --- | --- |', ...example.rows,
            ].join('\n'), '## 冲突与缺口', example.conclusion].join('\n\n'),
            citation_ids: ['comparison-source'] },
          citations: [{ id: 'comparison-source', kind: 'text', title: example.scope,
            reference_id: request?.references[0]?.id, snippet: example.source }],
        } },
      });
      return route.fulfill({ status: 404 });
    }, true, true);

    const addMaterial = page.getByRole('button', { name: '添加资料', exact: true });
    await addMaterial.click();
    await page.locator('input[type=file]').setInputFiles({
      name: `${example.scope}.md`, mimeType: 'text/markdown', buffer: Buffer.from(example.source),
    });
    await expect(page.getByText('已就绪', { exact: true })).toBeVisible();
    await addMaterial.click();
    await page.getByText('当前文档', { exact: true }).click();
    await page.getByText('独立文档', { exact: true }).click();
    await page.getByRole('button', { name: '写作流程', exact: true }).click();
    await page.getByRole('button', { name: /技术方案对比报告/ }).click();
    await page.getByRole('textbox', { name: '候选方案' }).fill(example.options);
    await page.getByRole('textbox', { name: '对比维度' }).fill(example.dimensions);
    await page.getByRole('textbox', { name: '资料范围与口径' }).fill(example.scope);
    await expect(page.getByRole('combobox', { name: '报告结构' })).toHaveValue('comparison');
    await page.getByRole('button', { name: '写作流程', exact: true }).click();
    await ask(page, '根据所选资料整理待审阅的对比报告。');
    await expect(page.getByText(example.conclusion, { exact: true })).toBeVisible();
    const cellCitations = page.getByRole('table').getByRole('button', { name: `查看来源：${example.scope}`, exact: true });
    await expect(cellCitations).toHaveCount(2);
    await cellCitations.first().click();
    await page.getByRole('button', { name: '查看原文', exact: true }).click();
    const original = page.locator('pre.agent-reference-preview');
    await expect(original).toHaveText(example.source);
    await page.getByRole('dialog').filter({ has: original })
      .getByRole('button', { name: /^(OK|知道了|确定)$/ }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: '下载 Markdown' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`${example.scope}.md`);
    const markdown = testInfo.outputPath(download.suggestedFilename());
    await download.saveAs(markdown);
    const exported = await readFile(markdown, 'utf8');
    expect(exported).toContain(example.conclusion);
    expect(exported).toContain('| 资料不足 | 资料不足 |');
    await testInfo.attach('对比报告 Markdown', { path: markdown, contentType: 'text/markdown' });
    await page.getByRole('button', { name: '保存私有草稿' }).click();
    await expect(page.getByRole('button', { name: '打开编辑', exact: true })).toBeVisible();
    expect(draftSaved).toBe(true);
  });
}

test('采纳选区后保留表格与代码，撤销恢复全文 JSON', async ({ page }) => {
  await setup(page, async (route, path) => {
    if (path === '/ai/agent/runs') return json(route, []);
    if (path !== '/ai/agent') return route.fulfill({ status: 404 });
    const request = route.request().postDataJSON() as AgentRequest;
    expect(request.editor_snapshot.selection.text).toBe('原始说明。');
    return events(route, frame('run_started', 1), frame('result', 2, {
      result: { kind: 'edits', edits: [{ id: 'edit-1', operation: 'replace', target: { kind: 'selection' },
        content_markdown: '修订说明。', explanation: '调整选区', citation_ids: [] }] }, citations: [],
    }), frame('done', 3, { status: 'awaiting_review' }));
  });
  await page.evaluate(() => {
    const editor = (window as unknown as { portfolioEditor: Editor }).portfolioEditor;
    editor.commands.setTextSelection({ from: 1, to: 6 });
  });
  const original = await editorJson(page);
  await ask(page, '只改写选中的句子。');
  await expect(page.getByRole('button', { name: '接受', exact: true })).toBeVisible();
  expect(await editorJson(page)).toEqual(original);
  await page.getByRole('button', { name: '接受', exact: true }).click();
  await expect(page.locator('.tiptap p').first()).toHaveText('修订说明。');
  expect((await editorJson(page)).content?.slice(1)).toEqual(original.content?.slice(1));
  await page.getByRole('button', { name: '撤销正文修改' }).click();
  expect(await editorJson(page)).toEqual(original);
});

test('断流后按序号续接，刷新仍恢复同一个后台任务', async ({ page }) => {
  let creates = 0;
  let published = false;
  let forceDisconnect = true;
  const cursors: number[] = [];
  const run = () => ({
    run_id: id, conversation_id: 'portfolio-conversation', mode: 'agent', status: published ? 'completed' : 'running',
    stage: 'executing', revision: 1, last_seq: published ? 3 : 2, pause_requested: false, can_resume: false,
    payload: { identity: { kind: 'unsaved', local_id: 'portfolio' }, query: '生成报告。', output_target: 'current_document' },
  });
  await setup(page, async (route, path) => {
    if (path === '/ai/agent/runs') {
      if (route.request().method() === 'GET') return json(route, creates ? [run()] : []);
      creates++;
      return json(route, run());
    }
    if (path === `/ai/agent/runs/${id}`) return json(route, run());
    if (path === `/ai/agent/${id}/restore`) return json(route, {
      ...run(), payload: { ...run().payload, delivery: { result: answer(resultText), citations: [], candidate_version: 0 } },
    });
    if (path === `/ai/agent/runs/${id}/events`) {
      const cursor = Number(new URL(route.request().url()).searchParams.get('after_seq'));
      cursors.push(cursor);
      const prior = frame('step', 2, { id: 'read', description: '原文已读取', status: 'completed' });
      if (published) return events(route, ...(cursor < 2 ? [prior] : []), frame('done', 3));
      if (cursor === 0) return events(route, frame('run_started', 1, { graph: true }), prior);
      if (forceDisconnect) {
        forceDisconnect = false;
        return route.abort('connectionreset');
      }
      // Hold the resumed subscription until navigation aborts it.
      await route.request().response();
      return;
    }
    return route.fulfill({ status: 404 });
  }, true);
  await ask(page, '生成报告。');
  await expect.poll(() => cursors.slice(0, 3)).toEqual([0, 2, 2]);
  published = true;
  await page.reload();
  await expect(page.getByText(resultText, { exact: true })).toBeVisible();
  expect(creates).toBe(1);
  expect(cursors.at(-1)).toBe(0);
});
