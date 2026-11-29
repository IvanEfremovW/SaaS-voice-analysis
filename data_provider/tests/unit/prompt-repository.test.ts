import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { PromptError } from '#app/modules/data/prompt/entity.ts';
import { PromptRepository } from '#app/modules/data/prompt/repository.ts';

const T0 = new Date('2026-11-01T10:00:00Z');

const categoryRow = {
  id: 'cat1',
  prompt_id: 'p1',
  name: 'Вежливость',
  description: 'Здоровается ли',
  created_at: T0,
  updated_at: T0,
};

const row = {
  id: 'p1',
  name: 'Продажи',
  text: 'Оцени звонок.',
  is_default: true,
  is_published: true,
  categories: [categoryRow],
  created_at: T0,
  updated_at: T0,
};

type Fn = (...args: unknown[]) => Promise<unknown>;
const prismaError = (code: string) => Object.assign(new Error(code), { code });
const fakeDb = (prompt: Record<string, Fn>, promptCategory: Record<string, Fn> = {}, extra: object = {}) =>
  ({ prompt, promptCategory, ...extra }) as unknown as DatabaseClient;
const isPromptError = (status: number) => (err: unknown) => err instanceof PromptError && err.status === status;

describe('PromptRepository: drafts', () => {
  it('lists only the published prompts (or the drafts) and counts only them', async () => {
    const queries: unknown[] = [];
    const repo = new PromptRepository(
      fakeDb({
        count: async (args) => (queries.push(['count', args]), 1),
        findMany: async (args) => (queries.push(['findMany', (args as { where: unknown }).where]), [row]),
      }),
    );
    assert.deepEqual((await repo.list(undefined, { published: true })).total, 1);
    await repo.list();
    assert.deepEqual(queries, [
      ['count', { where: { is_published: true } }],
      ['findMany', { is_published: true }],
      ['count', { where: {} }],
      ['findMany', {}],
    ]);
  });

  it('writes isPublished as is_published', async () => {
    const writes: unknown[] = [];
    const repo = new PromptRepository(fakeDb({ update: async (args) => (writes.push((args as { data: unknown }).data), row) }));
    await repo.update('p1', { isPublished: false });
    await repo.update('p1', { name: 'Новое' });
    assert.deepEqual(writes, [{ is_published: false }, { name: 'Новое' }]);
  });
});

describe('PromptRepository', () => {
  it('maps a row with its categories to a Prompt, asking for the categories in order', async () => {
    const queries: unknown[] = [];
    const repo = new PromptRepository(fakeDb({ findUnique: async (args) => (queries.push(args), row) }));
    assert.deepEqual(await repo.findById('p1'), {
      id: 'p1',
      name: 'Продажи',
      text: 'Оцени звонок.',
      isDefault: true,
      isPublished: true,
      categories: [
        {
          id: 'cat1',
          promptId: 'p1',
          name: 'Вежливость',
          description: 'Здоровается ли',
          createdAt: '2026-11-01T10:00:00.000Z',
          updatedAt: '2026-11-01T10:00:00.000Z',
        },
      ],
      createdAt: '2026-11-01T10:00:00.000Z',
      updatedAt: '2026-11-01T10:00:00.000Z',
    });
    assert.deepEqual(queries, [
      { where: { id: 'p1' }, include: { categories: { orderBy: [{ created_at: 'asc' }, { name: 'asc' }] } } },
    ]);
  });

  it('gives categories created with the prompt increasing times, so they keep their order', async () => {
    let data: { categories: { create: { name: string; created_at: Date }[] } } | undefined;
    const repo = new PromptRepository(fakeDb({ create: async (args) => ((data = (args as { data: typeof data }).data), row) }));
    const names = ['Приветствие', 'Выявление потребности', 'Завершение'];
    await repo.create({ name: 'Продажи', text: '', isDefault: true, isPublished: true, categories: names.map((name) => ({ name, description: '' })) });

    const created = data?.categories.create ?? [];
    assert.deepEqual(created.map((c) => c.name), names);
    assert.deepEqual(created.map((c) => c.created_at.getTime() - created[0]!.created_at.getTime()), [0, 1, 2]);
  });

  it('moves the default in one serializable transaction', async () => {
    const calls: unknown[] = [];
    const repo = new PromptRepository(
      fakeDb(
        {
          updateMany: async (args) => (calls.push(['updateMany', args]), { count: 1 }),
          update: async (args) => (calls.push(['update', (args as { data: unknown }).data]), row),
        },
        {},
        { $transaction: async (ops: Promise<unknown>[], options: unknown) => (calls.push(options), Promise.all(ops)) },
      ),
    );
    assert.equal((await repo.setDefault('p1'))?.isDefault, true);
    assert.deepEqual(calls, [
      ['updateMany', { where: { is_default: true, id: { not: 'p1' } }, data: { is_default: false } }],
      ['update', { is_default: true }],
      { isolationLevel: 'Serializable' },
    ]);
  });

  it('answers 409 for a name that is taken, by a prompt or by a category of the prompt', async () => {
    const taken = async () => Promise.reject(prismaError('P2002'));
    const repo = new PromptRepository(fakeDb({ create: taken, update: taken }, { create: taken, update: taken }));
    await assert.rejects(repo.create({ name: 'Продажи', text: '', isDefault: false, isPublished: true, categories: [] }), isPromptError(409));
    await assert.rejects(repo.update('p1', { name: 'Продажи' }), isPromptError(409));
    await assert.rejects(repo.createCategory('p1', { name: 'Вежливость', description: '' }), isPromptError(409));
    await assert.rejects(repo.updateCategory('p1', 'cat1', { name: 'Вежливость' }), isPromptError(409));
  });

  it('returns null / false for a missing prompt or category', async () => {
    const missing = async () => Promise.reject(prismaError('P2025'));
    const repo = new PromptRepository(
      fakeDb(
        { update: missing, delete: missing },
        { create: async () => Promise.reject(prismaError('P2003')), update: missing, delete: missing },
      ),
    );
    assert.equal(await repo.update('nope', {}), null);
    assert.equal(await repo.delete('nope'), false);
    assert.equal(await repo.createCategory('nope', { name: 'A', description: '' }), null);
    assert.equal(await repo.updateCategory('p1', 'nope', { name: 'A' }), null);
    assert.equal(await repo.deleteCategory('p1', 'nope'), false);
  });

  it('touches a category only through its own prompt', async () => {
    const queries: unknown[] = [];
    const repo = new PromptRepository(fakeDb({}, { delete: async (args) => (queries.push(args), categoryRow) }));
    await repo.deleteCategory('p1', 'cat1');
    assert.deepEqual(queries, [{ where: { id: 'cat1', prompt_id: 'p1' } }]);
  });
});
