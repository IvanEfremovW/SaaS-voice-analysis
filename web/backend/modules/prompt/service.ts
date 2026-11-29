import { dataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { checkSystemAdmin } from '#backend/modules/user/roles.ts';
import { PromptClient } from './client.ts';
import type { CategoryInput, Prompt, PromptCategory, PromptInput, PromptPage } from './entity.ts';
import type { ProviderCategory, ProviderPrompt } from './types.ts';

/** Prompts are seen and changed only by the system admin. data_provider checks the values and the rules (names, default). */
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

  async get(by: User, id: string): Promise<Prompt> {
    checkAdmin(by);
    return toPrompt(await this.#client.get(id));
  }

  async create(by: User, input: PromptInput): Promise<Prompt> {
    checkAdmin(by);
    return toPrompt(await this.#client.create(pick(input, ['name', 'text'])));
  }

  async update(by: User, id: string, input: PromptInput): Promise<Prompt> {
    checkAdmin(by);
    return toPrompt(await this.#client.update(id, pick(input, ['name', 'text', 'isDefault'])));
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
    categories: prompt.categories.map(toCategory),
    updatedAt: prompt.updatedAt,
  };
}

function toCategory(category: ProviderCategory): PromptCategory {
  return { id: category.id, name: category.name, description: category.description };
}

export const promptService = new PromptService(new PromptClient(dataProvider));
