import { ragClient, type TipTapDocument } from './rag';
import type { AgentCitation } from './document-agent.types';

export interface SavedReportGaps {
  document_version: number;
  gaps: Array<{ id: string; question: string; section: string; reason: string; resolved: boolean; available: boolean }>;
}

export interface ResearchRevision {
  revision_id: string;
  document_version: number;
  section: string;
  question: string;
  before: string;
  answer: string;
  citations: AgentCitation[];
}

const reportPath = (id: string) => `/ai/research-reports/${encodeURIComponent(id)}`;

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
