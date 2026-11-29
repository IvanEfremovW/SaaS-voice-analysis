import { database } from '#app/infrastructure/database.ts';
import { checkPage } from '#app/infrastructure/page.ts';
import { PromptError } from './entity.ts';
import type {
  CategoryInput,
  CreatePromptInput,
  Prompt,
  PromptCategory,
  PromptPage,
  UpdateCategoryInput,
  UpdatePromptInput,
} from './entity.ts';
import { PromptRepository } from './repository.ts';
import type { CategoryFields, PromptChange, PromptFilter } from './types.ts';

export class PromptService {
  #prompts: PromptRepository;

  constructor(prompts: PromptRepository) {
    this.#prompts = prompts;
  }

  /**
   * The first prompt becomes the default one, so there always is one once any prompt exists; being the default,
   * it can't be a draft. Others are published unless isPublished: false makes them drafts.
   */
  async create(input: CreatePromptInput): Promise<Prompt> {
    checkObject(input);
    const name = requiredText(input.name, 'name');
    const text = input.text === undefined ? '' : checkText(input.text, 'text');
    const isPublished = input.isPublished === undefined ? true : checkBoolean(input.isPublished, 'isPublished');
    const categories = checkCategories(input.categories ?? []);
    const isDefault = (await this.#prompts.findDefault()) === null;
    if (isDefault && !isPublished) fail(409, 'Первый промт становится промтом по умолчанию и не может быть черновиком');
    return this.#prompts.create({ name, text, isDefault, isPublished, categories });
  }

  async get(id: string): Promise<Prompt> {
    return (await this.#prompts.findById(id)) ?? notFound(id);
  }

  /** The prompt new analyses are made with. */
  async getDefault(): Promise<Prompt> {
    return (await this.#prompts.findDefault()) ?? fail(404, 'Промта по умолчанию нет: сначала создайте промт');
  }

  /**
   * All prompts when no offset or limit is given, otherwise one page of them; by name.
   * published: "true" gives only the published ones (what admins choose from), "false" only the drafts.
   */
  async list(query: { offset?: number; limit?: number; published?: string } = {}): Promise<PromptPage> {
    const filter: PromptFilter = {};
    if (query.published !== undefined) {
      if (query.published !== 'true' && query.published !== 'false') fail(400, 'Поле "published" должно быть true или false');
      filter.published = query.published === 'true';
    }
    if (query.offset === undefined && query.limit === undefined) return this.#prompts.list(undefined, filter);
    return this.#prompts.list(checkPage(query, (message) => fail(400, message)), filter);
  }

  /**
   * Changes the name or text, publishes the prompt or makes it a draft, and with isDefault: true makes it the
   * default one. A prompt stops being the default only when another one becomes it, so isDefault: false is
   * refused. The default prompt is always published: it can't become a draft, and a draft can't become it
   * (unless the same request publishes it).
   */
  async update(id: string, input: UpdatePromptInput): Promise<Prompt> {
    checkObject(input);
    const change: PromptChange = {};
    if (input.name !== undefined) change.name = requiredText(input.name, 'name');
    if (input.text !== undefined) change.text = checkText(input.text, 'text');
    if (input.isPublished !== undefined) change.isPublished = checkBoolean(input.isPublished, 'isPublished');
    if (input.isDefault !== undefined && input.isDefault !== true) {
      fail(400, 'Поле "isDefault" может быть только true: промт перестаёт быть промтом по умолчанию, когда им становится другой');
    }
    if (change.isPublished === false || input.isDefault) {
      const current = await this.get(id);
      if (current.isDefault && change.isPublished === false) {
        fail(409, 'Промт по умолчанию нельзя сделать черновиком: сначала сделайте промтом по умолчанию другой');
      }
      if (input.isDefault && !(change.isPublished ?? current.isPublished)) {
        fail(409, 'Черновик нельзя сделать промтом по умолчанию: сначала опубликуйте его');
      }
    }

    const prompt = (await this.#prompts.update(id, change)) ?? notFound(id);
    if (!input.isDefault || prompt.isDefault) return prompt;
    return (await this.#prompts.setDefault(id)) ?? notFound(id);
  }

  /** Analyses made with the prompt stay, without a prompt. */
  async delete(id: string): Promise<void> {
    if ((await this.get(id)).isDefault) {
      fail(409, 'Промт по умолчанию нельзя удалить: сначала сделайте промтом по умолчанию другой');
    }
    if (!(await this.#prompts.delete(id))) notFound(id);
  }

  async addCategory(promptId: string, input: CategoryInput): Promise<PromptCategory> {
    return (await this.#prompts.createCategory(promptId, checkCategory(input))) ?? notFound(promptId);
  }

  /** Renames the category or changes its description. */
  async updateCategory(promptId: string, id: string, input: UpdateCategoryInput): Promise<PromptCategory> {
    checkObject(input);
    const fields: Partial<CategoryFields> = {};
    if (input.name !== undefined) fields.name = requiredText(input.name, 'name');
    if (input.description !== undefined) fields.description = checkText(input.description, 'description');
    return (await this.#prompts.updateCategory(promptId, id, fields)) ?? categoryNotFound(promptId, id);
  }

  async deleteCategory(promptId: string, id: string): Promise<void> {
    if (!(await this.#prompts.deleteCategory(promptId, id))) categoryNotFound(promptId, id);
  }
}

function checkCategories(categories: unknown): CategoryFields[] {
  if (!Array.isArray(categories)) fail(400, 'Поле "categories" должно быть списком');
  const checked = categories.map(checkCategory);
  const names = new Set<string>();
  for (const { name } of checked) {
    if (names.has(name)) fail(400, `Категория «${name}» указана дважды`);
    names.add(name);
  }
  return checked;
}

function checkCategory(input: unknown): CategoryFields {
  checkObject(input);
  const { name, description } = input as CategoryInput;
  return {
    name: requiredText(name, 'name'),
    description: description === undefined ? '' : checkText(description, 'description'),
  };
}

function checkBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') fail(400, `Поле "${field}" должно быть true или false`);
  return value;
}

function checkObject(input: unknown): void {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) fail(400, 'Тело запроса должно быть JSON-объектом');
}

/** A string, without surrounding whitespace; may be empty. */
function checkText(value: unknown, field: string): string {
  if (typeof value !== 'string') fail(400, `Поле "${field}" должно быть строкой`);
  return value.trim();
}

function requiredText(value: unknown, field: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) fail(400, `Поле "${field}" должно быть непустой строкой`);
  return text;
}

function notFound(id: string): never {
  return fail(404, `Промт ${id} не найден`);
}

function categoryNotFound(promptId: string, id: string): never {
  return fail(404, `У промта ${promptId} нет категории ${id}`);
}

function fail(status: number, message: string): never {
  throw new PromptError(status, message);
}

export const promptService = new PromptService(new PromptRepository(database));
