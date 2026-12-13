import { useState } from 'react';
import { type SkillSelection } from '@/api/agent-skills';
import type { AgentMode, OutputTarget } from '@/api/document-agent.types';
import { type NoteTemplate } from '@/api/workspace';

export function useAgentComposer() {
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<AgentMode>('agent');
  const [target, setTarget] = useState<OutputTarget>('current_document');
  const [thinking, setThinking] = useState(false);
  const [web, setWeb] = useState(false);
  const [scope, setScope] = useState<'none' | 'private' | 'public' | 'team'>(
    'none',
  );
  const [template, setTemplate] = useState<string>();
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [skillSelection, setSkillSelection] = useState<SkillSelection>();
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [skillLoading, setSkillLoading] = useState(false);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [preferencesRefresh, setPreferencesRefresh] = useState(0);
  const [preferencesUpdated, setPreferencesUpdated] = useState(false);
  return {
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
    setTemplates,
    skillSelection,
    setSkillSelection,
    skillPickerOpen,
    setSkillPickerOpen,
    skillLoading,
    setSkillLoading,
    preferencesOpen,
    setPreferencesOpen,
    preferencesRefresh,
    setPreferencesRefresh,
    preferencesUpdated,
    setPreferencesUpdated,
  };
}
