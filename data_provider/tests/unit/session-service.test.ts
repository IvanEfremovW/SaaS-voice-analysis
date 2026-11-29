import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { SessionError } from '#app/modules/data/session/entity.ts';
import type { Session } from '#app/modules/data/session/entity.ts';
import { SessionRepository } from '#app/modules/data/session/repository.ts';
import { SESSION_TTL_MS, SessionService } from '#app/modules/data/session/service.ts';
import { UserError } from '#app/modules/data/user/entity.ts';
import type { User } from '#app/modules/data/user/entity.ts';
import { UserService } from '#app/modules/data/user/service.ts';

const T0 = new Date('2026-11-01T10:00:00.000Z');
const HOUR = 60 * 60 * 1000;

class FakeSessions extends SessionRepository {
  rows = new Map<string, Session & { tokenHash: string }>();
  writes = 0;
  constructor() {
    super({} as DatabaseClient);
  }
  override async create(userId: string, tokenHash: string, expiresAt: Date): Promise<Session> {
    const session = { id: `s${this.rows.size + 1}`, userId, expiresAt: expiresAt.toISOString(), createdAt: T0.toISOString() };
    this.rows.set(session.id, { ...session, tokenHash });
    return session;
  }
  override async findByTokenHash(tokenHash: string): Promise<Session | null> {
    const row = [...this.rows.values()].find((r) => r.tokenHash === tokenHash);
    if (!row) return null;
    const { tokenHash: _, ...session } = row;
    return session;
  }
  override async extend(id: string, expiresAt: Date): Promise<Session | null> {
    const row = this.rows.get(id);
    if (!row) return null;
    this.writes++;
    row.expiresAt = expiresAt.toISOString();
    const { tokenHash: _, ...session } = row;
    return session;
  }
  override async delete(id: string): Promise<boolean> {
    return this.rows.delete(id);
  }
  override async deleteExpired(): Promise<number> {
    return 0;
  }
}

class FakeUsers extends UserService {
  users = new Map<string, User>([['u1', { id: 'u1', name: 'Анна', email: 'anna@example.com', role: 'ADMIN' } as User]]);
  constructor() {
    super({} as never, {} as never, {} as never);
  }
  override async get(id: string): Promise<User> {
    const user = this.users.get(id);
    if (!user) throw new UserError(404, `Пользователь ${id} не найден`);
    return user;
  }
}

function setup() {
  const sessions = new FakeSessions();
  const users = new FakeUsers();
  let now = T0;
  const service = new SessionService(sessions, users, () => now);
  const at = (ms: number) => (now = new Date(T0.getTime() + ms));
  return { sessions, users, service, at };
}

const isSessionError = (status: number) => (err: unknown) => err instanceof SessionError && err.status === status;

describe('SessionService', () => {
  it('gives a random token once and stores only its hash', async () => {
    const { sessions, service } = setup();
    const { session, token } = await service.create({ userId: 'u1' });
    const other = await service.create({ userId: 'u1' });

    assert.match(token, /^[\w-]{43}$/);
    assert.notEqual(token, other.token);
    assert.equal(sessions.rows.get(session.id)?.tokenHash, createHash('sha256').update(token).digest('hex'));
    assert.equal(session.expiresAt, new Date(T0.getTime() + SESSION_TTL_MS).toISOString());
  });

  it('recognizes the token and gives the user', async () => {
    const { service } = setup();
    const { session, token } = await service.create({ userId: 'u1' });
    const resolved = await service.resolve({ token });
    assert.equal(resolved.session.id, session.id);
    assert.equal(resolved.user.email, 'anna@example.com');
  });

  it('moves the end on while the session is used, at most once an hour', async () => {
    const { sessions, service, at } = setup();
    const { token } = await service.create({ userId: 'u1' });

    at(30 * 60 * 1000);
    await service.resolve({ token });
    assert.equal(sessions.writes, 0);

    at(6 * 24 * HOUR);
    const { session } = await service.resolve({ token });
    assert.equal(sessions.writes, 1);
    assert.equal(session.expiresAt, new Date(T0.getTime() + 6 * 24 * HOUR + SESSION_TTL_MS).toISOString());
  });

  it('answers 401 for an unknown token, an ended session or a deleted user', async () => {
    const { sessions, users, service, at } = setup();
    await assert.rejects(service.resolve({ token: 'nope' }), isSessionError(401));

    const ended = await service.create({ userId: 'u1' });
    at(SESSION_TTL_MS);
    await assert.rejects(service.resolve({ token: ended.token }), isSessionError(401));
    assert.equal(sessions.rows.has(ended.session.id), false, 'the ended session is deleted');

    const live = await service.create({ userId: 'u1' });
    users.users.clear();
    await assert.rejects(service.resolve({ token: live.token }), isSessionError(401));
  });

  it('logs out, and rejects invalid input', async () => {
    const { service } = setup();
    const { session, token } = await service.create({ userId: 'u1' });
    await service.delete(session.id);
    await assert.rejects(service.resolve({ token }), isSessionError(401));
    await assert.rejects(service.delete(session.id), isSessionError(404));
    await assert.rejects(service.create({ userId: '' }), isSessionError(400));
    await assert.rejects(service.resolve({} as never), isSessionError(400));
  });
});
