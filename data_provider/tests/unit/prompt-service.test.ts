import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { PromptError } from '#app/modules/data/prompt/entity.ts';
import type { CreatePromptInput, Prompt, PromptCategory, UpdatePromptInput } from '#app/modules/data/prompt/entity.ts';
import { PromptRepository } from '#app/modules/data/prompt/repository.ts';
import { PromptService } from '#app/modules/data/prompt/service.ts';
import type { CategoryFields, NewPrompt, PromptChange } from '#app/modules/data/prompt/types.ts';

const NOW = '2026-11-01T10:00:00.000Z';

class FakePrompts extends PromptRepository {
  prompts = new Map<string, Prompt>();
  next = 1;
  constructor() {
    super({} as DatabaseClient);
  }
  #category(promptId: string, fields: CategoryFields): PromptCategory {
    return { id: `cat${this.next++}`, promptId, ...fields, createdAt: NOW, updatedAt: NOW };
  }
  override async create({ categories, ...fields }: NewPrompt): Promise<Prompt> {
    const id = `p${this.next++}`;
    const prompt = { id, ...fields, categories: categories.map((c) => this.#category(id, c)), createdAt: NOW, updatedAt: NOW };
    this.prompts.set(id, prompt);
    return prompt;
  }
  override async findById(id: string) {
    return this.prompts.get(id) ?? null;
  }
  filters: unknown[] = [];
  override async list(page?: unknown, filter: unknown = {}) {
    this.filters.push(filter);
    return { prompts: [...this.prompts.values()], total: this.prompts.size };
  }
  override async findDefault() {
    return [...this.prompts.values()].find((p) => p.isDefault) ?? null;
  }
  override async update(id: string, change: PromptChange) {
    const prompt = this.prompts.get(id);
    if (!prompt) return null;
    this.prompts.set(id, { ...prompt, ...change });
    return this.prompts.get(id)!;
  }
  override async setDefault(id: string) {
    if (!this.prompts.has(id)) return null;
    for (const prompt of this.prompts.values()) this.prompts.set(prompt.id, { ...prompt, isDefault: prompt.id === id });
    return this.prompts.get(id)!;
  }
  override async delete(id: string) {
    return this.prompts.delete(id);
  }
  override async createCategory(promptId: string, fields: CategoryFields) {
    const prompt = this.prompts.get(promptId);
    if (!prompt) return null;
    const category = this.#category(promptId, fields);
    prompt.categories.push(category);
    return category;
  }
  override async updateCategory(promptId: string, id: string, fields: Partial<CategoryFields>) {
    const categories = this.prompts.get(promptId)?.categories ?? [];
    const index = categories.findIndex((c) => c.id === id);
    if (index === -1) return null;
    categories[index] = { ...categories[index]!, ...fields };
    return categories[index];
  }
  override async deleteCategory(promptId: string, id: string) {
    const prompt = this.prompts.get(promptId);
    const before = prompt?.categories.length;
    if (prompt) prompt.categories = prompt.categories.filter((c) => c.id !== id);
    return prompt !== undefined && prompt.categories.length !== before;
  }
}

const isPromptError = (status: number) => (err: unknown) => err instanceof PromptError && err.status === status;

describe('PromptService: drafts', () => {
  it('publishes a prompt unless asked for a draft; the first one, the default, can\'t be a draft', async () => {
    const service = new PromptService(new FakePrompts());
    await assert.rejects(service.create({ name: 'Черновик', isPublished: false }), isPromptError(409));
    const first = await service.create({ name: 'Продажи' });
    assert.deepEqual([first.isDefault, first.isPublished], [true, true]);
    const draft = await service.create({ name: 'Техника', isPublished: false });
    assert.deepEqual([draft.isDefault, draft.isPublished], [false, false]);
    await assert.rejects(service.create({ name: 'Ещё', isPublished: 'no' as never }), isPromptError(400));
  });

  it('keeps the default prompt published', async () => {
    const service = new PromptService(new FakePrompts());
    const first = await service.create({ name: 'Продажи' });
    const draft = await service.create({ name: 'Техника', isPublished: false });
    await assert.rejects(service.update(first.id, { isPublished: false }), isPromptError(409));
    await assert.rejects(service.update(draft.id, { isDefault: true }), isPromptError(409));
    // Publishing it in the same request is fine.
    const published = await service.update(draft.id, { isPublished: true, isDefault: true });
    assert.deepEqual([published.isDefault, published.isPublished], [true, true]);
    // The old default can become a draft now.
    assert.equal((await service.update(first.id, { isPublished: false })).isPublished, false);
  });

  it('lists all prompts, or only the published ones or the drafts', async () => {
    const prompts = new FakePrompts();
    const service = new PromptService(prompts);
    await service.list();
    await service.list({ published: 'true' });
    await service.list({ published: 'false' });
    assert.deepEqual(prompts.filters, [{}, { published: true }, { published: false }]);
    await assert.rejects(service.list({ published: 'yes' }), isPromptError(400));
  });
});

describe('PromptService', () => {
  it('makes the first prompt the default one, and only the first', async () => {
    const service = new PromptService(new FakePrompts());
    await assert.rejects(service.getDefault(), isPromptError(404));

    const first = await service.create({ name: 'Продажи' });
    const second = await service.create({ name: 'Поддержка' });
    assert.equal(first.isDefault, true);
    assert.equal(second.isDefault, false);
    assert.equal((await service.getDefault()).id, first.id);
  });

  it('trims the fields and creates the categories in the given order', async () => {
    const service = new PromptService(new FakePrompts());
    const prompt = await service.create({
      name: ' Продажи ',
      text: ' Оцени звонок. ',
      categories: [{ name: ' Вежливость ', description: ' Здоровается ли ' }, { name: 'Решение вопроса' }],
    });
    assert.equal(prompt.name, 'Продажи');
    assert.equal(prompt.text, 'Оцени звонок.');
    assert.deepEqual(
      prompt.categories.map(({ name, description }) => ({ name, description })),
      [{ name: 'Вежливость', description: 'Здоровается ли' }, { name: 'Решение вопроса', description: '' }],
    );
  });

  it('rejects invalid prompts with 400', async () => {
    const service = new PromptService(new FakePrompts());
    const invalid: unknown[] = [
      null,
      [],
      {},
      { name: '  ' },
      { name: 'P', text: 5 },
      { name: 'P', categories: {} },
      { name: 'P', categories: [{ name: '' }] },
      { name: 'P', categories: [{ name: 'A', description: 1 }] },
      { name: 'P', categories: [{ name: 'A' }, { name: ' A ' }] },
    ];
    for (const input of invalid) {
      await assert.rejects(service.create(input as CreatePromptInput), isPromptError(400), JSON.stringify(input));
    }
  });

  it('changes the name and text, and isDefault: true moves the default', async () => {
    const service = new PromptService(new FakePrompts());
    const first = await service.create({ name: 'Продажи' });
    const second = await service.create({ name: 'Поддержка' });

    const updated = await service.update(second.id, { text: 'Новый текст', isDefault: true });
    assert.equal(updated.text, 'Новый текст');
    assert.equal(updated.isDefault, true);
    assert.equal((await service.get(first.id)).isDefault, false);

    await assert.rejects(service.update(second.id, { isDefault: false }), isPromptError(400));
    await assert.rejects(service.update(second.id, { name: '' }), isPromptError(400));
    await assert.rejects(service.update(second.id, null as unknown as UpdatePromptInput), isPromptError(400));
    await assert.rejects(service.update('nope', { isDefault: true }), isPromptError(404));
  });

  it('refuses to delete the default prompt, deletes another one', async () => {
    const service = new PromptService(new FakePrompts());
    const first = await service.create({ name: 'Продажи' });
    const second = await service.create({ name: 'Поддержка' });

    await assert.rejects(service.delete(first.id), isPromptError(409));
    await service.delete(second.id);
    await assert.rejects(service.get(second.id), isPromptError(404));
    await assert.rejects(service.delete('nope'), isPromptError(404));
  });

  it('adds, renames and deletes categories', async () => {
    const service = new PromptService(new FakePrompts());
    const { id } = await service.create({ name: 'Продажи' });

    const category = await service.addCategory(id, { name: ' Вежливость ' });
    assert.equal(category.name, 'Вежливость');
    assert.equal(category.description, '');

    const renamed = await service.updateCategory(id, category.id, { name: 'Тон', description: 'Спокоен ли' });
    assert.deepEqual([renamed.name, renamed.description], ['Тон', 'Спокоен ли']);

    await service.deleteCategory(id, category.id);
    assert.deepEqual((await service.get(id)).categories, []);
  });

  it('answers 404 for an unknown prompt or category, 400 for an invalid category', async () => {
    const service = new PromptService(new FakePrompts());
    const { id } = await service.create({ name: 'Продажи' });

    await assert.rejects(service.addCategory('nope', { name: 'A' }), isPromptError(404));
    await assert.rejects(service.addCategory(id, { name: '' }), isPromptError(400));
    await assert.rejects(service.updateCategory(id, 'nope', { name: 'A' }), isPromptError(404));
    await assert.rejects(service.updateCategory(id, 'nope', { description: 2 } as never), isPromptError(400));
    await assert.rejects(service.deleteCategory(id, 'nope'), isPromptError(404));
  });
});
