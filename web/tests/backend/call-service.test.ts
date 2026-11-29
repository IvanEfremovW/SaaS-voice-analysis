import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import { ProcessingModule } from '#backend/infrastructure/processing.ts';
import { CallClient } from '#backend/modules/call/client.ts';
import type { RawBody } from '#backend/infrastructure/data-provider.ts';
import type { CallStatus, NewCallQuery } from '#backend/modules/call/entity.ts';
import { CallService } from '#backend/modules/call/service.ts';
import type {
  ProviderAnalysis,
  ProviderCall,
  ProviderCallFilter,
  ProviderFile,
  ProviderTask,
  ProviderTranscription,
  ProviderTranscriptionDocument,
} from '#backend/modules/call/types.ts';
import { PromptClient } from '#backend/modules/prompt/client.ts';
import type { ProviderPrompt } from '#backend/modules/prompt/types.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { UserClient } from '#backend/modules/user/client.ts';
import { UserService } from '#backend/modules/user/service.ts';
import type { ProviderUser } from '#backend/modules/user/types.ts';

const dataProvider = new DataProvider('http://data-provider');

function providerCall(fields: Partial<ProviderCall>): ProviderCall {
  return {
    id: 'c1',
    userId: 'u1',
    clientPhone: '+79001234567',
    direction: 'INCOMING',
    startedAt: '2026-11-01T06:00:00.000Z',
    durationSec: 95,
    fileId: 'f1',
    status: { value: 'UNREVIEWED', reviewerId: null, reviewedAt: null },
    reviewerId: null,
    reviewScore: null,
    description: null,
    rating: null,
    ...fields,
  };
}

function providerTask(fields: Partial<ProviderTask>): ProviderTask {
  return {
    id: 'task0',
    callId: 'c1',
    type: 'TRANSCRIPTION',
    status: 'FAILED',
    error: 'Whisper crashed',
    createdAt: '2026-11-04T00:00:00.000Z',
    startedAt: '2026-11-04T00:00:01.000Z',
    finishedAt: '2026-11-04T00:00:05.000Z',
    ...fields,
  };
}

class FakeCallClient extends CallClient {
  calls = [
    providerCall({ id: 'c1', userId: 'u1', startedAt: '2026-11-03T06:00:00.000Z', durationSec: 95, rating: 0.5 }),
    providerCall({ id: 'c2', userId: 'u2', startedAt: '2026-11-02T06:00:00.000Z', durationSec: 30, direction: 'OUTGOING' }),
    providerCall({ id: 'c3', userId: 'gone', startedAt: '2026-11-01T06:00:00.000Z', durationSec: 60, rating: 0.9 }),
  ];
  transcription: ProviderTranscription | null = { id: 't1', callId: 'c1', fileId: 'f2', createdAt: '2026-11-04T00:00:00.000Z' };
  document: ProviderTranscriptionDocument = {
    text: 'Здравствуйте! Компания «Окна Плюс».',
    utterances: [
      { text: 'Здравствуйте!', start: 0.4, end: 1.2 },
      { text: ' Компания «Окна Плюс». ', start: 2.1, end: 4 },
      { text: '  ', start: 5, end: 5.5 },
    ],
  };
  analysis: ProviderAnalysis | null = null;
  tasks: Partial<Record<ProviderTask['type'], ProviderTask>> = {};
  filters: ProviderCallFilter[] = [];
  statuses: string[] = [];

