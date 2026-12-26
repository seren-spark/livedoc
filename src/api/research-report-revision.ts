import { ragClient, type TipTapDocument } from './rag';
import type { AgentCitation } from './document-agent.types';

export interface ReportUpdate {
  possible_exception?: boolean;
  ignore_token?: string;
  exception_title?: string;
  exception_quote?: string;
  target_id: string;
  claim_count?: number;
  affected_count?: number;
  retry_attempt?: number;
  section: string;
  question: string;
  state: 'ready' | 'checking' | 'review' | 'unavailable' | 'expired' | 'failed' | 'paused';
  candidate?: ResearchRevision;
}

export interface SavedReportGaps {
  discovery_enabled?: boolean;
  watch_enabled?: boolean;
  tracked?: number;
  updates?: ReportUpdate[];
  document_version: number;
  gaps: { id: string; question: string; section: string; reason: string; resolved: boolean; available: boolean }[];
}

export interface ResearchRevision {
  revision_id: string;
  document_version: number;
  section: string;
  question: string;
  changes?: { title: string; from: number; to: number }[];
  before: string;
  answer: string;
  citations: AgentCitation[];
}

const reportPath = (id: string) => `/ai/research-reports/${encodeURIComponent(id)}`;

export async function ignoreReportException(id: string, targetId: string, cursor: string) {
  await ragClient.post(`${reportPath(id)}/targets/${encodeURIComponent(targetId)}/ignore`, { cursor });
}

export async function setReportDiscovery(id: string, enabled: boolean) {
  await ragClient.put(`${reportPath(id)}/discovery`, { enabled });
}

export async function registerSavedResearchReport(id: string, runId: string) {
  await ragClient.put(reportPath(id), { run_id: runId });
}

export async function getSavedReportGaps(id: string, signal: AbortSignal) {
  return (await ragClient.get<SavedReportGaps>(reportPath(id), { signal })).data;
}

export async function proposeResearchRevision(id: string, questionId: string, version: number, sourceIds: string[]) {
  return (await ragClient.post<ResearchRevision>(`${reportPath(id)}/revisions`, {
    question_id: questionId, expected_version: version, source_ids: sourceIds,
  }, { timeout: 330_000 })).data;
}

export async function adoptResearchRevision(id: string, revisionId: string) {
  return (await ragClient.post<{ document_version: number; content: string; editor_content: TipTapDocument }>(
    `${reportPath(id)}/revisions/${encodeURIComponent(revisionId)}/adopt`, {},
  )).data;
}

export async function retryReportCheck(id: string, targetId: string) {
  await ragClient.post(`${reportPath(id)}/targets/${encodeURIComponent(targetId)}/retry`, {});
}

export async function dismissReportUpdate(id: string, revisionId: string) {
  await ragClient.post(`${reportPath(id)}/revisions/${encodeURIComponent(revisionId)}/dismiss`, {});
}
