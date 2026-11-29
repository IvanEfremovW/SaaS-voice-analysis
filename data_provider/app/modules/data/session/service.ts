import { createHash, randomBytes } from 'node:crypto';
import { database } from '#app/infrastructure/database.ts';
import { UserError } from '#app/modules/data/user/entity.ts';
import { userService } from '#app/modules/data/user/service.ts';
import type { UserService } from '#app/modules/data/user/service.ts';
import { SessionError } from './entity.ts';
import type { CreatedSession, ResolvedSession, Session } from './entity.ts';
import { SessionRepository } from './repository.ts';

const HOUR_MS = 60 * 60 * 1000;
/** How long a session lasts since it was last used. */
export const SESSION_TTL_MS = 7 * 24 * HOUR_MS;
// Using a session moves its end on, but at most once an hour, so not every request writes to the database.
const EXTEND_EVERY_MS = HOUR_MS;

export class SessionService {
  #sessions: SessionRepository;
  #users: UserService;
  #now: () => Date;

  constructor(sessions: SessionRepository, users: UserService, now: () => Date = () => new Date()) {
    this.#sessions = sessions;
    this.#users = users;
    this.#now = now;
  }

  /** Logs the user in: a new session, and the token for the browser (it is given only here). */
  async create(input: { userId: string }): Promise<CreatedSession> {
    if (typeof input !== 'object' || input === null) throw new SessionError(400, 'Тело запроса должно быть JSON-объектом');
    const { userId } = input;
    if (typeof userId !== 'string' || !userId) throw new SessionError(400, 'Поле "userId" должно быть непустой строкой');

    const now = this.#now();
    await this.#sessions.deleteExpired(userId, now);
    // 32 random bytes: guessing a token is hopeless, and the stored hash can't be turned back into it.
    const token = randomBytes(32).toString('base64url');
    const session = await this.#sessions.create(userId, hash(token), new Date(now.getTime() + SESSION_TTL_MS));
    return { session, token };
  }

  /** The session and user of a token, and the session lasts on; 401 if it is unknown or has ended. */
  async resolve(input: { token: string }): Promise<ResolvedSession> {
    if (typeof input !== 'object' || input === null || typeof input.token !== 'string' || !input.token) {
      throw new SessionError(400, 'Поле "token" должно быть непустой строкой');
    }
    const session = await this.#sessions.findByTokenHash(hash(input.token));
    if (!session) return ended();

    const now = this.#now().getTime();
    const expiresAt = Date.parse(session.expiresAt);
    if (expiresAt <= now) {
      await this.#sessions.delete(session.id);
      return ended();
    }
    const user = await this.#users.get(session.userId).catch((err) => {
      if (err instanceof UserError && err.status === 404) return null;
      throw err;
    });
    if (!user) return ended();

    let current: Session | null = session;
    if (now + SESSION_TTL_MS - expiresAt >= EXTEND_EVERY_MS) {
      current = await this.#sessions.extend(session.id, new Date(now + SESSION_TTL_MS));
      if (!current) return ended();
    }
    return { session: current, user };
  }

  /** Logs out; 404 if the session has already ended. */
  async delete(id: string): Promise<void> {
    if (!(await this.#sessions.delete(id))) throw new SessionError(404, `Сессия ${id} не найдена`);
  }
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function ended(): never {
  throw new SessionError(401, 'Сессия не найдена или закончилась');
}

export const sessionService = new SessionService(new SessionRepository(database), userService);