  constructor() {
    super(dataProvider);
  }
  override async list(filter: ProviderCallFilter): Promise<{ calls: ProviderCall[]; total: number }> {
    this.filters.push(filter);
    return { calls: this.calls, total: 120 };
  }
  override async get(id: string): Promise<ProviderCall> {
    return this.calls.find((call) => call.id === id)!;
  }
  override async getFile(id: string): Promise<ProviderFile> {
    return { id, name: `${id}.wav`, sizeBytes: 100 };
  }
  override async findTranscription(): Promise<ProviderTranscription | null> {
    return this.transcription;
  }
  override async getTranscriptionDocument(): Promise<ProviderTranscriptionDocument> {
    return this.document;
  }
  override async findAnalysis(): Promise<ProviderAnalysis | null> {
    return this.analysis;
  }
  override async lastTask(_: string, type: ProviderTask['type']): Promise<ProviderTask | null> {
    return this.tasks[type] ?? null;
  }
  batches: string[] = [];
  assigned: string[] = [];
  scores: string[] = [];
  /** Plays data_provider's condition: only calls whose reviewer is in onlyIf change. */
  override async assignReviewer(callIds: string[], reviewerId: string | null, onlyIf?: (string | null)[]): Promise<number> {
    let updated = 0;
    for (const call of this.calls.filter((c) => callIds.includes(c.id))) {
      if (onlyIf && !onlyIf.includes(call.reviewerId)) continue;
      call.reviewerId = reviewerId;
      updated++;
    }
    this.assigned.push(`${callIds.join(',')} -> ${reviewerId ?? 'nobody'}`);
    return updated;
  }
  uploads: { query: NewCallQuery; contentType: string }[] = [];
  override async create(query: NewCallQuery, recording: RawBody): Promise<ProviderCall> {
    this.uploads.push({ query, contentType: recording.contentType });
    return providerCall({ id: 'c9', userId: query.userId! });
  }
  descriptions: string[] = [];
  override async setDescription(callId: string, description: string | null): Promise<void> {
    this.descriptions.push(`${callId}: ${description}`);
  }
  override async setReviewScore(callId: string, score: number | null): Promise<void> {
    this.scores.push(`${callId}: ${score}`);
  }
  override async updateStatuses(callIds: string[], value: CallStatus, reviewerId?: string): Promise<number> {
    this.batches.push(`${callIds.join(',')}: ${value}${reviewerId ? ` by ${reviewerId}` : ''}`);
    return callIds.length;
  }
  override async updateStatus(callId: string, value: CallStatus, reviewerId?: string): Promise<void> {
    this.statuses.push(`${callId}: ${value}${reviewerId ? ` by ${reviewerId}` : ''}`);
  }
  deleted: string[] = [];
  // data_provider refuses these: one is being transcribed, the other is already gone.
  override async delete(callId: string): Promise<void> {
    if (callId === 'busy') throw new HttpError(409, 'Звонок нельзя удалить, пока идёт его транскрибация или анализ');
    if (callId === 'gone') throw new HttpError(404, `Звонок ${callId} не найден`);
    if (callId === 'broken') throw new HttpError(502, 'data_provider ответил 500');
    this.deleted.push(callId);
  }
}

class FakePromptClient extends PromptClient {
  constructor() {
    super(dataProvider);
  }
  override async get(id: string): Promise<ProviderPrompt> {
    if (id !== 'p1' && id !== 'p2') throw new HttpError(404, `Промт ${id} не найден`);
    const published = id === 'p1';
    const name = published ? 'Продажи' : 'Техника';
    return { id, name, text: '', isDefault: published, isPublished: published, categories: [], updatedAt: '2026-11-04T00:00:00.000Z' };
  }
}

class FakeModule extends ProcessingModule {
  requested: string[] = [];
  options: unknown[] = [];
  failure: HttpError | null = null;
  constructor(step: string) {
    super('http://module', step, 'Модуль');
  }
  override async request(callId: string, options?: Record<string, string>): Promise<void> {
    if (this.failure) throw this.failure;
    this.requested.push(callId);
    this.options.push(options);
  }
}

const users: ProviderUser[] = [
  { id: 'u1', name: 'Анна', email: 'anna@example.com', role: 'ADMIN' },
  { id: 'u2', name: 'Борис', email: 'boris@example.com', role: 'USER' },
];
const [anna, boris] = users as [User, User];

class FakeUserClient extends UserClient {
  constructor() {
    super(dataProvider);
  }
  override async list(): Promise<{ users: ProviderUser[]; total: number }> {
    return { users, total: users.length };
  }
}

