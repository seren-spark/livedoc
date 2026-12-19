import { ragClient, type DocumentRecord } from './rag';

export interface GithubMarkdownSource {
  id: string;
  repository: string;
  ref: string;
  state: 'pending' | 'syncing' | 'ready' | 'suspended' | 'revoked' | 'error';
  revision: string | null;
  checked_at: string | null;
  error: string | null;
  files: Array<{ doc_id: string; path: string; blob_sha: string; index_status: DocumentRecord['index_status'] }>;
}

export const isGithubSourceDocument = (id?: string) => id?.startsWith('ghsrc_') === true;

export async function listGithubSources() {
  return (await ragClient.get<GithubMarkdownSource[]>('/knowledge-sources/github')).data;
}

export async function syncGithubSource(id: string) {
  return (await ragClient.post<GithubMarkdownSource>(
    `/knowledge-sources/github/${encodeURIComponent(id)}/sync`, undefined, { timeout: 65_000 },
  )).data;
}
