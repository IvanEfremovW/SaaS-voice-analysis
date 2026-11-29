import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { CallError } from '#app/modules/data/call/entity.ts';
import { CallRepository } from '#app/modules/data/call/repository.ts';

const row = {
  id: 'c1',
  user_id: 'u1',
  client_phone: '+79001234567',
  direction: 'INCOMING',
  started_at: new Date('2026-11-01T06:00:00Z'),
  duration_sec: 95,
  file_id: 'f1',
  status_id: 's1',
  created_at: new Date('2026-11-01T10:00:00Z'),
  updated_at: new Date('2026-11-01T10:00:00Z'),
  status: {
    id: 's1',
    value: 'UNREVIEWED',
    reviewer_id: null,
    reviewed_at: null,
    created_at: new Date('2026-11-01T10:00:00Z'),
    updated_at: new Date('2026-11-01T10:00:00Z'),
  },
  analysis: { rating: 0.9 },
};

const metadata = {
  userId: 'u1',
  clientPhone: '+79001234567',
  direction: 'INCOMING' as const,
  startedAt: '2026-11-01T09:00:00+03:00',
  durationSec: 95,
};

type Fn = (...args: unknown[]) => Promise<unknown>;
const prismaError = (code: string) => Object.assign(new Error(code), { code });
const fakeDb = (call: Record<string, Fn>, status: Record<string, Fn> = {}) =>
  ({ call, status }) as unknown as DatabaseClient;
const isCallError = (status: number) => (err: unknown) => err instanceof CallError && err.status === status;

describe('CallRepository', () => {
  it('maps a row with its status and rating to a Call', async () => {
    const repo = new CallRepository(fakeDb({ findUnique: async () => row }));
    const call = await repo.findById('c1');
    assert.equal(call?.startedAt, '2026-11-01T06:00:00.000Z');
    assert.equal(call?.fileId, 'f1');
    assert.deepEqual(call?.status, {
      id: 's1',
      value: 'UNREVIEWED',
      reviewerId: null,
      reviewedAt: null,
      createdAt: '2026-11-01T10:00:00.000Z',
      updatedAt: '2026-11-01T10:00:00.000Z',
    });
    assert.equal(call?.rating, 0.9);
  });

  it('has no rating while the call has no analysis', async () => {
    const repo = new CallRepository(fakeDb({ findUnique: async () => ({ ...row, analysis: null }) }));
    assert.equal((await repo.findById('c1'))?.rating, null);
  });

  it('creates the call with a new UNREVIEWED status in one write', async () => {
    let args: { data: Record<string, unknown> } | undefined;
    const repo = new CallRepository(
      fakeDb({
        create: async (a) => {
          args = a as typeof args;
          return row;
        },
      }),
    );
    await repo.create(metadata, 'f1');
    assert.deepEqual(args?.data.status, { create: { value: 'UNREVIEWED' } });
    assert.deepEqual(args?.data.file, { connect: { id: 'f1' } });
    assert.deepEqual(args?.data.user, { connect: { id: 'u1' } });
  });

  it('reports a missing user as 400 and a recording used twice as 409', async () => {
    const missingUser = new CallRepository(fakeDb({ create: async () => Promise.reject(prismaError('P2025')) }));
    await assert.rejects(missingUser.create(metadata, 'f1'), isCallError(400));

    const taken = new CallRepository(fakeDb({ create: async () => Promise.reject(prismaError('P2002')) }));
    await assert.rejects(taken.create(metadata, 'f1'), isCallError(409));
  });

  it('returns null when updating a missing call, 400 when the new user is missing', async () => {
    const missingCall = new CallRepository(
      fakeDb({ update: async () => Promise.reject(prismaError('P2025')), findUnique: async () => null }),
    );
    assert.equal(await missingCall.update('nope', { durationSec: 1 }), null);

    const missingUser = new CallRepository(
      fakeDb({ update: async () => Promise.reject(prismaError('P2025')), findUnique: async () => row }),
    );
    await assert.rejects(missingUser.update('c1', { userId: 'nope' }), isCallError(400));
  });

  it('deletes the status together with the call', async () => {
    const deleted: string[] = [];
    const repo = new CallRepository(
      fakeDb(
        { delete: async () => row },
        {
          delete: async (a) => {
            deleted.push((a as { where: { id: string } }).where.id);
            return {};
          },
        },
      ),
    );
    assert.equal(await repo.delete('c1'), true);
    assert.deepEqual(deleted, ['s1']);
  });

  it('builds the list filter from userId, status, direction and the period, and pages in the database', async () => {
    let query: { where?: unknown; skip?: number; take?: number; orderBy?: unknown } = {};
    const repo = new CallRepository(
      fakeDb({
        count: async () => 120,
        findMany: async (a) => {
          query = a as typeof query;
          return [row];
        },
      }),
    );
    const page = await repo.list({
      userId: 'u1', status: 'REVIEWED', direction: 'OUTGOING', from: '2026-11-01T00:00:00Z', offset: 50, limit: 50,
    });
    assert.deepEqual(query.where, {
      user_id: 'u1',
      status: { value: 'REVIEWED' },
      direction: 'OUTGOING',
      started_at: { gte: new Date('2026-11-01T00:00:00Z') },
    });
    assert.deepEqual([query.skip, query.take], [50, 50]);
    assert.deepEqual(query.orderBy, [{ started_at: 'desc' }, { started_at: 'desc' }, { id: 'asc' }]);
    assert.equal(page.total, 120);
    assert.equal(page.calls[0]?.id, 'c1');
  });

  it('sorts by each column, the employee by name, a missing score last', async () => {
    const orders: unknown[] = [];
    const repo = new CallRepository(
      fakeDb({ count: async () => 0, findMany: async (a) => (orders.push((a as { orderBy: unknown[] }).orderBy[0]), []) }),
    );
    for (const sort of ['userName', 'clientPhone', 'durationSec', 'reviewScore'] as const) {
      await repo.list({ sort, order: 'asc', offset: 0, limit: 50 });
    }
    assert.deepEqual(orders, [
      { user: { name: 'asc' } },
      { client_phone: 'asc' },
      { duration_sec: 'asc' },
      { review_score: { sort: 'asc', nulls: 'last' } },
    ]);
  });

  it('by rating, cuts one page from the rated calls and then the unrated ones', async () => {
    // 3 rated calls (r1..r3) and 2 unrated (u1, u2); pages of 2.
    const rated = ['r1', 'r2', 'r3'];
    const unrated = ['u1', 'u2'];
    const repo = new CallRepository(
      fakeDb({
        count: async (a) => ((a as { where: { analysis?: unknown } }).where.analysis ? rated.length : rated.length + unrated.length),
        findMany: async (a) => {
          const { where, skip, take } = a as { where: { analysis: { is?: null; isNot?: null } }; skip: number; take: number };
          const ids = 'isNot' in where.analysis ? rated : unrated;
          return ids.slice(skip, skip + take).map((id) => ({ ...row, id }));
        },
      }),
    );
    const page = async (offset: number) => (await repo.list({ sort: 'rating', offset, limit: 2 })).calls.map((call) => call.id);
    assert.deepEqual([await page(0), await page(2), await page(4)], [['r1', 'r2'], ['r3', 'u1'], ['u2']]);
    assert.equal((await repo.list({ sort: 'rating', offset: 0, limit: 2 })).total, 5);
  });
});
