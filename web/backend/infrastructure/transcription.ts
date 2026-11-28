import { config } from '#backend/config.ts';
import { HttpError } from './http.ts';

/** The transcription module's API. It creates the task in data_provider and runs it; web only asks. */
export class TranscriptionApi {
  #baseUrl: string;

  constructor(baseUrl: string) {
    this.#baseUrl = baseUrl;
  }

  /**
   * Asks for a new transcription of the call. A refusal (e.g. 409: the call already has an unfinished task)
   * keeps its status and reason; a failure of the module itself, or no answer, becomes a 502.
   */
  async request(callId: string): Promise<void> {
    let res: Response;
    try {
      res = await fetch(new URL(`/api/v1/calls/${encodeURIComponent(callId)}/transcription`, this.#baseUrl), {
        method: 'POST',
      });
    } catch {
      throw new HttpError(502, 'Модуль транскрибации недоступен');
    }
    if (!res.ok) {
      const detail = (await res.json().catch(() => ({}))).detail;
      const message = typeof detail === 'string' ? detail : `Модуль транскрибации ответил ${res.status}`;
      throw new HttpError(res.status < 500 ? res.status : 502, message);
    }
  }
}

export const transcriptionApi = new TranscriptionApi(config.transcriptionUrl);
