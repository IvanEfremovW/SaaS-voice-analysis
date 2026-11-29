import type { DataProvider } from '#backend/infrastructure/data-provider.ts';
import type { CallStatus } from './entity.ts';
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

  async list(filter: ProviderCallFilter): Promise<ProviderCall[]> {
    return (await this.#dataProvider.get<{ calls: ProviderCall[] }>('/calls', filter)).calls;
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

  /** One status for many calls, in one write; how many were changed. */
  async updateStatuses(callIds: string[], value: CallStatus, reviewerId?: string): Promise<number> {
    const body = { ids: callIds, value, reviewerId };
    return (await this.#dataProvider.send<{ updated: number }>('PATCH', '/calls/status', body)).updated;
  }

  /** The newest task of this type of the call; null if there was none. */
  async lastTask(callId: string, type: ProviderTask['type']): Promise<ProviderTask | null> {
    const { tasks } = await this.#dataProvider.get<{ tasks: ProviderTask[] }>('/tasks', { callId, type });
    return tasks[0] ?? null;
  }
}
