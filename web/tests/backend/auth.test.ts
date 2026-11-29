import assert from 'node:assert/strict';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, it } from 'node:test';
import { DataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import { AuthClient } from '#backend/modules/auth/client.ts';
import type { ProviderSession } from '#backend/modules/auth/client.ts';
import { readCookie, sessionCookie } from '#backend/modules/auth/cookie.ts';
import { AuthService } from '#backend/modules/auth/service.ts';
import type { ProviderUser } from '#backend/modules/user/types.ts';

const anna: ProviderUser = { id: 'u1', name: 'Анна', email: 'anna@example.com', role: 'ADMIN' };
const EXPIRES = '2026-12-06T10:00:00.000Z';

class FakeAuthClient extends AuthClient {
  sessions = new Map<string, ProviderSession>();
  resolved = 0;
  deleted: string[] = [];
  constructor() {
    super(new DataProvider('http://data-provider'));
  }
  override async checkPassword(email: string, password: string): Promise<ProviderUser> {
    if (email !== anna.email || password !== 'correct horse') throw new HttpError(401, 'Неверный email или пароль');
    return { ...anna, passwordHash: 'x' } as ProviderUser;
  }
  override async createSession(userId: string) {
    const session = { id: `s${this.sessions.size + 1}`, userId, expiresAt: EXPIRES };
    this.sessions.set(`token-${session.id}`, session);
    return { session, token: `token-${session.id}` };
  }
  override async resolveSession(token: string) {
    this.resolved++;
    const session = this.sessions.get(token);
    if (!session) throw new HttpError(401, 'Сессия не найдена или закончилась');
    return { session, user: anna };
  }
  override async deleteSession(id: string): Promise<void> {
    this.deleted.push(id);
    for (const [token, session] of this.sessions) if (session.id === id) this.sessions.delete(token);
  }
}

/** A request with these cookies, and a response that keeps the headers set on it. */
function exchange(cookie?: string) {
  const req = { headers: cookie ? { cookie } : {} } as IncomingMessage;
  const headers: Record<string, string> = {};
  const res = { setHeader: (name: string, value: string) => (headers[name] = value) } as unknown as ServerResponse;
  return { req, res, headers };
}

const isHttpError = (status: number) => (err: unknown) => err instanceof HttpError && err.status === status;

describe('session cookie', () => {
  it('is HttpOnly and SameSite=Lax, Secure only where asked, and read back from the request', () => {
    const cookie = sessionCookie('a+b/c=', EXPIRES, false);
    assert.equal(cookie, 'session=a%2Bb%2Fc%3D; Path=/; HttpOnly; SameSite=Lax; Expires=Sun, 06 Dec 2026 10:00:00 GMT');
    assert.match(sessionCookie('t', EXPIRES, true), /; Secure$/);
    assert.equal(readCookie(exchange('theme=dark; session=a%2Bb%2Fc%3D').req, 'session'), 'a+b/c=');
  });
});

describe('AuthService', () => {
  it('logs in with the right password and gives the browser the session cookie', async () => {
    const service = new AuthService(new FakeAuthClient(), false);
    const { res, headers } = exchange();
    const user = await service.login(res, { email: 'anna@example.com', password: 'correct horse' });
    assert.deepEqual(user, { id: 'u1', name: 'Анна', email: 'anna@example.com', role: 'ADMIN' });
    assert.match(headers['Set-Cookie']!, /^session=token-s1; Path=\/; HttpOnly; SameSite=Lax; Expires=/);
  });

  it('refuses a wrong password with 401, and an empty form with 400', async () => {
    const service = new AuthService(new FakeAuthClient(), false);
    await assert.rejects(service.login(exchange().res, { email: 'anna@example.com', password: 'wrong' }), isHttpError(401));
    await assert.rejects(service.login(exchange().res, { email: ' ', password: '' }), isHttpError(400));
  });

  it('knows the user of a request by its cookie, asking data_provider once per request', async () => {
    const client = new FakeAuthClient();
    const service = new AuthService(client, false);
    const { token } = await client.createSession('u1');

    const { req, res, headers } = exchange(`session=${token}`);
    await service.guard(req, res);
    assert.equal((await service.current(req)).email, 'anna@example.com');
    assert.equal(client.resolved, 1);
    assert.match(headers['Set-Cookie']!, new RegExp(`^session=${token};`), 'the cookie is renewed');
  });

  it('answers 401 without a cookie, or for an ended session', async () => {
    const service = new AuthService(new FakeAuthClient(), false);
    await assert.rejects(service.current(exchange().req), isHttpError(401));
    await assert.rejects(service.guard(exchange('session=gone').req, exchange().res), isHttpError(401));
  });

  it('logs out: the session ends and the cookie is cleared', async () => {
    const client = new FakeAuthClient();
    const service = new AuthService(client, false);
    const { token } = await client.createSession('u1');

    const { req, res, headers } = exchange(`session=${token}`);
    await service.logout(req, res);
    assert.deepEqual(client.deleted, ['s1']);
    assert.match(headers['Set-Cookie']!, /^session=; .*Expires=Thu, 01 Jan 1970/);

    // Logging out without a session only clears the cookie.
    const anonymous = exchange();
    await service.logout(anonymous.req, anonymous.res);
    assert.match(anonymous.headers['Set-Cookie']!, /^session=;/);
  });
});
