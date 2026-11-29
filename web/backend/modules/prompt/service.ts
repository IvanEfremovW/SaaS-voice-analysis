import { dataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { canReview, checkSystemAdmin } from '#backend/modules/user/roles.ts';
import { PromptClient } from './client.ts';
import type { CategoryInput, Prompt, PromptCategory, PromptInput, PromptOption, PromptPage } from './entity.ts';
import type { ProviderCategory, ProviderPrompt } from './types.ts';

/**
 * Prompts are seen and changed only by the system admin; admins only choose one for an analysis, by name.
 * data_provider checks the values and the rules (names, the default prompt, drafts).
 */
export class PromptService {
  #client: PromptClient;

  constructor(client: PromptClient) {
    this.#client = client;
  }

  /** All prompts, or one page of them. */
  async list(by: User, page?: { offset?: string; limit?: string }): Promise<PromptPage> {
    checkAdmin(by);
    const { prompts, total } = await this.#client.list(page);
    return { prompts: prompts.map(toPrompt), total };
  }

  /**
   * What an analysis can be made with, the default first: admins choose from the published prompts, the
   * system admin from all of them, to try a draft before publishing it. Names only, not the texts.
   */
  async options(by: User): Promise<PromptOption[]> {
    if (!canReview(by)) throw new HttpError(403, 'Выбирать промт для анализа может только администратор');
    const { prompts } = await this.#client.list(undefined, by.role === 'SYSTEM_ADMIN' ? undefined : 'true');
    return prompts
      .map(({ id, name, isDefault, isPublished }) => ({ id, name, isDefault, isPublished }))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  }

  async get(by: User, id: string): Promise<Prompt> {
    checkAdmin(by);
    return toPrompt(await this.#client.get(id));
  }

  async create(by: User, input: PromptInput): Promise<Prompt> {
    checkAdmin(by);
    return toPrompt(await this.#client.create(pick(input, ['name', 'text', 'isPublished'])));
  }

  async update(by: User, id: string, input: PromptInput): Promise<Prompt> {
    checkAdmin(by);
    return toPrompt(await this.#client.update(id, pick(input, ['name', 'text', 'isDefault', 'isPublished'])));
  }

  async delete(by: User, id: string): Promise<void> {
    checkAdmin(by);
    await this.#client.delete(id);
  }

  async addCategory(by: User, promptId: string, input: CategoryInput): Promise<PromptCategory> {
    checkAdmin(by);
    return toCategory(await this.#client.addCategory(promptId, pick(input, ['name', 'description'])));
  }

  async updateCategory(by: User, promptId: string, id: string, input: CategoryInput): Promise<PromptCategory> {
    checkAdmin(by);
    return toCategory(await this.#client.updateCategory(promptId, id, pick(input, ['name', 'description'])));
  }

  async deleteCategory(by: User, promptId: string, id: string): Promise<void> {
    checkAdmin(by);
    await this.#client.deleteCategory(promptId, id);
  }
}

function checkAdmin(by: User): void {
  checkSystemAdmin(by, 'Промты доступны только системному администратору');
}

/** Only the known fields go on to data_provider. */
function pick<T extends object, K extends keyof T>(input: T, keys: K[]): Pick<T, K> {
  if (typeof input !== 'object' || input === null) throw new HttpError(400, 'Тело запроса должно быть JSON-объектом');
  return Object.fromEntries(keys.filter((key) => input[key] !== undefined).map((key) => [key, input[key]])) as Pick<T, K>;
}

function toPrompt(prompt: ProviderPrompt): Prompt {
  return {
    id: prompt.id,
    name: prompt.name,
    text: prompt.text,
    isDefault: prompt.isDefault,
    isPublished: prompt.isPublished,
    categories: prompt.categories.map(toCategory),
    updatedAt: prompt.updatedAt,
  };
}

function toCategory(category: ProviderCategory): PromptCategory {
  return { id: category.id, name: category.name, description: category.description };
}

export const promptService = new PromptService(new PromptClient(dataProvider));
