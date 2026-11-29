import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it, mock } from 'node:test';
import { HttpError } from '#backend/infrastructure/http.ts';
import { handleCallRequest } from '#backend/modules/call/api.ts';
import type { Call } from '#backend/modules/call/entity.ts';
import { callService } from '#backend/modules/call/service.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { authService } from '#backend/modules/auth/service.ts';

let base: string;
let server: http.Server;
let handled: boolean;

before(async () => {
  server = http.createServer(async (req, res) => {
    handled = await handleCallRequest(req, res);
    if (!handled) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
const anna: User = { id: 'u1', name: 'Анна', email: 'anna@example.com', role: 'ADMIN' };
beforeEach(() => mock.method(authService, 'current', async () => anna));
afterEach(() => mock.restoreAll());

describe('call routes', () => {
  it('GET /api/calls passes the filled query fields on and answers with the page', async () => {
    const list = mock.method(callService, 'list', async () => ({ calls: [{ id: 'c1' } as Call], total: 120 }));
    const res = await fetch(`${base}/api/calls?userId=u1&direction=&sort=durationSec&order=asc&offset=50&limit=50`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { calls: [{ id: 'c1' }], total: 120 });
    assert.deepEqual(list.mock.calls[0]?.arguments, [anna, { userId: 'u1', sort: 'durationSec', order: 'asc', offset: '50', limit: '50' }]);
  });

  it('answers with the status of an HttpError', async () => {
    mock.method(callService, 'get', async () => Promise.reject(new HttpError(404, 'Call c9 not found')));
    const res = await fetch(`${base}/api/calls/c9`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error, 'Call c9 not found');
  });

  it('hides the details of unexpected errors', async () => {
    mock.method(console, 'error', () => {});
    mock.method(callService, 'list', async () => Promise.reject(new Error('connect ECONNREFUSED')));
    const res = await fetch(`${base}/api/calls`);
    assert.equal(res.status, 500);
    assert.equal((await res.json()).error, 'Внутренняя ошибка сервера');
  });

  it('GET /api/calls/:id/recording streams the file with its name', async () => {
    const disposition = `attachment; filename="call.wav"`;
    mock.method(callService, 'downloadRecording', async () => {
      return new Response('RIFF', { headers: { 'Content-Type': 'audio/wav', 'Content-Disposition': disposition } });
    });
    const res = await fetch(`${base}/api/calls/c1/recording`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'audio/wav');
    assert.equal(res.headers.get('content-disposition'), disposition);
    assert.equal(await res.text(), 'RIFF');
  });

  it('POST /api/calls/:id/transcription asks for a new transcription', async () => {
    const request = mock.method(callService, 'requestTranscription', async () => {});
    const res = await fetch(`${base}/api/calls/c1/transcription`, { method: 'POST' });
    assert.equal(res.status, 204);
    assert.deepEqual(request.mock.calls[0]?.arguments, [anna, 'c1']);
  });

  it('POST /api/calls/:id/analysis asks for a new analysis', async () => {
    const request = mock.method(callService, 'requestAnalysis', async () => {});
    const res = await fetch(`${base}/api/calls/c1/analysis`, { method: 'POST' });
    assert.equal(res.status, 204);
    assert.deepEqual(request.mock.calls[0]?.arguments, [anna, 'c1', {}]);
    const body = { promptId: 'p2' };
    await fetch(`${base}/api/calls/c1/analysis`, { method: 'POST', body: JSON.stringify(body) });
    assert.deepEqual(request.mock.calls[1]?.arguments, [anna, 'c1', body]);
  });

  it('PATCH /api/calls/:id/status changes the status as the current user', async () => {
    const setStatus = mock.method(callService, 'setStatus', async () => {});
    const res = await fetch(`${base}/api/calls/c1/status`, { method: 'PATCH', body: JSON.stringify({ status: 'REVIEWED' }) });
    assert.equal(res.status, 204);
    assert.deepEqual(setStatus.mock.calls[0]?.arguments, [anna, 'c1', 'REVIEWED']);

    const broken = await fetch(`${base}/api/calls/c1/status`, { method: 'PATCH', body: '{oops' });
    assert.equal(broken.status, 400);
  });

  it('PATCH /api/calls/status changes many calls as the current user', async () => {
    const setStatuses = mock.method(callService, 'setStatuses', async () => 2);
    const body = { ids: ['c1', 'c2'], status: 'REVIEWED' };
    const res = await fetch(`${base}/api/calls/status`, { method: 'PATCH', body: JSON.stringify(body) });
    assert.deepEqual(await res.json(), { updated: 2 });
    assert.deepEqual(setStatuses.mock.calls[0]?.arguments, [anna, body]);
  });

  it('PATCH /api/calls/reviewer and /api/calls/:id/score act as the current user', async () => {
    const setReviewer = mock.method(callService, 'setReviewer', async () => ({ updated: 1, skipped: 1 }));
    const setScore = mock.method(callService, 'setReviewScore', async () => {});
    const take = { ids: ['c1', 'c2'], action: 'take' };
    const res = await fetch(`${base}/api/calls/reviewer`, { method: 'PATCH', body: JSON.stringify(take) });
    assert.deepEqual(await res.json(), { updated: 1, skipped: 1 });
    assert.deepEqual(setReviewer.mock.calls[0]?.arguments, [anna, take]);

    const scored = await fetch(`${base}/api/calls/c1/score`, { method: 'PATCH', body: JSON.stringify({ score: 7 }) });
    assert.equal(scored.status, 204);
    assert.deepEqual(setScore.mock.calls[0]?.arguments, [anna, 'c1', { score: 7 }]);

    const setDescription = mock.method(callService, 'setDescription', async () => {});
    const body = { description: 'Заметка' };
    const described = await fetch(`${base}/api/calls/c1/description`, { method: 'PATCH', body: JSON.stringify(body) });
    assert.equal(described.status, 204);
    assert.deepEqual(setDescription.mock.calls[0]?.arguments, [anna, 'c1', body]);
  });

  it('POST /api/calls streams the recording on, with the fields from the URL', async () => {
    let received: { query: unknown; body: string; contentType: string } | undefined;
    mock.method(callService, 'create', async (_: unknown, query: unknown, recording: { body: BodyInit; contentType: string }) => {
      received = { query, body: await new Response(recording.body).text(), contentType: recording.contentType };
      return { id: 'c9' } as Call;
    });
    const res = await fetch(`${base}/api/calls?userId=u2&name=call.wav`, {
      method: 'POST',
      body: 'RIFFdata',
      headers: { 'Content-Type': 'audio/wav' },
    });
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), { call: { id: 'c9' } });
    assert.deepEqual(received, { query: { userId: 'u2', name: 'call.wav' }, body: 'RIFFdata', contentType: 'audio/wav' });
  });

  it('DELETE /api/calls/:id and /api/calls delete as the current user', async () => {
    const remove = mock.method(callService, 'delete', async () => {});
    const removeMany = mock.method(callService, 'deleteMany', async () => ({ deleted: 1, skipped: 1 }));

    const one = await fetch(`${base}/api/calls/c1`, { method: 'DELETE' });
    assert.equal(one.status, 204);
    assert.deepEqual(remove.mock.calls[0]?.arguments, [anna, 'c1']);

    const body = { ids: ['c1', 'c2'] };
    const many = await fetch(`${base}/api/calls`, { method: 'DELETE', body: JSON.stringify(body) });
    assert.deepEqual(await many.json(), { deleted: 1, skipped: 1 });
    assert.deepEqual(removeMany.mock.calls[0]?.arguments, [anna, body]);
  });

  it('leaves other routes to the caller', async () => {
    await fetch(`${base}/api/users`);
    assert.equal(handled, false);
  });
});