function setup() {
  const calls = new FakeCallClient();
  const transcription = new FakeModule('transcription');
  const analysis = new FakeModule('analysis');
  const userService = new UserService(new FakeUserClient());
  const service = new CallService(calls, userService, new FakePromptClient(), transcription, analysis);
  return { calls, transcription, analysis, service };
}

const isHttpError = (status: number) => (err: HttpError) => err.status === status;

describe('CallService.list', () => {
  it('passes the filters, the sort and the page on, and adds the names of the employees', async () => {
    const { calls, service } = setup();
    const query = {
      userId: 'u1', status: 'REVIEWED', direction: 'INCOMING', from: '2026-11-01T00:00:00.000Z',
      sort: 'durationSec', order: 'asc', offset: '50', limit: '50',
    } as const;
    const { calls: list, total } = await service.list(anna, query);

    assert.deepEqual(calls.filters, [{ ...query, reviewerId: undefined, to: undefined }]);
    assert.equal(total, 120);
    assert.deepEqual(
      list.map((call) => [call.id, call.userName]),
      [
        ['c1', 'Анна'],
        ['c2', 'Борис'],
        ['c3', '—'],
      ],
    );
    assert.deepEqual(list[0], {
      id: 'c1',
      userId: 'u1',
      userName: 'Анна',
      clientPhone: '+79001234567',
      direction: 'INCOMING',
      startedAt: '2026-11-03T06:00:00.000Z',
      durationSec: 95,
      status: 'UNREVIEWED',
      reviewer: null,
      reviewScore: null,
      description: null,
      rating: 0.5,
    });
  });

  it('an employee can\'t sort by what they don\'t see: the rating and the score', async () => {
    const { calls, service } = setup();
    await service.list(boris, { sort: 'rating' });
    await service.list(boris, { sort: 'reviewScore' });
    await service.list(boris, { sort: 'durationSec' });
    assert.deepEqual(calls.filters.map((filter) => filter.sort), [undefined, undefined, 'durationSec']);
  });
});

