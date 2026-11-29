import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { handleAnalysisRequest } from '#app/modules/data/analysis/api.ts';
import { AnalysisError } from '#app/modules/data/analysis/entity.ts';
import type { Analysis } from '#app/modules/data/analysis/entity.ts';
import { AnalysisRepository } from '#app/modules/data/analysis/repository.ts';
import { analysisService } from '#app/modules/data/analysis/service.ts';

const analysis: Analysis = {
  id: 'a1',
  callId: 'c1',
  transcriptionId: 'tr1',
  promptId: 'p1',
  scores: [{ category: 'Вежливость', score: 8 }],
  rating: 0.8,
  summary: 'Клиент получил ответ.',
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
};

let base: string;
let server: http.Server;
let handled: boolean;

before(async () => {
  server = http.createServer(async (req, res) => {
    handled = await handleAnalysisRequest(req, res);
    if (!handled) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
afterEach(() => mock.restoreAll());

describe('analysis routes', () => {
  it('POST /analyses creates an analysis (201)', async () => {
    const create = mock.method(analysisService, 'create', async () => analysis);
    const body = { callId: 'c1', scores: analysis.scores, summary: analysis.summary };
    const res = await fetch(`${base}/analyses`, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(res.status, 201);
    assert.deepEqual((await res.json()).analysis, analysis);
    assert.deepEqual(create.mock.calls[0]?.arguments, [body]);
  });

  it('GET /analyses passes the call, DELETE /analyses/:id the id', async () => {
    const list = mock.method(analysisService, 'list', async () => [analysis]);
    const remove = mock.method(analysisService, 'delete', async () => {});
    assert.deepEqual((await (await fetch(`${base}/analyses?callId=c1`)).json()).analyses, [analysis]);
    assert.equal((await fetch(`${base}/analyses/a1`, { method: 'DELETE' })).status, 204);
    assert.deepEqual(list.mock.calls[0]?.arguments, ['c1']);
    assert.deepEqual(remove.mock.calls[0]?.arguments, ['a1']);
  });

  it('answers with the status of an AnalysisError', async () => {
    mock.method(analysisService, 'get', async () => Promise.reject(new AnalysisError(404, 'Анализ nope не найден')));
    const res = await fetch(`${base}/analyses/nope`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error, 'Анализ nope не найден');
  });

  it('leaves other routes to the caller', async () => {
    await fetch(`${base}/prompts`);
    assert.equal(handled, false);
  });
});

describe('AnalysisRepository', () => {
  it('maps a row to an Analysis and answers 409 for a second analysis of a call', async () => {
    const row = {
      id: 'a1',
      call_id: 'c1',
      transcription_id: 'tr1',
      prompt_id: 'p1',
      scores: analysis.scores,
      rating: 0.8,
      summary: 'Клиент получил ответ.',
      created_at: new Date(analysis.createdAt),
      updated_at: new Date(analysis.updatedAt),
    };
    const db = {
      analysis: {
        findUnique: async () => row,
        create: async () => Promise.reject(Object.assign(new Error('P2002'), { code: 'P2002' })),
      },
    } as unknown as DatabaseClient;
    const repo = new AnalysisRepository(db);

    assert.deepEqual(await repo.findById('a1'), analysis);
    const { id, createdAt, updatedAt, ...fields } = analysis;
    await assert.rejects(repo.create(fields), (err) => err instanceof AnalysisError && err.status === 409);
  });
});
