import { Button, Input, Popover, Select, Switch, Tooltip, Upload } from 'antd';
import {
  Check,
  ListChecks,
  Paperclip,
  Send,
  Square,
  X,
  Plus,
  BookOpen,
  SlidersHorizontal,
} from 'lucide-react';
import AgentSkillPicker from './AgentSkillPicker';
import {
  type SkillSelection,
  type WritingSkillSummary,
} from '@/api/agent-skills';
import { type AgentCapabilities } from '@/api/document-agent';
import { retryDocumentImport } from '@/api/rag';
import type { useAgentMaterials } from './useAgentMaterials';
import type { useAgentComposer } from './useAgentComposer';

interface Props {
  composer: ReturnType<typeof useAgentComposer>;
  materials: ReturnType<typeof useAgentMaterials>;
  capabilities?: AgentCapabilities;
  isLoggedIn: boolean;
  busy: boolean;
  start: (text: string) => void;
  changeSkill: (skill?: SkillSelection) => void;
  chooseSkill: (skill: WritingSkillSummary) => void;
  onStop: () => void;
}
export function AgentComposer({
  composer,
  materials,
  capabilities,
  isLoggedIn,
  busy,
  start,
  changeSkill,
  chooseSkill,
  onStop,
}: Props) {
  const {
    query,
    setQuery,
    mode,
    setMode,
    target,
    setTarget,
    thinking,
    setThinking,
    web,
    setWeb,
    scope,
    setScope,
    template,
    setTemplate,
    templatePickerOpen,
    setTemplatePickerOpen,
    templates,
    skillSelection,
    skillPickerOpen,
    setSkillPickerOpen,
    skillLoading,
    setPreferencesOpen,
    preferencesUpdated,
    setPreferencesUpdated,
  } = composer;
  const { attachments, setAttachments, docs, setDocSearch, upload, paste } =
    materials;
  return (
    <footer className="agent-composer">
      {!!attachments.length && (
        <div className="agent-attachments">
          {attachments.map((a) => (
            <div key={a.reference.id}>
              <Paperclip size={12} />
              <span>{a.reference.title}</span>
              <small>
                {a.status === 'parsing'
                  ? `解析 ${a.progress ?? 0}%`
                  : a.status === 'failed'
                    ? '失败'
                    : '已就绪'}
              </small>
              {a.status === 'failed' && a.reference.import_id && (
                <button
                  onClick={() =>
                    void retryDocumentImport(a.reference.import_id!).then(() =>
                      setAttachments((items) =>
                        items.map((i) =>
                          i.reference.id === a.reference.id
                            ? { ...i, status: 'parsing' }
                            : i,
                        ),
                      ),
                    )
                  }
                >
                  重试
                </button>
              )}
              <button
                aria-label={`移除 ${a.reference.title}`}
                onClick={() =>
                  setAttachments((items) =>
                    items.filter((i) => i.reference.id !== a.reference.id),
                  )
                }
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="agent-input-box">
        <Input.TextArea
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoSize={{ minRows: 3, maxRows: 7 }}
          variant="borderless"
          placeholder={
            mode === 'ask'
              ? '提问，分析当前文档或参考资料…'
              : mode === 'plan'
                ? '描述写作目标，先一起整理计划…'
                : '描述要编写或修改的内容…'
          }
          onPressEnter={(e) => {
            if (!e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void start(query);
            }
          }}
        />
        {template && (
          <div className="agent-selected-template">
            <BookOpen size={12} />
            {templates.find((t) => t.template_id === template)?.name ??
              '已选模板'}
            <button
              aria-label="清除写作模板"
              onClick={() => setTemplate(undefined)}
            >
              <X size={12} />
            </button>
          </div>
        )}
        {capabilities?.skills_enabled === true &&
          isLoggedIn &&
          skillSelection && (
            <div className="agent-selected-template">
              <ListChecks size={12} />
              {skillSelection.skill.name} · 版本 {skillSelection.skill.revision}
              <button
                aria-label="查看流程参数"
                disabled={busy}
                onClick={() => setSkillPickerOpen(true)}
              >
                参数与步骤
              </button>
              <button
                aria-label="清除写作流程"
                disabled={busy}
                onClick={() => changeSkill(undefined)}
              >
                <X size={12} />
              </button>
            </div>
          )}
        <div className="agent-toolbar">
          <div className="agent-mode-controls">
            <Select
              size="small"
              variant="borderless"
              aria-label="工作模式"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'ask', label: 'Ask · 问答' },
                { value: 'plan', label: 'Plan · 规划' },
                { value: 'agent', label: 'Agent · 编写' },
              ]}
            />
            {mode !== 'ask' && (
              <Select
                size="small"
                variant="borderless"
                aria-label="输出方式"
                value={target}
                onChange={setTarget}
                options={[
                  { value: 'current_document', label: '当前文档' },
                  { value: 'new_document', label: '独立文档' },
                ]}
              />
            )}
          </div>
          <div className="agent-tool-actions">
            {capabilities?.skills_enabled === true && isLoggedIn && (
              <AgentSkillPicker
                open={skillPickerOpen}
                onOpenChange={setSkillPickerOpen}
                selection={skillSelection}
                onChange={changeSkill}
                onChoose={(skill) => void chooseSkill(skill)}
                disabled={busy}
                loading={skillLoading}
              />
            )}
            <Popover
              trigger="click"
              placement="topRight"
              open={templatePickerOpen}
              onOpenChange={setTemplatePickerOpen}
              title="写作模板"
              content={
                <div className="agent-template-picker">
                  <p>
                    {target === 'current_document' && mode !== 'ask'
                      ? '选择后按模板重组当前文档，修改仍需你采纳。'
                      : '选择一份模板，作为文稿结构与写作要求。'}
                  </p>
                  <div className="agent-template-list">
                    <button
                      className={!template ? 'selected' : ''}
                      onClick={() => {
                        setTemplate(undefined);
                        setTemplatePickerOpen(false);
                      }}
                    >
                      <span>自由编写</span>
                      <small>不使用模板</small>
                      {!template && <Check size={14} />}
                    </button>
                    {templates.map((t) => (
                      <button
                        key={t.template_id}
                        className={template === t.template_id ? 'selected' : ''}
                        onClick={() => {
                          setTemplate(t.template_id);
                          setTemplatePickerOpen(false);
                        }}
                      >
                        <span>{t.name}</span>
                        <small>{t.description || '使用此模板的文档结构'}</small>
                        {template === t.template_id && <Check size={14} />}
                      </button>
                    ))}
                  </div>
                  {!templates.length && (
                    <small>登录后可选择内置及个人模板。</small>
                  )}
                </div>
              }
            >
              <Button
                type="text"
                size="small"
                aria-label="写作模板"
                title="写作模板"
                className={template ? 'is-active' : ''}
                icon={<BookOpen size={16} />}
              />
            </Popover>
            <Popover
              trigger="click"
              placement="topRight"
              title="添加资料"
              content={
                <div className="agent-add-material">
                  <Upload
                    accept=".pdf,.docx,.txt,.md,.markdown"
                    showUploadList={false}
                    beforeUpload={(file) => upload(file)}
                  >
                    <Button
                      type="text"
                      icon={<Paperclip size={15} />}
                      disabled={busy || attachments.length >= 10}
                    >
                      上传资料
                    </Button>
                  </Upload>
                  <Button
                    type="text"
                    onClick={paste}
                    disabled={busy || attachments.length >= 10}
                  >
                    粘贴文本
                  </Button>
                  <Select
                    aria-label="添加知识文档"
                    value={undefined}
                    placeholder="搜索知识库文档"
                    showSearch
                    filterOption={false}
                    onSearch={setDocSearch}
                    disabled={attachments.length >= 10}
                    options={docs
                      .filter(
                        (d) =>
                          !attachments.some(
                            (a) => a.reference.doc_id === d.doc_id,
                          ),
                      )
                      .map((d) => ({ value: d.doc_id, label: d.title }))}
                    onChange={(id) => {
                      const d = docs.find((d) => d.doc_id === id)!;
                      setAttachments((items) => [
                        ...items,
                        {
                          reference: {
                            id: crypto.randomUUID(),
                            kind: 'document',
                            title: d.title,
                            doc_id: d.doc_id,
                          },
                          status: 'ready',
                        },
                      ]);
                    }}
                  />
                </div>
              }
            >
              <Button
                type="text"
                size="small"
                aria-label="添加资料"
                title="添加资料"
                icon={<Plus size={17} />}
              />
            </Popover>
            <Popover
              trigger="click"
              placement="topRight"
              title="更多设置"
              content={
                <div className="agent-settings">
                  <label>知识库范围</label>
                  <Select
                    aria-label="知识库范围"
                    value={scope}
                    onChange={setScope}
                    options={[
                      { value: 'none', label: '仅当前资料' },
                      { value: 'private', label: '我的知识库' },
                      { value: 'public', label: '公开资料' },
                      { value: 'team', label: '团队资料' },
                    ]}
                  />
                  <div>
                    <Tooltip
                      title={
                        capabilities?.thinking_supported
                          ? '主模型使用深度思考'
                          : '当前模型未配置深度思考'
                      }
                    >
                      <label htmlFor="agent-thinking">深度思考</label>
                    </Tooltip>
                    <Switch
                      id="agent-thinking"
                      size="small"
                      checked={thinking}
                      disabled={!capabilities?.thinking_supported}
                      onChange={setThinking}
                    />
                  </div>
                  <div>
                    <label htmlFor="agent-web">联网检索</label>
                    <Switch
                      id="agent-web"
                      size="small"
                      checked={web}
                      disabled={!capabilities?.web_available}
                      onChange={setWeb}
                    />
                  </div>
                  {capabilities?.preferences_enabled === true && isLoggedIn && (
                    <Button
                      size="small"
                      onClick={() => {
                        setPreferencesUpdated(false);
                        setPreferencesOpen(true);
                      }}
                    >
                      写作偏好{preferencesUpdated ? ' · 有更新' : ''}
                    </Button>
                  )}
                </div>
              }
            >
              <Button
                type="text"
                size="small"
                aria-label="更多设置"
                title="更多设置"
                className={
                  thinking || web || scope !== 'none' ? 'is-active' : ''
                }
                icon={<SlidersHorizontal size={16} />}
              />
            </Popover>
            {busy ? (
              <Button
                size="small"
                danger
                aria-label="停止"
                title="停止"
                icon={<Square size={13} />}
                onClick={onStop}
              />
            ) : (
              <Button
                size="small"
                type="primary"
                aria-label="发送"
                title="发送"
                icon={<Send size={15} />}
                disabled={
                  !query.trim() ||
                  skillLoading ||
                  attachments.some((a) => a.status !== 'ready') ||
                  capabilities?.enabled === false
                }
                onClick={() => void start(query)}
              />
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