describe('CallService.get', () => {
  it('gives the call with its recording, transcription and their latest runs', async () => {
    const { calls, service } = setup();
    const call = await service.get(anna, 'c1');
    assert.equal(call.userName, 'Анна');
    assert.deepEqual(call.recording, { name: 'f1.wav', sizeBytes: 100 });
    assert.deepEqual(call.transcription, {
      createdAt: '2026-11-04T00:00:00.000Z',
      file: { name: 'f2.wav', sizeBytes: 100 },
      lines: [
        { start: 0.4, speaker: null, text: 'Здравствуйте!' },
        { start: 2.1, speaker: null, text: 'Компания «Окна Плюс».' },
      ],
    });
    assert.equal(call.transcriptionTask, null);
    assert.equal(call.analysis, null);
    assert.equal(call.analysisTask, null);
    assert.equal(call.review, null);

    calls.transcription = null;
    const task = providerTask({});
    calls.tasks = { TRANSCRIPTION: task, ANALYSIS: providerTask({ type: 'ANALYSIS', status: 'RUNNING', error: null }) };
    const next = await service.get(anna, 'c1');
    assert.equal(next.transcription, null);
    assert.deepEqual(next.transcriptionTask, {
      status: 'FAILED',
      error: 'Whisper crashed',
      createdAt: task.createdAt,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
    });
    assert.equal(next.analysisTask?.status, 'RUNNING');
  });

  it('gives the whole text as one line when the transcription has no phrases', async () => {
    const { calls, service } = setup();
    calls.document = { text: ' Только текст. ' };
    assert.deepEqual((await service.get(anna, 'c1')).transcription?.lines, [{ start: null, speaker: null, text: 'Только текст.' }]);
    calls.document = {};
    assert.deepEqual((await service.get(anna, 'c1')).transcription?.lines, []);
  });

  it('tells who says each phrase of a stereo recording, and nothing when it is unknown', async () => {
    const { calls, service } = setup();
    calls.document = {
      utterances: [
        { text: 'Алло.', start: 0.2, end: 0.8, channel: 'left', role: 'client' },
        { text: 'Добрый день!', start: 0.5, end: 1.4, channel: 'right', role: 'employee' },
        { text: 'Эхо.', start: 2, end: 2.5, channel: 'mono', role: 'unknown' },
        { text: 'Кто-то.', start: 3, end: 3.5, role: 'boss' },
      ],
    };
    const lines = (await service.get(anna, 'c1')).transcription?.lines;
    assert.deepEqual(
      lines?.map(({ speaker, text }) => [speaker, text]),
      [
        ['client', 'Алло.'],
        ['employee', 'Добрый день!'],
        [null, 'Эхо.'],
        [null, 'Кто-то.'],
      ],
    );
  });

  it('gives the analysis with the name of its prompt and a comment for every score', async () => {
    const { calls, service } = setup();
    calls.analysis = {
      id: 'a1',
      callId: 'c1',
      promptId: 'p1',
      scores: [{ category: 'Приветствие', score: 10, comment: 'Поздоровалась' }, { category: 'Завершение', score: 4 }],
      rating: 0.7,
      summary: 'Клиента записали на замер.',
      createdAt: '2026-11-05T00:00:00.000Z',
    };
    assert.deepEqual((await service.get(anna, 'c1')).analysis, {
      rating: 0.7,
      scores: [
        { category: 'Приветствие', score: 10, comment: 'Поздоровалась' },
        { category: 'Завершение', score: 4, comment: '' },
      ],
      summary: 'Клиента записали на замер.',
      promptName: 'Продажи',
      createdAt: '2026-11-05T00:00:00.000Z',
    });

    calls.analysis = { ...calls.analysis, promptId: null };
    assert.equal((await service.get(anna, 'c1')).analysis?.promptName, null);
  });

  it('gives who reviewed the call and when', async () => {
    const { calls, service } = setup();
    calls.calls[0]!.status = { value: 'REVIEWED', reviewerId: 'u2', reviewedAt: '2026-11-06T00:00:00.000Z' };
    assert.deepEqual((await service.get(anna, 'c1')).review, { reviewerName: 'Борис', reviewedAt: '2026-11-06T00:00:00.000Z' });

    calls.calls[0]!.status = { value: 'REVIEWED', reviewerId: null, reviewedAt: '2026-11-06T00:00:00.000Z' };
    assert.deepEqual((await service.get(anna, 'c1')).review, { reviewerName: null, reviewedAt: '2026-11-06T00:00:00.000Z' });
  });
});

describe('CallService requests', () => {
  it('only asks the modules, which create the tasks themselves', async () => {
    const { transcription, analysis, service } = setup();
    await service.requestTranscription(anna, 'c1');
    await service.requestAnalysis(anna, 'c2');
    assert.deepEqual(transcription.requested, ['c1']);
    assert.deepEqual(analysis.requested, ['c2']);
  });

  it('an analysis uses the chosen prompt; admins choose published ones, only the system admin a draft', async () => {
    const { analysis, service } = setup();
    const root: User = { ...anna, role: 'SYSTEM_ADMIN' };
    await service.requestAnalysis(anna, 'c2', {});
    await service.requestAnalysis(anna, 'c2', { promptId: 'p1' });
    await service.requestAnalysis(root, 'c2', { promptId: 'p2' });
    assert.deepEqual(analysis.options, [undefined, { prompt_id: 'p1' }, { prompt_id: 'p2' }]);
    await assert.rejects(service.requestAnalysis(anna, 'c2', { promptId: 'p2' }), isHttpError(403));
    await assert.rejects(service.requestAnalysis(anna, 'c2', { promptId: 'p9' }), isHttpError(400));
    await assert.rejects(service.requestAnalysis(anna, 'c2', { promptId: 5 }), isHttpError(400));
    assert.equal(analysis.options.length, 3);
  });

  it('passes on why a module refused', async () => {
    const { analysis, service } = setup();
    analysis.failure = new HttpError(409, 'У звонка c1 нет транскрибации для анализа');
    await assert.rejects(service.requestAnalysis(anna, 'c1'), isHttpError(409));
  });

  it('refuses to download a transcription the call does not have', async () => {
    const { calls, service } = setup();
    calls.transcription = null;
    await assert.rejects(service.downloadTranscription(anna, 'c1'), isHttpError(404));
  });
});

