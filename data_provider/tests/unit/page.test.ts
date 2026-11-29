import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { DEFAULT_LIMIT, MAX_LIMIT, checkPage, readPage } from '#app/infrastructure/page.ts';
import { CallError } from '#app/modules/data/call/entity.ts';
import { CallService } from '#app/modules/data/call/service.ts';
import { UserRepository } from '#app/modules/data/user/repository.ts';
import { UserService } from '#app/modules/data/user/service.ts';

const fail = (message: string): never => {
  throw new Error(message);
};

describe('paging', () => {
  it('reads offset and limit from the URL, leaving out the ones not given', () => {
    assert.deepEqual(readPage(new URL('http://x/calls?offset=100&limit=50')), { offset: 100, limit: 50 });
    assert.deepEqual(readPage(new URL('http://x/calls')), {});
  });

  it('starts at 0 with a page of 50, and refuses a bad offset or limit', () => {
    assert.deepEqual(checkPage({}, fail), { offset: 0, limit: DEFAULT_LIMIT });
    assert.deepEqual(checkPage({ offset: 150, limit: MAX_LIMIT }, fail), { offset: 150, limit: MAX_LIMIT });
    for (const page of [{ offset: -1 }, { offset: 1.5 }, { offset: Number.NaN }, { limit: 0 }, { limit: MAX_LIMIT + 1 }]) {
      assert.throws(() => checkPage(page, fail), Error, JSON.stringify(page));
    }
  });

  it('the calls list refuses a bad page, sort, order or direction before reading anything', async () => {
    const service = new CallService({} as never, {} as never, {} as never, {} as never, {} as never);
    const invalid = [{ limit: 500 }, { offset: -5 }, { sort: 'fileId' }, { order: 'up' }, { direction: 'SIDEWAYS' }];
    for (const filter of invalid) {
      await assert.rejects(service.list(filter as never), (err: unknown) => err instanceof CallError && err.status === 400);
    }
  });

  it('gives all users without a page, one page with it, each with their number of calls', async () => {
    const queries: { skip?: number; take?: number }[] = [];
    const now = new Date();
    const row = { id: 'u1', name: 'Анна', email: 'a@example.com', role: 'ADMIN', created_at: now, updated_at: now, _count: { calls: 3 } };
    const db = { user: { count: async () => 61, findMany: async (args: { skip?: number; take?: number }) => (queries.push(args), [row]) } };
    const service = new UserService(new UserRepository(db as unknown as DatabaseClient), {} as never, {} as never);

    const all = await service.list();
    assert.equal(all.total, 61);
    assert.equal(all.users[0]?.callCount, 3);
    await service.list({ offset: 50, limit: 50 });
    assert.deepEqual(
      queries.map(({ skip, take }) => [skip, take]),
      [
        [undefined, undefined],
        [50, 50],
      ],
    );
  });
});
