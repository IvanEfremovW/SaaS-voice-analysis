import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import type { HttpError } from '#backend/infrastructure/http.ts';
import { TranscriptionApi } from '#backend/infrastructure/transcription.ts';

// A stand-in for the transcription API: c1 is accepted, c2 already has a task, c3 breaks it (FastAPI-style answers).
let base: string;
let server: http.Server;
const requests: string[] = [];

before(async () => {
  server = http.createServer((req, res) => {
    requests.push(`${req.method} ${req.url}`);
    const answer = (status: number, body: unknown) =>
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (req.url === '/api/v1/calls/c1/transcription') answer(202, { task_id: 't1', status: 'queued' });
    else if (req.url === '/api/v1/calls/c2/transcription') answer(409, { detail: 'Call c2 already has an unfinished task t0' });
    else answer(503, { detail: 'Очередь заданий недоступна' });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

describe('TranscriptionApi', () => {
  it('asks for a transcription of the call', async () => {
    await new TranscriptionApi(base).request('c1');
    assert.equal(requests.at(-1), 'POST /api/v1/calls/c1/transcription');
  });

  it('keeps the status and reason of a refusal', async () => {
    await assert.rejects(
      new TranscriptionApi(base).request('c2'),
      (err: HttpError) => err.status === 409 && err.message === 'Call c2 already has an unfinished task t0',
    );
  });

  it('turns a failure of the module, or no answer, into a 502', async () => {
    await assert.rejects(
      new TranscriptionApi(base).request('c3'),
      (err: HttpError) => err.status === 502 && err.message === 'Очередь заданий недоступна',
    );
    await assert.rejects(new TranscriptionApi('http://127.0.0.1:1').request('c1'), (err: HttpError) => err.status === 502);
  });
});
