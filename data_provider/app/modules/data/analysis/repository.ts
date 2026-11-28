import type { DatabaseClient } from '#app/infrastructure/database.ts';
import type { Analysis as AnalysisRow, Prisma } from '#app/generated/prisma/client.ts';
import { AnalysisError } from './entity.ts';
import type { Analysis, Score } from './entity.ts';
import type { NewAnalysis } from './types.ts';

export class AnalysisRepository {
  #db: DatabaseClient;

  constructor(db: DatabaseClient) {
    this.#db = db;
  }

  async create({ callId, transcriptionId, promptId, scores, rating, summary }: NewAnalysis): Promise<Analysis> {
    try {
      const row = await this.#db.analysis.create({
        data: {
          call_id: callId,
          transcription_id: transcriptionId,
          prompt_id: promptId,
          scores: scores as Prisma.InputJsonArray,
          rating,
          summary,
        },
      });
      return toAnalysis(row);
    } catch (err) {
      switch (errorCode(err)) {
        case 'P2002':
          throw new AnalysisError(409, `У звонка ${callId} уже есть анализ`);
        // The service has checked them just before; one was deleted in between.
        case 'P2003':
          throw new AnalysisError(409, `Звонок ${callId}, его транскрибация или промпт удалены во время сохранения анализа`);
        default:
          throw err;
      }
    }
  }

  async findById(id: string): Promise<Analysis | null> {
    const row = await this.#db.analysis.findUnique({ where: { id } });
    return row && toAnalysis(row);
  }

  async findByCallId(callId: string): Promise<Analysis | null> {
    const row = await this.#db.analysis.findUnique({ where: { call_id: callId } });
    return row && toAnalysis(row);
  }

  async list(): Promise<Analysis[]> {
    const rows = await this.#db.analysis.findMany({ orderBy: { created_at: 'asc' } });
    return rows.map(toAnalysis);
  }

  /** False if there is no such analysis. */
  async delete(id: string): Promise<boolean> {
    try {
      await this.#db.analysis.delete({ where: { id } });
      return true;
    } catch (err) {
      if (errorCode(err) === 'P2025') return false;
      throw err;
    }
  }
}

function toAnalysis(row: AnalysisRow): Analysis {
  return {
    id: row.id,
    callId: row.call_id,
    transcriptionId: row.transcription_id,
    promptId: row.prompt_id,
    scores: row.scores as Score[],
    rating: row.rating,
    summary: row.summary,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

// https://www.prisma.io/docs/orm/reference/error-reference
function errorCode(err: unknown): string | undefined {
  return (err as { code?: string }).code;
}
