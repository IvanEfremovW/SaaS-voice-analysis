import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { handleCallRequest } from '#app/modules/data/call/api.ts';
import { CallError } from '#app/modules/data/call/entity.ts';
import type { AssignReviewerInput } from '#app/modules/data/call/entity.ts';
import { CallRepository } from '#app/modules/data/call/repository.ts';
import { CallService, callService } from '#app/modules/data/call/service.ts';

class FakeCalls extends CallRepository {
  assigned: AssignReviewerInput[] = [];
  constructor() {
    super({} as DatabaseClient);
  }
  override async assignReviewer(input: AssignReviewerInput): Promise<number> {
    this.assigned.push(input);
    return input.ids.length;
  }
}

const isCallError = (status: number) => (err: unknown) => err instanceof CallError && err.status === status;

describe('taking calls to review', () => {
  it('passes the ids once each, the reviewer and the condition to one write', async () => {
    const calls = new FakeCalls();
    const service = new CallService(calls, {} as never, {} as never, {} as never, {} as never);
    await service.assignReviewer({ ids: ['c1', 'c2', 'c1'], reviewerId: 'a1', onlyIfReviewerIn: [null, 'a1'] });
    await service.assignReviewer({ ids: ['c3'], reviewerId: null });
    assert.deepEqual(calls.assigned, [
      { ids: ['c1', 'c2'], reviewerId: 'a1', onlyIfReviewerIn: [null, 'a1'] },
      { ids: ['c3'], reviewerId: null },
    ]);
  });

  it('refuses bad ids, a bad reviewer or a bad condition', async () => {
    const service = new CallService(new FakeCalls(), {} as never, {} as never, {} as never, {} as never);
    const invalid = [
      { ids: [], reviewerId: 'a1' },
      { ids: ['c1'], reviewerId: '' },
      { ids: ['c1'], reviewerId: 5 },
      { ids: ['c1'], reviewerId: 'a1', onlyIfReviewerIn: 'a1' },
      { ids: ['c1'], reviewerId: 'a1', onlyIfReviewerIn: [''] },
    ];
    for (const input of invalid) {
      await assert.rejects(service.assignReviewer(input as never), isCallError(400), JSON.stringify(input));
    }
  });

  it('checks the current reviewer in the same updateMany that writes the new one', async () => {
    const queries: unknown[] = [];
    const db = { call: { updateMany: async (args: unknown) => (queries.push(args), { count: 1 }) } } as unknown as DatabaseClient;
    const repo = new CallRepository(db);
    assert.equal(await repo.assignReviewer({ ids: ['c1', 'c2'], reviewerId: 'a1', onlyIfReviewerIn: [null, 'a1'] }), 1);
    await repo.assignReviewer({ ids: ['c1'], reviewerId: null });
    assert.deepEqual(queries, [
      { where: { id: { in: ['c1', 'c2'] }, OR: [{ reviewer_id: null }, { reviewer_id: 'a1' }] }, data: { reviewer_id: 'a1' } },
      { where: { id: { in: ['c1'] } }, data: { reviewer_id: null } },
    ]);
  });

  it('answers 400 for a reviewer who does not exist', async () => {
    const db = { call: { updateMany: async () => Promise.reject(Object.assign(new Error('P2003'), { code: 'P2003' })) } };
    const repo = new CallRepository(db as unknown as DatabaseClient);
    await assert.rejects(repo.assignReviewer({ ids: ['c1'], reviewerId: 'nope' }), isCallError(400));
  });

  it('filters by reviewer, "none" meaning calls nobody has taken', async () => {
    const wheres: unknown[] = [];
    const db = {
      call: { count: async () => 0, findMany: async (args: { where: unknown }) => (wheres.push(args.where), []) },
    } as unknown as DatabaseClient;
    const repo = new CallRepository(db);
    await repo.list({ reviewerId: 'none', offset: 0, limit: 50 });
    await repo.list({ reviewerId: 'a1', offset: 0, limit: 50 });
    assert.deepEqual(wheres, [{ reviewer_id: null }, { reviewer_id: 'a1' }]);
  });
});

describe('the review score of the admins', () => {
  it('is a whole number from 0 to 10, or null to clear it', async () => {
    const changes: unknown[] = [];
    class Calls extends CallRepository {
      constructor() {
        super({} as DatabaseClient);
      }
      override async update(_: string, change: unknown) {
        changes.push(change);
        return {} as never;
      }
    }
    const service = new CallService(new Calls(), {} as never, {} as never, {} as never, {} as never);
    await service.update('c1', { reviewScore: 0 });
    await service.update('c1', { reviewScore: 10 });
    await service.update('c1', { reviewScore: null });
    assert.deepEqual(changes, [{ reviewScore: 0 }, { reviewScore: 10 }, { reviewScore: null }]);
    for (const reviewScore of [11, -1, 7.5, '8']) {
      await assert.rejects(service.update('c1', { reviewScore } as never), isCallError(400), String(reviewScore));
    }
  });

  it('a description is trimmed text; empty or null clears it; too long is refused', async () => {
    const changes: unknown[] = [];
    class Calls extends CallRepository {
      constructor() {
        super({} as DatabaseClient);
      }
      override async update(_: string, change: unknown) {
        changes.push(change);
        return {} as never;
      }
    }
    const service = new CallService(new Calls(), {} as never, {} as never, {} as never, {} as never);
    await service.update('c1', { description: '  Клиент просил перезвонить  ' });
    await service.update('c1', { description: '   ' });
    await service.update('c1', { description: null });
    assert.deepEqual(changes, [{ description: 'Клиент просил перезвонить' }, { description: null }, { description: null }]);
    await assert.rejects(service.update('c1', { description: 'x'.repeat(5001) }), isCallError(400));
    await assert.rejects(service.update('c1', { description: 5 } as never), isCallError(400));
  });

  it('is written to its column, null too', async () => {
    const updates: { data: unknown }[] = [];
    const row = { status: { created_at: new Date(), updated_at: new Date(), reviewed_at: null }, started_at: new Date(), created_at: new Date(), updated_at: new Date(), review_score: null };
    const db = { call: { update: async (args: { data: unknown }) => (updates.push(args), row) } } as unknown as DatabaseClient;
    await new CallRepository(db).update('c1', { reviewScore: null });
    assert.deepEqual(updates[0]?.data, { review_score: null });
  });
});

let base: string;
let server: http.Server;
before(async () => {
  server = http.createServer(async (req, res) => {
    if (!(await handleCallRequest(req, res))) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
afterEach(() => mock.restoreAll());

describe('reviewer routes', () => {
  it('PATCH /calls/reviewer is not taken for PATCH /calls/:id', async () => {
    const assign = mock.method(callService, 'assignReviewer', async () => 2);
    const one = mock.method(callService, 'update', async () => ({}) as never);
    const body = { ids: ['c1', 'c2'], reviewerId: 'a1', onlyIfReviewerIn: [null, 'a1'] };
    const res = await fetch(`${base}/calls/reviewer`, { method: 'PATCH', body: JSON.stringify(body) });
    assert.deepEqual(await res.json(), { updated: 2 });
    assert.deepEqual(assign.mock.calls[0]?.arguments, [body]);
    assert.equal(one.mock.callCount(), 0);
  });

  it('GET /calls passes the reviewer filter', async () => {
    const list = mock.method(callService, 'list', async () => []);
    await fetch(`${base}/calls?reviewerId=none`);
    assert.deepEqual(list.mock.calls[0]?.arguments, [{ reviewerId: 'none' }]);
  });
});
