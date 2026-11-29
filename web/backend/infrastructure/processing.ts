import { config } from '#backend/config.ts';
import { HttpError } from './http.ts';

/**
 * The API of a processing module (transcription, analysis). The module creates the task in data_provider
 * and runs it; web only asks for it and then follows the task.
 */
export class ProcessingModule {
  #baseUrl: string;
  #step: string;
  #name: string;

  /** step: the end of the module's route, POST /api/v1/calls/:id/<step>; name: how error messages call the module. */
  constructor(baseUrl: string, step: string, name: string) {
    this.#baseUrl = baseUrl;
    this.#step = step;
    this.#name = name;
  }

  /**
   * Asks for a new run on the call, with the module's own options if any (e.g. { prompt_id } for an analysis).
   * A refusal (e.g. 409: the call already has an unfinished task) keeps its status and reason; a failure of the
   * module itself, or no answer, becomes a 502.
   */
  async request(callId: string, options?: Record<string, string>): Promise<void> {
    let res: Response;
    try {
      res = await fetch(new URL(`/api/v1/calls/${encodeURIComponent(callId)}/${this.#step}`, this.#baseUrl), {
        method: 'POST',
        ...(options && { body: JSON.stringify(options), headers: { 'Content-Type': 'application/json' } }),
      });
    } catch {
      throw new HttpError(502, `${this.#name} недоступен`);
    }
    if (!res.ok) {
      const detail = (await res.json().catch(() => ({}))).detail;
      const message = typeof detail === 'string' ? detail : `${this.#name} ответил ${res.status}`;
      throw new HttpError(res.status < 500 ? res.status : 502, message);
    }
  }
}

export const transcriptionModule = new ProcessingModule(config.transcriptionUrl, 'transcription', 'Модуль транскрибации');
export const analysisModule = new ProcessingModule(config.analysisUrl, 'analysis', 'Модуль анализа');
