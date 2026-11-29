import type { DatabaseClient } from '#app/infrastructure/database.ts';
import type { Prisma } from '#app/generated/prisma/client.ts';
import { CallError } from './entity.ts';
import type { Page } from '#app/infrastructure/page.ts';
import type { AssignReviewerInput, Call, CallFilter, CallMetadata, CallPage, CallSort, UpdateCallInput } from './entity.ts';

const include = { status: true, analysis: { select: { rating: true } } } as const;

type CallRow = Prisma.CallGetPayload<{ include: typeof include }>;

export class CallRepository {
  #db: DatabaseClient;

  constructor(db: DatabaseClient) {
    this.#db = db;
  }

  /** Creates the call together with its UNREVIEWED status, atomically (one nested write). */
  async create(metadata: CallMetadata, fileId: string): Promise<Call> {
    try {
      const row = await this.#db.call.create({
        data: {
          client_phone: metadata.clientPhone,
          direction: metadata.direction,
          started_at: new Date(metadata.startedAt),
          duration_sec: metadata.durationSec,
          user: { connect: { id: metadata.userId } },
          file: { connect: { id: fileId } },
          status: { create: { value: 'UNREVIEWED' } },
        },
        include,
      });
      return toCall(row);
    } catch (err) {
      throw translate(err, metadata.userId);
    }
  }

  async findById(id: string): Promise<Call | null> {
    const row = await this.#db.call.findUnique({ where: { id }, include });
    return row && toCall(row);
  }

  /**
   * One page of the calls that match, sorted in the database, and how many match in all. Calls without a rating
   * or score come last whichever the order; ties go newest first, then by id, so pages never overlap.
   */
  async list(filter: CallFilter & Page): Promise<CallPage> {
    const where = toWhere(filter);
    const order = filter.order ?? 'desc';
    const { offset, limit } = filter;
    const tie: Prisma.CallOrderByWithRelationInput[] = [{ started_at: 'desc' }, { id: 'asc' }];

    // A rating lives in the analysis table, where the database can't put a missing one last; so the rated calls
    // come first and the unrated ones after them, and the page is cut from both as from one list.
    if (filter.sort === 'rating') {
      const rated = { ...where, analysis: { isNot: null } };
      const [total, ratedTotal] = await Promise.all([this.#db.call.count({ where }), this.#db.call.count({ where: rated })]);
      const first =
        offset < ratedTotal
          ? await this.#db.call.findMany({
              where: rated,
              orderBy: [{ analysis: { rating: order } }, ...tie],
              skip: offset,
              take: limit,
              include,
            })
          : [];
      const rest =
        first.length < limit
          ? await this.#db.call.findMany({
              where: { ...where, analysis: { is: null } },
              orderBy: tie,
              skip: Math.max(0, offset - ratedTotal),
              take: limit - first.length,
              include,
            })
          : [];
      return { calls: [...first, ...rest].map(toCall), total };
    }

    const [total, rows] = await Promise.all([
      this.#db.call.count({ where }),
      this.#db.call.findMany({ where, orderBy: [...toOrder(filter.sort, order), ...tie], skip: offset, take: limit, include }),
    ]);
    return { calls: rows.map(toCall), total };
  }

  /** Null if there is no such call. */
  async update(id: string, metadata: UpdateCallInput, fileId?: string): Promise<Call | null> {
    try {
      const row = await this.#db.call.update({
        where: { id },
        data: {
          ...toColumns(metadata),
          ...(metadata.userId && { user: { connect: { id: metadata.userId } } }),
          ...(fileId && { file: { connect: { id: fileId } } }),
        },
        include,
      });
      return toCall(row);
    } catch (err) {
      if (errorCode(err) === 'P2025' && !(await this.findById(id))) return null;
      throw translate(err, metadata.userId);
    }
  }

  /** One write for all the calls; how many changed. Unknown ids, and calls with another reviewer, are skipped. */
  async assignReviewer({ ids, reviewerId, onlyIfReviewerIn }: AssignReviewerInput): Promise<number> {
    try {
      const { count } = await this.#db.call.updateMany({
        where: {
          id: { in: ids },
          ...(onlyIfReviewerIn && { OR: onlyIfReviewerIn.map((id) => ({ reviewer_id: id })) }),
        },
        data: { reviewer_id: reviewerId },
      });
      return count;
    } catch (err) {
      if (errorCode(err) === 'P2003') throw new CallError(400, `Пользователя ${reviewerId} нет`);
      throw err;
    }
  }

  /** Deletes the call and its status. False if there is no such call. */
  async delete(id: string): Promise<boolean> {
    try {
      const row = await this.#db.call.delete({ where: { id } });
      await this.#db.status.delete({ where: { id: row.status_id } });
      return true;
    } catch (err) {
      if (errorCode(err) === 'P2025') return false;
      throw err;
    }
  }
}

