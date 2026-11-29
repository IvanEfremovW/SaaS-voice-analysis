import type { DatabaseClient } from '#app/infrastructure/database.ts';
import type { Status as StatusRow } from '#app/generated/prisma/client.ts';
import { StatusError } from './entity.ts';
import type { CallStatus, Status } from './entity.ts';
import type { StatusChange } from './types.ts';

export class StatusRepository {
  #db: DatabaseClient;

  constructor(db: DatabaseClient) {
    this.#db = db;
  }

  async create(change: StatusChange): Promise<Status> {
    try {
      return toStatus(await this.#db.status.create({ data: toColumns(change) }));
    } catch (err) {
      throw translate(err, change);
    }
  }

  async findById(id: string): Promise<Status | null> {
    const row = await this.#db.status.findUnique({ where: { id } });
    return row && toStatus(row);
  }

  async list(value?: CallStatus): Promise<Status[]> {
    const rows = await this.#db.status.findMany({ where: value ? { value } : {}, orderBy: { updated_at: 'desc' } });
    return rows.map(toStatus);
  }

  /** Null if there is no such status. */
  async update(id: string, change: StatusChange): Promise<Status | null> {
    try {
      return toStatus(await this.#db.status.update({ where: { id }, data: toColumns(change) }));
    } catch (err) {
      if (errorCode(err) === 'P2025') return null;
      throw translate(err, change);
    }
  }

  /** Changes the statuses of these calls in one write; ids of calls that don't exist are skipped. */
  async updateForCalls(callIds: string[], change: StatusChange): Promise<number> {
    try {
      const { count } = await this.#db.status.updateMany({
        where: { call: { is: { id: { in: callIds } } } },
        data: toColumns(change),
      });
      return count;
    } catch (err) {
      throw translate(err, change);
    }
  }

  /** False if there is no such status. */
  async delete(id: string): Promise<boolean> {
    try {
      await this.#db.status.delete({ where: { id } });
      return true;
    } catch (err) {
      if (errorCode(err) === 'P2025') return false;
      if (errorCode(err) === 'P2003') throw new StatusError(409, 'Статус принадлежит звонку');
      throw err;
    }
  }
}

function toColumns({ value, reviewerId, reviewedAt }: StatusChange) {
  return { value, reviewer_id: reviewerId, reviewed_at: reviewedAt };
}

function toStatus(row: StatusRow): Status {
  return {
    id: row.id,
    value: row.value,
    reviewerId: row.reviewer_id,
    reviewedAt: row.reviewed_at?.toISOString() ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

// https://www.prisma.io/docs/orm/reference/error-reference
function errorCode(err: unknown): string | undefined {
  return (err as { code?: string }).code;
}

/** On a write, the only foreign key is the reviewer. */
function translate(err: unknown, { reviewerId }: StatusChange): unknown {
  return errorCode(err) === 'P2003' ? new StatusError(400, `Пользователя ${reviewerId} нет`) : err;
}
