import type { DataProvider } from '#backend/infrastructure/data-provider.ts';
import type { CategoryInput, PromptInput } from './entity.ts';
import type { ProviderCategory, ProviderPrompt } from './types.ts';

/** The prompt routes of data_provider. Its 4xx answers (e.g. 409: the name is taken) are passed on as they are. */
export class PromptClient {
  #dataProvider: DataProvider;

  constructor(dataProvider: DataProvider) {
    this.#dataProvider = dataProvider;
  }

  /** All prompts, or one page of them, with the number of all prompts. */
  /** published: "true" for only the published prompts. */
  async list(page?: { offset?: string; limit?: string }, published?: 'true'): Promise<{ prompts: ProviderPrompt[]; total: number }> {
    return this.#dataProvider.get<{ prompts: ProviderPrompt[]; total: number }>('/prompts', { ...page, published });
  }

  async get(id: string): Promise<ProviderPrompt> {
    return (await this.#dataProvider.get<{ prompt: ProviderPrompt }>(`/prompts/${encodeURIComponent(id)}`)).prompt;
  }

  async create(input: PromptInput): Promise<ProviderPrompt> {
    return (await this.#dataProvider.send<{ prompt: ProviderPrompt }>('POST', '/prompts', input)).prompt;
  }

  async update(id: string, input: PromptInput): Promise<ProviderPrompt> {
    return (await this.#dataProvider.send<{ prompt: ProviderPrompt }>('PATCH', `/prompts/${encodeURIComponent(id)}`, input)).prompt;
  }

  async delete(id: string): Promise<void> {
    await this.#dataProvider.send('DELETE', `/prompts/${encodeURIComponent(id)}`);
  }

  async addCategory(promptId: string, input: CategoryInput): Promise<ProviderCategory> {
    const path = `/prompts/${encodeURIComponent(promptId)}/categories`;
    return (await this.#dataProvider.send<{ category: ProviderCategory }>('POST', path, input)).category;
  }

  async updateCategory(promptId: string, id: string, input: CategoryInput): Promise<ProviderCategory> {
    const path = `/prompts/${encodeURIComponent(promptId)}/categories/${encodeURIComponent(id)}`;
    return (await this.#dataProvider.send<{ category: ProviderCategory }>('PATCH', path, input)).category;
  }

  async deleteCategory(promptId: string, id: string): Promise<void> {
    await this.#dataProvider.send('DELETE', `/prompts/${encodeURIComponent(promptId)}/categories/${encodeURIComponent(id)}`);
  }
}
