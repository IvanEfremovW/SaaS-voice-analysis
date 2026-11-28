import { database } from '#app/infrastructure/database.ts';
import { PromptError } from '#app/modules/data/prompt/entity.ts';
import { promptService } from '#app/modules/data/prompt/service.ts';
import type { PromptService } from '#app/modules/data/prompt/service.ts';
import { transcriptionService } from '#app/modules/data/transcription/service.ts';
import type { TranscriptionService } from '#app/modules/data/transcription/service.ts';
import { AnalysisError, MAX_SCORE, MIN_SCORE } from './entity.ts';
import type { Analysis, CreateAnalysisInput, Score } from './entity.ts';
import { AnalysisRepository } from './repository.ts';

export class AnalysisService {
  #analyses: AnalysisRepository;
  #transcriptions: TranscriptionService;
  #prompts: PromptService;

  constructor(analyses: AnalysisRepository, transcriptions: TranscriptionService, prompts: PromptService) {
    this.#analyses = analyses;
    this.#transcriptions = transcriptions;
    this.#prompts = prompts;
  }

  /**
   * Saves the analysis of the call's current transcription; the call needs one, and has at most one analysis.
   * The rating is the share of the possible score: 8 and 6 of 10 give 14 / 20 = 0.7. Whether the scores
   * match the prompt's categories is up to
   * the analysis module: the prompt may have changed since the analysis started.
   */
  async create(input: CreateAnalysisInput): Promise<Analysis> {
    if (typeof input !== 'object' || input === null) throw new AnalysisError(400, 'Тело запроса должно быть JSON-объектом');
    const { callId, promptId = null } = input;
    if (typeof callId !== 'string' || !callId) throw new AnalysisError(400, 'Поле "callId" должно быть непустой строкой');
    if (promptId !== null && (typeof promptId !== 'string' || !promptId)) {
      throw new AnalysisError(400, 'Поле "promptId" должно быть непустой строкой или null');
    }
    const scores = checkScores(input.scores);
    const summary = typeof input.summary === 'string' ? input.summary.trim() : '';
    if (!summary) throw new AnalysisError(400, 'Поле "summary" должно быть непустой строкой');

    if (promptId !== null) {
      await this.#prompts.get(promptId).catch((err) => {
        throw err instanceof PromptError && err.status === 404 ? new AnalysisError(400, `Промпта ${promptId} нет`) : err;
      });
    }
    const [transcription] = await this.#transcriptions.list(callId);
    if (!transcription) throw new AnalysisError(409, `У звонка ${callId} нет транскрибации: анализ делается по ней`);
    const existing = await this.#analyses.findByCallId(callId);
    if (existing) throw new AnalysisError(409, `У звонка ${callId} уже есть анализ ${existing.id}`);

    const rating = scores.reduce((sum, { score }) => sum + score, 0) / (scores.length * MAX_SCORE);
    return this.#analyses.create({ callId, transcriptionId: transcription.id, promptId, scores, rating, summary });
  }

  async get(id: string): Promise<Analysis> {
    return (await this.#analyses.findById(id)) ?? notFound(`Анализ ${id} не найден`);
  }

  /** All analyses, or only the one of the given call (an empty list if it has none). */
  async list(callId?: string): Promise<Analysis[]> {
    if (callId === undefined) return this.#analyses.list();
    const analysis = await this.#analyses.findByCallId(callId);
    return analysis ? [analysis] : [];
  }

  async delete(id: string): Promise<void> {
    if (!(await this.#analyses.delete(id))) notFound(`Анализ ${id} не найден`);
  }
}

/** A non-empty list with one whole score per category; the items' other fields are kept. */
function checkScores(scores: unknown): Score[] {
  if (!Array.isArray(scores) || scores.length === 0) {
    throw new AnalysisError(400, 'Поле "scores" должно быть непустым списком оценок по категориям');
  }
  const categories = new Set<string>();
  return scores.map((item: unknown, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new AnalysisError(400, `Оценка №${index + 1} должна быть JSON-объектом`);
    }
    const { category, score } = item as Score;
    const name = typeof category === 'string' ? category.trim() : '';
    if (!name) throw new AnalysisError(400, `У оценки №${index + 1} поле "category" должно быть непустой строкой`);
    if (!Number.isInteger(score) || score < MIN_SCORE || score > MAX_SCORE) {
      throw new AnalysisError(400, `Оценка категории «${name}» должна быть целым числом от ${MIN_SCORE} до ${MAX_SCORE}`);
    }
    if (categories.has(name)) throw new AnalysisError(400, `Категория «${name}» оценена дважды`);
    categories.add(name);
    return { ...item, category: name, score };
  });
}

function notFound(message: string): never {
  throw new AnalysisError(404, message);
}

export const analysisService = new AnalysisService(new AnalysisRepository(database), transcriptionService, promptService);
