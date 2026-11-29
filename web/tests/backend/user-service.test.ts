import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DataProvider } from '#backend/infrastructure/data-provider.ts';
import type { HttpError } from '#backend/infrastructure/http.ts';
import { UserClient } from '#backend/modules/user/client.ts';
import type { CreateUserInput, User } from '#backend/modules/user/entity.ts';
import { UserService } from '#backend/modules/user/service.ts';
import type { ProviderUser } from '#backend/modules/user/types.ts';

const root: User = { id: 'u0', name: 'Системный администратор', email: 'root@example.com', role: 'SYSTEM_ADMIN' };
const anna: User = { id: 'u1', name: 'Анна', email: 'anna@example.com', role: 'ADMIN' };
const boris: User = { id: 'u2', name: 'Борис', email: 'boris@example.com', role: 'USER' };

class FakeUserClient extends UserClient {
  created: CreateUserInput[] = [];
  passwords: string[] = [];
  deleted: string[] = [];
  constructor() {
    super(new DataProvider('http://data-provider'));
  }
  pages: unknown[] = [];
  override async list(page?: { offset?: string; limit?: string }): Promise<{ users: ProviderUser[]; total: number }> {
    this.pages.push(page);
    const secret = { passwordHash: 'x', callCount: 3 };
    return { users: [anna, boris].map((user) => ({ ...user, ...secret })), total: 61 };
  }
  override async create(input: CreateUserInput): Promise<ProviderUser> {
    this.created.push(input);
    return { id: 'u9', name: input.name!, email: input.email!, role: input.role ?? 'USER' };
  }
  override async setPassword(id: string, password: string): Promise<void> {
    this.passwords.push(`${id}: ${password}`);
  }
  override async delete(id: string): Promise<void> {
    this.deleted.push(id);
  }
}

const forbidden = (err: HttpError) => err.status === 403;

describe('UserService', () => {
  it('gives all users with only the fields meant for the browser', async () => {
    assert.deepEqual(await new UserService(new FakeUserClient()).list(), [anna, boris]);
  });

  it('gives the system admin one page of users with their numbers of calls, and nobody else', async () => {
    const client = new FakeUserClient();
    const service = new UserService(client);
    const page = await service.page(root, { offset: '50', limit: '50' });
    assert.deepEqual(page, { users: [{ ...anna, callCount: 3 }, { ...boris, callCount: 3 }], total: 61 });
    assert.deepEqual(client.pages, [{ offset: '50', limit: '50' }]);
    await assert.rejects(service.page(anna, { limit: '50' }), forbidden);
  });

  it('lets the system admin create users, sending on only the known fields', async () => {
    const client = new FakeUserClient();
    const service = new UserService(client);
    const input = { name: 'Ольга', email: 'olga@example.com', role: 'ADMIN', password: 'long password', extra: 1 };
    const user = await service.create(root, input as CreateUserInput);

    assert.deepEqual(client.created, [{ name: 'Ольга', email: 'olga@example.com', role: 'ADMIN', password: 'long password' }]);
    assert.deepEqual(user, { id: 'u9', name: 'Ольга', email: 'olga@example.com', role: 'ADMIN' });
  });

  it('lets the system admin set anyone\'s password, their own too', async () => {
    const client = new FakeUserClient();
    const service = new UserService(client);
    await service.setPassword(root, 'u2', { password: 'new password' });
    await service.setPassword(root, 'u0', { password: 'own password' });
    assert.deepEqual(client.passwords, ['u2: new password', 'u0: own password']);
    await assert.rejects(service.setPassword(root, 'u2', {}), (err: HttpError) => err.status === 400);
  });

  it('lets the system admin delete users, but not themselves', async () => {
    const client = new FakeUserClient();
    const service = new UserService(client);
    await assert.rejects(service.delete(root, 'u0'), (err: HttpError) => err.status === 400);
    await service.delete(root, 'u2');
    assert.deepEqual(client.deleted, ['u2']);
  });

  it('refuses admins and employees: only the system admin manages users', async () => {
    const client = new FakeUserClient();
    const service = new UserService(client);
    for (const by of [anna, boris]) {
      await assert.rejects(service.create(by, { name: 'x', email: 'x@example.com', password: 'long password' }), forbidden);
      await assert.rejects(service.setPassword(by, 'u2', { password: 'new password' }), forbidden);
      await assert.rejects(service.delete(by, 'u2'), forbidden);
    }
    assert.deepEqual([client.created, client.passwords, client.deleted], [[], [], []]);
  });
});
