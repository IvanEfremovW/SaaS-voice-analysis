import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { handleCallRequest } from '#app/modules/data/call/api.ts';
import { CallError } from '#app/modules/data/call/entity.ts';
import { CallService, callService } from '#app/modules/data/call/service.ts';
import type { UpdateStatusInput } from '#app/modules/data/status/entity.ts';
import { StatusRepository } from '#app/modules/data/status/repository.ts';
import { StatusService } from '#app/modules/data/status/service.ts';

class FakeStatuses extends StatusService {
  calls: [string[], UpdateStatusInput][] = [];
  constructor() {
    super({} as StatusRepository);
  }
  override async updateForCalls(callIds: string[], input: UpdateStatusInput): Promise<number> {
    this.calls.push([callIds, input]);
    return callIds.length;
  }
}

const isCallError = (status: number) => (err: unknown) => err instanceof CallError && err.status === status;

describe('changing the status of many calls', () => {
  it('passes the ids once each, with the status, to one write', async () => {
    const statuses = new FakeStatuses();
    const service = new CallService({} as never, {} as never, statuses, {} as never, {} as never);
    const updated = await service.updateStatuses({ ids: ['c1', 'c2', 'c1'], value: 'REVIEWED', reviewerId: 'admin1' });
    assert.equal(updated, 2);
    assert.deepEqual(statuses.calls, [[['c1', 'c2'], { value: 'REVIEWED', reviewerId: 'admin1' }]]);
  });

  it('refuses no ids, too many, or ids that are not strings', async () => {
    const service = new CallService({} as never, {} as never, new FakeStatuses(), {} as never, {} as never);
    const many = Array.from({ length: 1001 }, (_, i) => `c${i}`);
    for (const ids of [[], many, [''], [5], 'c1']) {
      await assert.rejects(service.updateStatuses({ ids, value: 'UNREVIEWED' } as never), isCallError(400), JSON.stringify(ids).slice(0, 30));
    }
  });

  it('writes the statuses of exactly these calls in one updateMany', async () => {
    const queries: unknown[] = [];
    const db = { status: { updateMany: async (args: unknown) => (queries.push(args), { count: 2 }) } } as unknown as DatabaseClient;
    const reviewedAt = new Date('2026-11-01T10:00:00Z');
    const count = await new StatusRepository(db).updateForCalls(['c1', 'c2'], { value: 'REVIEWED', reviewerId: 'a1', reviewedAt });
    assert.equal(count, 2);
    assert.deepEqual(queries, [
      {
        where: { call: { is: { id: { in: ['c1', 'c2'] } } } },
        data: { value: 'REVIEWED', reviewer_id: 'a1', reviewed_at: reviewedAt },
      },
    ]);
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

describe('PATCH /calls/status', () => {
  it('is not taken for PATCH /calls/:id', async () => {
    const many = mock.method(callService, 'updateStatuses', async () => 2);
    const one = mock.method(callService, 'update', async () => ({}) as never);
    const body = { ids: ['c1', 'c2'], value: 'UNREVIEWED' };
    const res = await fetch(`${base}/calls/status`, { method: 'PATCH', body: JSON.stringify(body) });
    assert.deepEqual(await res.json(), { updated: 2 });
    assert.deepEqual(many.mock.calls[0]?.arguments, [body]);
    assert.equal(one.mock.callCount(), 0);
  });
});