describe('CallService.setStatus', () => {
  it('lets an admin mark a call reviewed, as its reviewer, and unreviewed again', async () => {
    const { calls, service } = setup();
    await service.setStatus(anna, 'c1', 'REVIEWED');
    await service.setStatus(anna, 'c1', 'UNREVIEWED');
    assert.deepEqual(calls.statuses, ['c1: REVIEWED by u1', 'c1: UNREVIEWED']);
  });

  it('lets the system admin review too', async () => {
    const { calls, service } = setup();
    await service.setStatus({ ...boris, role: 'SYSTEM_ADMIN' }, 'c1', 'REVIEWED');
    assert.deepEqual(calls.statuses, ['c1: REVIEWED by u2']);
  });

  it('refuses an employee, and an unknown status', async () => {
    const { calls, service } = setup();
    await assert.rejects(service.setStatus(boris, 'c1', 'REVIEWED'), isHttpError(403));
    await assert.rejects(service.setStatus(anna, 'c1', 'DONE' as CallStatus), isHttpError(400));
    assert.deepEqual(calls.statuses, []);
  });
});

describe('an employee and their calls', () => {
  // Борис (u2) is an employee: he has c2; c1 is Анна's.
  it('sees only their own calls, whatever the filter asks', async () => {
    const { calls, service } = setup();
    await service.list(boris, { userId: 'u1' });
    assert.equal(calls.filters[0]?.userId, 'u2');
  });

  it('gets "not found" for another one\'s call', async () => {
    const { service } = setup();
    await assert.rejects(service.get(boris, 'c1'), isHttpError(404));
    await assert.rejects(service.downloadRecording(boris, 'c1'), isHttpError(404));
    assert.equal((await service.get(boris, 'c2')).id, 'c2');
  });

  it('sees no rating, description, transcription or analysis of their own call, and can\'t ask for them', async () => {
    const { calls, transcription, analysis, service } = setup();
    Object.assign(calls.calls[1]!, { rating: 0.7, description: 'Заметка администраторов' });
    calls.analysis = {
      id: 'a1', callId: 'c2', promptId: null, scores: [], rating: 0.7, summary: 'Итог', createdAt: '2026-11-05T00:00:00.000Z',
    };
    calls.tasks = { TRANSCRIPTION: providerTask({ callId: 'c2', status: 'SUCCEEDED', error: null }) };

    const [own] = (await service.list(boris)).calls;
    assert.equal(own?.rating, null);
    assert.equal(own?.description, null);
    const details = await service.get(boris, 'c2');
    assert.deepEqual(
      [details.rating, details.description, details.transcription, details.transcriptionTask, details.analysis, details.analysisTask],
      [null, null, null, null, null, null],
    );

    const forbidden = isHttpError(403);
    await assert.rejects(service.downloadTranscription(boris, 'c2'), forbidden);
    await assert.rejects(service.requestTranscription(boris, 'c2'), forbidden);
    await assert.rejects(service.requestAnalysis(boris, 'c2'), forbidden);
    assert.deepEqual([transcription.requested, analysis.requested], [[], []]);
  });
});

describe('CallService.setStatuses', () => {
  it('gives many calls one status in one request, with the admin as the reviewer', async () => {
    const { calls, service } = setup();
    assert.equal(await service.setStatuses(anna, { ids: ['c1', 'c2'], status: 'REVIEWED' }), 2);
    assert.equal(await service.setStatuses(anna, { ids: ['c3'], status: 'UNREVIEWED' }), 1);
    assert.deepEqual(calls.batches, ['c1,c2: REVIEWED by u1', 'c3: UNREVIEWED']);
  });

  it('refuses an employee, no calls, too many, or an unknown status', async () => {
    const { calls, service } = setup();
    await assert.rejects(service.setStatuses(boris, { ids: ['c2'], status: 'REVIEWED' }), isHttpError(403));
    const many = Array.from({ length: 1001 }, (_, i) => `c${i}`);
    for (const input of [{ ids: [], status: 'REVIEWED' }, { ids: many, status: 'REVIEWED' }, { ids: 'c1', status: 'REVIEWED' }, { ids: ['c1'], status: 'DONE' }]) {
      await assert.rejects(service.setStatuses(anna, input), isHttpError(400));
    }
    assert.deepEqual(calls.batches, []);
  });
});

