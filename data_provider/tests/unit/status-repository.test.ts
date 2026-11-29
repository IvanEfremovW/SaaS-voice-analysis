import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { StatusError } from '#app/modules/data/status/entity.ts';
import { StatusRepository } from '#app/modules/data/status/repository.ts';

const row = {
  id: 's1',
  value: 'REVIEWED',
  reviewer_id: 'admin1',
  reviewed_at: new Date('2026-11-01T10:05:00Z'),
  created_at: new Date('2026-11-01T10:00:00Z'),
  updated_at: new Date('2026-11-01T10:05:00Z'),
};

const prismaError = (code: string) => Object.assign(new Error(code), { code });

const fakeDb = (status: Record<string, (...args: unknown[]) => Promise<unknown>>) =>
  ({ status }) as unknown as DatabaseClient;

const isStatusError = (status: number) => (err: unknown) => err instanceof StatusError && err.status === status;

describe('StatusRepository', () => {
  it('maps a row to a Status', async () => {
    const repo = new StatusRepository(fakeDb({ findUnique: async () => row }));
    assert.deepEqual(await repo.findById('s1'), {
      id: 's1',
      value: 'REVIEWED',
      reviewerId: 'admin1',
      reviewedAt: '2026-11-01T10:05:00.000Z',
      createdAt: '2026-11-01T10:00:00.000Z',
      updatedAt: '2026-11-01T10:05:00.000Z',
    });
  });

  it('writes the reviewer and the time to their columns', async () => {
    const updates: unknown[] = [];
    const repo = new StatusRepository(fakeDb({ update: async (args) => (updates.push(args), row) }));
    const reviewedAt = new Date('2026-11-01T10:05:00Z');
    await repo.update('s1', { value: 'REVIEWED', reviewerId: 'admin1', reviewedAt });
    assert.deepEqual(updates, [
      { where: { id: 's1' }, data: { value: 'REVIEWED', reviewer_id: 'admin1', reviewed_at: reviewedAt } },
    ]);
  });

  it('returns null / false for a missing status on update and delete', async () => {
    const missing = async () => Promise.reject(prismaError('P2025'));
    const repo = new StatusRepository(fakeDb({ update: missing, delete: missing }));
    assert.equal(await repo.update('nope', { value: 'UNREVIEWED', reviewerId: null, reviewedAt: null }), null);
    assert.equal(await repo.delete('nope'), false);
  });

  it('answers 400 for a reviewer who does not exist', async () => {
    const repo = new StatusRepository(fakeDb({ update: async () => Promise.reject(prismaError('P2003')) }));
    await assert.rejects(repo.update('s1', { value: 'REVIEWED', reviewerId: 'nope', reviewedAt: new Date() }), isStatusError(400));
  });

  it('refuses to delete the status of a call', async () => {
    const repo = new StatusRepository(fakeDb({ delete: async () => Promise.reject(prismaError('P2003')) }));
    await assert.rejects(repo.delete('s1'), isStatusError(409));
  });
});
