import type { DatabaseClient } from '#app/infrastructure/database.ts';
import type { Session as SessionRow } from '#app/generated/prisma/client.ts';
import { SessionError } from './entity.ts';
import type { Session } from './entity.ts';

export class SessionRepository {
  #db: DatabaseClient;

  constructor(db: DatabaseClient) {
    this.#db = db;
  }

  async create(userId: string, tokenHash: string, expiresAt: Date): Promise<Session> {
    try {
      const row = await this.#db.session.create({ data: { user_id: userId, token_hash: tokenHash, expires_at: expiresAt } });
      return toSession(row);
    } catch (err) {
      if (errorCode(err) === 'P2003') throw new SessionError(400, `Пользователя ${userId} нет`);
      throw err;
    }
  }

  async findByTokenHash(tokenHash: string): Promise<Session | null> {
    const row = await this.#db.session.findUnique({ where: { token_hash: tokenHash } });
    return row && toSession(row);
  }

  /** Null if the session is gone. */
  async extend(id: string, expiresAt: Date): Promise<Session | null> {
    try {
      return toSession(await this.#db.session.update({ where: { id }, data: { expires_at: expiresAt } }));
    } catch (err) {
      if (errorCode(err) === 'P2025') return null;
      throw err;
    }
  }

  /** False if there is no such session. */
  async delete(id: string): Promise<boolean> {
    try {
      await this.#db.session.delete({ where: { id } });
      return true;
    } catch (err) {
      if (errorCode(err) === 'P2025') return false;
      throw err;
    }
  }

  /** Ends every session of the user, e.g. when their password changes. */
  async deleteByUser(userId: string): Promise<number> {
    return (await this.#db.session.deleteMany({ where: { user_id: userId } })).count;
  }

  /** Housekeeping: sessions that ended but were never used again are removed when their user logs in. */
  async deleteExpired(userId: string, now: Date): Promise<number> {
    return (await this.#db.session.deleteMany({ where: { user_id: userId, expires_at: { lte: now } } })).count;
  }
}

function toSession(row: SessionRow): Session {
  return {
    id: row.id,
    userId: row.user_id,
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

// https://www.prisma.io/docs/orm/reference/error-reference
function errorCode(err: unknown): string | undefined {
  return (err as { code?: string }).code;
}