describe('who reviews a call, and the admins\u2019 score', () => {
  it('admins filter by reviewer and see who has taken a call and its score', async () => {
    const { calls, service } = setup();
    Object.assign(calls.calls[0]!, { reviewerId: 'u1', reviewScore: 8 });
    const { calls: list } = await service.list(anna, { reviewerId: 'none' });
    assert.equal(calls.filters[0]?.reviewerId, 'none');
    assert.deepEqual(list.find((call) => call.id === 'c1')?.reviewer, { id: 'u1', name: 'Анна' });
    assert.equal(list.find((call) => call.id === 'c1')?.reviewScore, 8);
  });

  it('an employee doesn\'t see whether their call is reviewed, and can\'t filter by it', async () => {
    const { calls, service } = setup();
    calls.calls[1]!.status = { value: 'REVIEWED', reviewerId: 'u1', reviewedAt: '2026-11-04T00:00:00.000Z' };
    const [own] = (await service.list(boris, { status: 'REVIEWED' })).calls;
    assert.equal(calls.filters[0]?.status, undefined);
    assert.equal(own?.status, null);
    const details = await service.get(boris, 'c2');
    assert.equal(details.status, null);
    assert.equal(details.review, null);
    // An admin sees both, and filters by status.
    await service.list(anna, { status: 'REVIEWED' });
    assert.equal(calls.filters[1]?.status, 'REVIEWED');
    assert.equal((await service.get(anna, 'c2')).review?.reviewerName, 'Анна');
  });

  it('an employee sees neither, and can\'t filter by reviewer', async () => {
    const { calls, service } = setup();
    Object.assign(calls.calls[1]!, { reviewerId: 'u1', reviewScore: 8 });
    const [own] = (await service.list(boris, { reviewerId: 'u1' })).calls;
    assert.equal(calls.filters[0]?.reviewerId, undefined);
    assert.equal(own?.reviewer, null);
    assert.equal(own?.reviewScore, null);
    const details = await service.get(boris, 'c2');
    assert.equal(details.reviewer, null);
    assert.equal(details.reviewScore, null);
  });

  it('an admin takes free calls and their own, and skips ones taken by someone else', async () => {
    const { calls, service } = setup();
    calls.calls[2]!.reviewerId = 'u9';
    assert.deepEqual(await service.setReviewer(anna, { ids: ['c1', 'c2', 'c3'], action: 'take' }), { updated: 2, skipped: 1 });
    assert.deepEqual(calls.calls.map((call) => call.reviewerId), ['u1', 'u1', 'u9']);
  });

  it('an admin gives back only their own calls', async () => {
    const { calls, service } = setup();
    calls.calls[0]!.reviewerId = 'u1';
    calls.calls[1]!.reviewerId = 'u9';
    assert.deepEqual(await service.setReviewer(anna, { ids: ['c1', 'c2'], action: 'release' }), { updated: 1, skipped: 1 });
    assert.deepEqual(calls.calls.map((call) => call.reviewerId), [null, 'u9', null]);
  });

  it('refuses an employee, no calls or an unknown action', async () => {
    const { calls, service } = setup();
    await assert.rejects(service.setReviewer(boris, { ids: ['c2'], action: 'take' }), isHttpError(403));
    await assert.rejects(service.setReviewer(anna, { ids: [], action: 'take' }), isHttpError(400));
    await assert.rejects(service.setReviewer(anna, { ids: ['c1'], action: 'give' }), isHttpError(400));
    assert.deepEqual(calls.assigned, []);
  });

  it('any admin scores a call from 0 to 10 or clears the score; an employee can\'t', async () => {
    const { calls, service } = setup();
    await service.setReviewScore(anna, 'c1', { score: 0 });
    await service.setReviewScore(anna, 'c1', { score: 10 });
    await service.setReviewScore(anna, 'c1', { score: null });
    assert.deepEqual(calls.scores, ['c1: 0', 'c1: 10', 'c1: null']);
    for (const score of [11, -1, 7.5, '8', undefined]) {
      await assert.rejects(service.setReviewScore(anna, 'c1', { score }), isHttpError(400), String(score));
    }
    await assert.rejects(service.setReviewScore(boris, 'c2', { score: 5 }), isHttpError(403));
  });
});

