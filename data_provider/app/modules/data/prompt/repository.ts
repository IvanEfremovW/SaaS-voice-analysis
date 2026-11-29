import type { DatabaseClient } from '#app/infrastructure/database.ts';
import type { Prisma, PromptCategory as CategoryRow } from '#app/generated/prisma/client.ts';
import { PromptError } from './entity.ts';
import type { Page } from '#app/infrastructure/page.ts';
import type { Prompt, PromptCategory, PromptPage } from './entity.ts';
import type { CategoryFields, NewPrompt, PromptChange, PromptFilter } from './types.ts';

// Categories are listed in the order they were added (see create() for the ones added with the prompt).
const include = { categories: { orderBy: [{ created_at: 'asc' }, { name: 'asc' }] } } satisfies Prisma.PromptInclude;

type PromptRow = Prisma.PromptGetPayload<{ include: typeof include }>;

export class PromptRepository {
  #db: DatabaseClient;

  constructor(db: DatabaseClient) {
    this.#db = db;
  }

  /** Creates the prompt with its categories, atomically (one nested write). */
  async create({ name, text, isDefault, isPublished, categories }: NewPrompt): Promise<Prompt> {
    // Written together, the categories would get the same time and lose their order;
    // a millisecond apart, they keep the order they were given in.
    const now = Date.now();
    const timed = categories.map((category, index) => ({ ...category, created_at: new Date(now + index) }));
    try {
      const row = await this.#db.prompt.create({
        data: { name, text, is_default: isDefault, is_published: isPublished, categories: { create: timed } },
        include,
      });
      return toPrompt(row);
    } catch (err) {
      throw translate(err, name);
    }
  }

  async findById(id: string): Promise<Prompt | null> {
    const row = await this.#db.prompt.findUnique({ where: { id }, include });
    return row && toPrompt(row);
  }

  async findDefault(): Promise<Prompt | null> {
    const row = await this.#db.prompt.findFirst({ where: { is_default: true }, include });
    return row && toPrompt(row);
  }

  /** By name; total counts the prompts the filter lets through. */
  async list(page?: Page, { published }: PromptFilter = {}): Promise<PromptPage> {
    const where = published === undefined ? {} : { is_published: published };
    const [total, rows] = await Promise.all([
      this.#db.prompt.count({ where }),
      this.#db.prompt.findMany({
        where,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        include,
        ...(page && { skip: page.offset, take: page.limit }),
      }),
    ]);
    return { prompts: rows.map(toPrompt), total };
  }

  /** Null if there is no such prompt. */
  async update(id: string, { name, text, isPublished }: PromptChange): Promise<Prompt | null> {
    const data = {
      ...(name !== undefined && { name }),
      ...(text !== undefined && { text }),
      ...(isPublished !== undefined && { is_published: isPublished }),
    };
    try {
      return toPrompt(await this.#db.prompt.update({ where: { id }, data, include }));
    } catch (err) {
      if (errorCode(err) === 'P2025') return null;
      throw translate(err, name);
    }
  }

  /**
   * Makes the prompt the only default one. Serializable, so two admins choosing different prompts
   * at the same time can't leave two defaults: one of them fails instead. Null if there is no such prompt.
   */
  async setDefault(id: string): Promise<Prompt | null> {
    try {
      const [, row] = await this.#db.$transaction(
        [
          this.#db.prompt.updateMany({ where: { is_default: true, id: { not: id } }, data: { is_default: false } }),
          this.#db.prompt.update({ where: { id }, data: { is_default: true }, include }),
        ],
        { isolationLevel: 'Serializable' },
      );
      return toPrompt(row);
    } catch (err) {
      if (errorCode(err) === 'P2025') return null;
      throw err;
    }
  }

  /** Deletes the prompt with its categories. False if there is no such prompt. */
  async delete(id: string): Promise<boolean> {
    try {
      await this.#db.prompt.delete({ where: { id } });
      return true;
    } catch (err) {
      if (errorCode(err) === 'P2025') return false;
      throw err;
    }
  }

  /** Null if there is no such prompt. */
  async createCategory(promptId: string, fields: CategoryFields): Promise<PromptCategory | null> {
    try {
      return toCategory(await this.#db.promptCategory.create({ data: { prompt_id: promptId, ...fields } }));
    } catch (err) {
      if (errorCode(err) === 'P2003') return null;
      throw translateCategory(err, fields.name);
    }
  }

  /** Null if the prompt has no such category. */
  async updateCategory(promptId: string, id: string, fields: Partial<CategoryFields>): Promise<PromptCategory | null> {
    try {
      return toCategory(await this.#db.promptCategory.update({ where: { id, prompt_id: promptId }, data: fields }));
    } catch (err) {
      if (errorCode(err) === 'P2025') return null;
      throw translateCategory(err, fields.name);
    }
  }

  /** False if the prompt has no such category. */
  async deleteCategory(promptId: string, id: string): Promise<boolean> {
    try {
      await this.#db.promptCategory.delete({ where: { id, prompt_id: promptId } });
      return true;
    } catch (err) {
      if (errorCode(err) === 'P2025') return false;
      throw err;
    }
  }
}

function toPrompt(row: PromptRow): Prompt {
  return {
    id: row.id,
    name: row.name,
    text: row.text,
    isDefault: row.is_default,
    isPublished: row.is_published,
    categories: row.categories.map(toCategory),
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

function toCategory(row: CategoryRow): PromptCategory {
  return {
    id: row.id,
    promptId: row.prompt_id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

// https://www.prisma.io/docs/orm/reference/error-reference
function errorCode(err: unknown): string | undefined {
  return (err as { code?: string }).code;
}

/** The prompt's name is its only unique field besides the id. */
function translate(err: unknown, name: string | undefined): unknown {
  return errorCode(err) === 'P2002' ? new PromptError(409, `Промт «${name}» уже есть`) : err;
}

function translateCategory(err: unknown, name: string | undefined): unknown {
  return errorCode(err) === 'P2002' ? new PromptError(409, `В промте уже есть категория «${name}»`) : err;
}