function toWhere(filter: CallFilter): Prisma.CallWhereInput {
  return {
    ...(filter.userId && { user_id: filter.userId }),
    ...(filter.reviewerId && { reviewer_id: filter.reviewerId === 'none' ? null : filter.reviewerId }),
    ...(filter.status && { status: { value: filter.status } }),
    ...(filter.direction && { direction: filter.direction }),
    ...((filter.from || filter.to) && {
      started_at: {
        ...(filter.from && { gte: new Date(filter.from) }),
        ...(filter.to && { lt: new Date(filter.to) }),
      },
    }),
  };
}

/** The sort as columns (the rating has its own way, in list). */
function toOrder(sort: CallSort | undefined, order: 'asc' | 'desc'): Prisma.CallOrderByWithRelationInput[] {
  switch (sort) {
    case 'userName':
      return [{ user: { name: order } }];
    case 'clientPhone':
      return [{ client_phone: order }];
    case 'durationSec':
      return [{ duration_sec: order }];
    case 'reviewScore':
      return [{ review_score: { sort: order, nulls: 'last' } }];
    case 'startedAt':
    case undefined:
      return [{ started_at: order }];
    default:
      return [];
  }
}

function toColumns(metadata: UpdateCallInput) {
  return {
    ...(metadata.reviewScore !== undefined && { review_score: metadata.reviewScore }),
    ...(metadata.description !== undefined && { description: metadata.description }),
    ...(metadata.clientPhone !== undefined && { client_phone: metadata.clientPhone }),
    ...(metadata.direction !== undefined && { direction: metadata.direction }),
    ...(metadata.startedAt !== undefined && { started_at: new Date(metadata.startedAt) }),
    ...(metadata.durationSec !== undefined && { duration_sec: metadata.durationSec }),
  };
}

function toCall(row: CallRow): Call {
  return {
    id: row.id,
    userId: row.user_id,
    clientPhone: row.client_phone,
    direction: row.direction,
    startedAt: row.started_at.toISOString(),
    durationSec: row.duration_sec,
    fileId: row.file_id,
    status: {
      id: row.status.id,
      value: row.status.value,
      reviewerId: row.status.reviewer_id,
      reviewedAt: row.status.reviewed_at?.toISOString() ?? null,
      createdAt: row.status.created_at.toISOString(),
      updatedAt: row.status.updated_at.toISOString(),
    },
    reviewerId: row.reviewer_id,
    reviewScore: row.review_score,
    description: row.description,
    rating: row.analysis?.rating ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

// https://www.prisma.io/docs/orm/reference/error-reference
function errorCode(err: unknown): string | undefined {
  return (err as { code?: string }).code;
}

function translate(err: unknown, userId: string | undefined): unknown {
  switch (errorCode(err)) {
    // A `connect` to a missing record: the user (the file is created by the service just before).
    case 'P2025':
    case 'P2018':
      return new CallError(400, `Пользователя ${userId} нет`);
    case 'P2002':
      return new CallError(409, 'Эта запись уже принадлежит другому звонку');
    default:
      return err;
  }
}