describe('CallService.create', () => {
  const recording: RawBody = { body: new Blob(['RIFF']).stream(), contentType: 'audio/wav' };

  it('lets an admin upload a call, sending on only the filled fields', async () => {
    const { calls, service } = setup();
    const query = { userId: 'u2', clientPhone: '+79001234567', direction: 'INCOMING', startedAt: '2026-11-29T07:15:00.000Z', name: 'call.wav', extra: 'x', durationSec: '105', empty: '' };
    const call = await service.create(anna, query as NewCallQuery, recording);
    assert.deepEqual(calls.uploads, [
      {
        // No durationSec: data_provider reads the length from the recording.
        query: { userId: 'u2', clientPhone: '+79001234567', direction: 'INCOMING', startedAt: '2026-11-29T07:15:00.000Z', name: 'call.wav' },
        contentType: 'audio/wav',
      },
    ]);
    assert.equal(call.id, 'c9');
    assert.equal(call.userName, 'Борис');
  });

  it('refuses an employee', async () => {
    const { calls, service } = setup();
    await assert.rejects(service.create(boris, { userId: 'u2' }, recording), isHttpError(403));
    assert.deepEqual(calls.uploads, []);
  });
});

describe('CallService.delete', () => {
  const root: User = { id: 'u0', name: 'Root', email: 'root@example.com', role: 'SYSTEM_ADMIN' };

  it('only the system admin deletes a call', async () => {
    const { calls, service } = setup();
    await service.delete(root, 'c1');
    assert.deepEqual(calls.deleted, ['c1']);
    await assert.rejects(service.delete(anna, 'c2'), isHttpError(403));
    await assert.rejects(service.delete(boris, 'c2'), isHttpError(403));
    await assert.rejects(service.delete(root, 'busy'), isHttpError(409));
    assert.deepEqual(calls.deleted, ['c1']);
  });

  it('deletes many, skipping the calls being processed or already gone', async () => {
    const { calls, service } = setup();
    assert.deepEqual(await service.deleteMany(root, { ids: ['c1', 'busy', 'c2', 'gone', 'c1'] }), { deleted: 2, skipped: 2 });
    assert.deepEqual(calls.deleted, ['c1', 'c2']);
    // Anything else stops it: it is not about one call.
    await assert.rejects(service.deleteMany(root, { ids: ['c3', 'broken', 'c4'] }), isHttpError(502));
    assert.deepEqual(calls.deleted, ['c1', 'c2', 'c3']);
    await assert.rejects(service.deleteMany(root, { ids: [] }), isHttpError(400));
    await assert.rejects(service.deleteMany(anna, { ids: ['c1'] }), isHttpError(403));
  });
});

describe('CallService.setDescription', () => {
  it('any admin writes or clears the description; an employee can\'t', async () => {
    const { calls, service } = setup();
    await service.setDescription(anna, 'c1', { description: 'Клиент просил перезвонить' });
    await service.setDescription(anna, 'c1', { description: null });
    assert.deepEqual(calls.descriptions, ['c1: Клиент просил перезвонить', 'c1: null']);
    await assert.rejects(service.setDescription(anna, 'c1', { description: 5 }), isHttpError(400));
    await assert.rejects(service.setDescription(boris, 'c2', { description: 'x' }), isHttpError(403));
  });
});
