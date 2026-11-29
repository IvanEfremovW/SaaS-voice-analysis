import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import { ProcessingModule } from '#backend/infrastructure/processing.ts';
import { CallClient } from '#backend/modules/call/client.ts';
import type { CallStatus } from '#backend/modules/call/entity.ts';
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
  override async list(filter: ProviderCallFilter): Promise<ProviderCall[]> {
    this.filters.push(filter);
    return this.calls;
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
  override async updateStatuses(callIds: string[], value: CallStatus, reviewerId?: string): Promise<number> {
    this.batches.push(`${callIds.join(',')}: ${value}${reviewerId ? ` by ${reviewerId}` : ''}`);
    return callIds.length;
  }
  override async updateStatus(callId: string, value: CallStatus, reviewerId?: string): Promise<void> {
    this.statuses.push(`${callId}: ${value}${reviewerId ? ` by ${reviewerId}` : ''}`);
  }
}

class FakePromptClient extends PromptClient {
  constructor() {
    super(dataProvider);
  }
  override async get(id: string): Promise<ProviderPrompt> {
    if (id !== 'p1') throw new HttpError(404, `Промт ${id} не найден`);
    return { id, name: 'Продажи', text: '', isDefault: true, categories: [], updatedAt: '2026-11-04T00:00:00.000Z' };
  }
}

class FakeModule extends ProcessingModule {
  requested: string[] = [];
  failure: HttpError | null = null;
  constructor(step: string) {
    super('http://module', step, 'Модуль');
  }
  override async request(callId: string): Promise<void> {
    if (this.failure) throw this.failure;
    this.requested.push(callId);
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
  override async list(): Promise<ProviderUser[]> {
    return users;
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
  it('adds the names of the employees, newest call first', async () => {
    const { calls, service } = setup();
    const list = await service.list(anna, { userId: 'u1', from: '2026-11-01T00:00:00.000Z' });

    assert.deepEqual(calls.filters, [{ userId: 'u1', status: undefined, from: '2026-11-01T00:00:00.000Z', to: undefined }]);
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
      rating: 0.5,
    });
  });

  it('filters by direction and sorts by the given column', async () => {
    const { service } = setup();
    const incoming = await service.list(anna, { direction: 'INCOMING', sort: 'durationSec', order: 'asc' });
    assert.deepEqual(
      incoming.map((call) => call.id),
      ['c3', 'c1'],
    );

    const byName = await service.list(anna, { sort: 'userName', order: 'desc' });
    assert.deepEqual(
      byName.map((call) => call.userName),
      ['Борис', 'Анна', '—'],
    );
  });

  it('sorts by rating with the calls without one last, whichever the order', async () => {
    const { service } = setup();
    assert.deepEqual((await service.list(anna, { sort: 'rating', order: 'desc' })).map((call) => call.id), ['c3', 'c1', 'c2']);
    assert.deepEqual((await service.list(anna, { sort: 'rating', order: 'asc' })).map((call) => call.id), ['c1', 'c3', 'c2']);
  });

  it('leaves the status filter to data_provider', async () => {
    const { calls, service } = setup();
    await service.list(anna, { status: 'REVIEWED' });
    assert.equal(calls.filters[0]?.status, 'REVIEWED');
  });

  it('refuses an unknown sort, order, direction or status, and sorting by direction or status', async () => {
    const { service } = setup();
    const invalid = [{ sort: 'fileId' }, { sort: 'direction' }, { sort: 'status' }, { order: 'up' }, { direction: 'SIDEWAYS' }, { status: 'DONE' }];
    for (const query of invalid) {
      await assert.rejects(service.list(anna, query as never), isHttpError(400));
    }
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
        { start: 0.4, text: 'Здравствуйте!' },
        { start: 2.1, text: 'Компания «Окна Плюс».' },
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
    assert.deepEqual((await service.get(anna, 'c1')).transcription?.lines, [{ start: null, text: 'Только текст.' }]);
    calls.document = {};
    assert.deepEqual((await service.get(anna, 'c1')).transcription?.lines, []);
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

  it('gets "not found" for another one\'s call, and can\'t work with it', async () => {
    const { transcription, service } = setup();
    const notFound = isHttpError(404);
    await assert.rejects(service.get(boris, 'c1'), notFound);
    await assert.rejects(service.downloadRecording(boris, 'c1'), notFound);
    await assert.rejects(service.downloadTranscription(boris, 'c1'), notFound);
    await assert.rejects(service.requestTranscription(boris, 'c1'), notFound);
    await assert.rejects(service.requestAnalysis(boris, 'c1'), notFound);
    assert.deepEqual(transcription.requested, []);

    assert.equal((await service.get(boris, 'c2')).id, 'c2');
    await service.requestTranscription(boris, 'c2');
    assert.deepEqual(transcription.requested, ['c2']);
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
