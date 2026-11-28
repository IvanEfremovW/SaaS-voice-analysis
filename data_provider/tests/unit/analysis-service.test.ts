import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { AnalysisError } from '#app/modules/data/analysis/entity.ts';
import type { Analysis, CreateAnalysisInput } from '#app/modules/data/analysis/entity.ts';
import { AnalysisRepository } from '#app/modules/data/analysis/repository.ts';
import { AnalysisService } from '#app/modules/data/analysis/service.ts';
import type { NewAnalysis } from '#app/modules/data/analysis/types.ts';
import { PromptError } from '#app/modules/data/prompt/entity.ts';
import type { Prompt } from '#app/modules/data/prompt/entity.ts';
import { PromptService } from '#app/modules/data/prompt/service.ts';
import type { Transcription } from '#app/modules/data/transcription/entity.ts';
import { TranscriptionService } from '#app/modules/data/transcription/service.ts';

const NOW = '2026-11-01T10:00:00.000Z';

class FakeAnalyses extends AnalysisRepository {
  analyses = new Map<string, Analysis>();
  constructor() {
    super({} as DatabaseClient);
  }
  override async create(fields: NewAnalysis): Promise<Analysis> {
    const analysis = { id: `a${this.analyses.size + 1}`, ...fields, createdAt: NOW, updatedAt: NOW };
    this.analyses.set(analysis.id, analysis);
    return analysis;
  }
  override async findById(id: string) {
    return this.analyses.get(id) ?? null;
  }
  override async findByCallId(callId: string) {
    return [...this.analyses.values()].find((a) => a.callId === callId) ?? null;
  }
  override async delete(id: string) {
    return this.analyses.delete(id);
  }
}

class FakeTranscriptions extends TranscriptionService {
  constructor() {
    super({} as never, {} as never);
  }
  override async list(callId?: string): Promise<Transcription[]> {
    return callId === 'c1' ? [{ id: 'tr1', callId: 'c1', fileId: 'f1', createdAt: NOW, updatedAt: NOW }] : [];
  }
}

class FakePrompts extends PromptService {
  constructor() {
    super({} as never);
  }
  override async get(id: string): Promise<Prompt> {
    if (id !== 'p1') throw new PromptError(404, `Промпт ${id} не найден`);
    return { id } as Prompt;
  }
}

function setup() {
  const analyses = new FakeAnalyses();
  return { analyses, service: new AnalysisService(analyses, new FakeTranscriptions(), new FakePrompts()) };
}

const input: CreateAnalysisInput = {
  callId: 'c1',
  promptId: 'p1',
  scores: [
    { category: ' Вежливость ', score: 8, comment: 'Поздоровался' },
    { category: 'Решение вопроса', score: 0 },
    { category: 'Знание продукта', score: 10 },
  ],
  summary: ' Клиент получил ответ. ',
};

const isAnalysisError = (status: number) => (err: unknown) => err instanceof AnalysisError && err.status === status;

describe('AnalysisService', () => {
  it('saves the analysis of the call\'s transcription with the share of the possible score as its rating', async () => {
    const { service } = setup();
    const analysis = await service.create(input);

    assert.equal(analysis.transcriptionId, 'tr1');
    assert.equal(analysis.promptId, 'p1');
    assert.equal(analysis.rating, 0.6, '8 + 0 + 10 of 30');
    assert.equal(analysis.summary, 'Клиент получил ответ.');
    assert.deepEqual(analysis.scores[0], { category: 'Вежливость', score: 8, comment: 'Поздоровался' });
    assert.deepEqual(await service.list('c1'), [analysis]);
    assert.deepEqual(await service.list('c2'), []);
  });

  it('may be saved without a prompt', async () => {
    const { service } = setup();
    const { promptId, ...withoutPrompt } = input;
    assert.equal((await service.create(withoutPrompt)).promptId, null);
  });

  it('rejects invalid input with 400', async () => {
    const { service } = setup();
    const score = (fields: object) => ({ ...input, scores: [{ category: 'Вежливость', score: 5, ...fields }] });
    const invalid: unknown[] = [
      null,
      { ...input, callId: '' },
      { ...input, summary: '  ' },
      { ...input, promptId: 5 },
      { ...input, promptId: 'nope' },
      { ...input, scores: [] },
      { ...input, scores: {} },
      { ...input, scores: [5] },
      score({ category: ' ' }),
      score({ score: 11 }),
      score({ score: -1 }),
      score({ score: 7.5 }),
      score({ score: '8' }),
      { ...input, scores: [{ category: 'A', score: 1 }, { category: ' A', score: 2 }] },
    ];
    for (const item of invalid) {
      await assert.rejects(service.create(item as CreateAnalysisInput), isAnalysisError(400), JSON.stringify(item));
    }
  });

  it('needs a transcription, and allows one analysis per call', async () => {
    const { service } = setup();
    await assert.rejects(service.create({ ...input, callId: 'c2' }), isAnalysisError(409));
    await service.create(input);
    await assert.rejects(service.create(input), isAnalysisError(409));
  });

  it('answers 404 for an unknown analysis', async () => {
    const { service } = setup();
    await assert.rejects(service.get('nope'), isAnalysisError(404));
    await assert.rejects(service.delete('nope'), isAnalysisError(404));

    const { id } = await service.create(input);
    await service.delete(id);
    await assert.rejects(service.get(id), isAnalysisError(404));
  });
});
