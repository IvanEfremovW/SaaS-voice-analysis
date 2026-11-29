import type { DataProvider, RawBody } from '#backend/infrastructure/data-provider.ts';
import type { CallStatus, NewCallQuery } from './entity.ts';
import type {
  ProviderAnalysis,
  ProviderCall,
  ProviderCallFilter,
  ProviderFile,
  ProviderTask,
  ProviderTranscription,
  ProviderTranscriptionDocument,
} from './types.ts';

/** The routes of data_provider for calls, their files, transcriptions, analyses and tasks. */
export class CallClient {
  #dataProvider: DataProvider;

  constructor(dataProvider: DataProvider) {
    this.#dataProvider = dataProvider;
  }

  /** One page of the calls that match (data_provider filters, sorts and pages them), and how many match in all. */
  async list(filter: ProviderCallFilter): Promise<{ calls: ProviderCall[]; total: number }> {
    return this.#dataProvider.get<{ calls: ProviderCall[]; total: number }>('/calls', filter);
  }

  /** Creates the call with its recording, which data_provider checks (format, size) and stores. */
  async create(query: NewCallQuery, recording: RawBody): Promise<ProviderCall> {
    return (await this.#dataProvider.upload<{ call: ProviderCall }>('/calls', query, recording)).call;
  }

  async get(id: string): Promise<ProviderCall> {
    return (await this.#dataProvider.get<{ call: ProviderCall }>(`/calls/${encodeURIComponent(id)}`)).call;
  }

  async getFile(id: string): Promise<ProviderFile> {
    return (await this.#dataProvider.get<{ file: ProviderFile }>(`/files/${encodeURIComponent(id)}`)).file;
  }

  /** The file content, with its name in Content-Disposition. */
  async downloadFile(id: string): Promise<Response> {
    return this.#dataProvider.request('GET', `/files/${encodeURIComponent(id)}/content`);
  }

  /** Null if the call has no transcription. */
  async findTranscription(callId: string): Promise<ProviderTranscription | null> {
    const { transcriptions } = await this.#dataProvider.get<{ transcriptions: ProviderTranscription[] }>('/transcriptions', {
      callId,
    });
    return transcriptions[0] ?? null;
  }

  /** The transcription's JSON. */
  async getTranscriptionDocument(transcriptionId: string): Promise<ProviderTranscriptionDocument> {
    return this.#dataProvider.get<ProviderTranscriptionDocument>(`/transcriptions/${encodeURIComponent(transcriptionId)}/content`);
  }

  /** Null if the call has no analysis. */
  async findAnalysis(callId: string): Promise<ProviderAnalysis | null> {
    const { analyses } = await this.#dataProvider.get<{ analyses: ProviderAnalysis[] }>('/analyses', { callId });
    return analyses[0] ?? null;
  }

  /** REVIEWED needs the reviewer; UNREVIEWED clears them. */
  async updateStatus(callId: string, value: CallStatus, reviewerId?: string): Promise<void> {
    await this.#dataProvider.send('PATCH', `/calls/${encodeURIComponent(callId)}/status`, { value, reviewerId });
  }

  /** The admins' note about the call, or null to clear it. */
  async setDescription(callId: string, description: string | null): Promise<void> {
    await this.#dataProvider.send('PATCH', `/calls/${encodeURIComponent(callId)}`, { description });
  }

  /** The admins' own score of the call, 0 to 10, or null to clear it. */
  async setReviewScore(callId: string, score: number | null): Promise<void> {
    await this.#dataProvider.send('PATCH', `/calls/${encodeURIComponent(callId)}`, { reviewScore: score });
  }

  /** One status for many calls, in one write; how many were changed. */
  /** With its recording, transcription, analysis and tasks; 409 while a worker is processing it. */
  async delete(callId: string): Promise<void> {
    await this.#dataProvider.send('DELETE', `/calls/${encodeURIComponent(callId)}`);
  }

  async updateStatuses(callIds: string[], value: CallStatus, reviewerId?: string): Promise<number> {
    const body = { ids: callIds, value, reviewerId };
    return (await this.#dataProvider.send<{ updated: number }>('PATCH', '/calls/status', body)).updated;
  }

  /**
   * One reviewer (or nobody, with null) for many calls. With onlyIfReviewerIn, only calls whose reviewer is one of
   * these (null: nobody) change, checked in the same write. Gives how many changed.
   */
  async assignReviewer(callIds: string[], reviewerId: string | null, onlyIfReviewerIn?: (string | null)[]): Promise<number> {
    const body = { ids: callIds, reviewerId, ...(onlyIfReviewerIn && { onlyIfReviewerIn }) };
    return (await this.#dataProvider.send<{ updated: number }>('PATCH', '/calls/reviewer', body)).updated;
  }

  /** The newest task of this type of the call; null if there was none. */
  async lastTask(callId: string, type: ProviderTask['type']): Promise<ProviderTask | null> {
    const { tasks } = await this.#dataProvider.get<{ tasks: ProviderTask[] }>('/tasks', { callId, type });
    return tasks[0] ?? null;
  }
}
