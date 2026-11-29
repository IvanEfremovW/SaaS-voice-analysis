import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { DataProvider } from '#backend/infrastructure/data-provider.ts';
import type { HttpError } from '#backend/infrastructure/http.ts';
import { handlePromptRequest } from '#backend/modules/prompt/api.ts';
import { PromptClient } from '#backend/modules/prompt/client.ts';
import type { CategoryInput, PromptInput } from '#backend/modules/prompt/entity.ts';
import { PromptService, promptService } from '#backend/modules/prompt/service.ts';
import type { ProviderCategory, ProviderPrompt } from '#backend/modules/prompt/types.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { authService } from '#backend/modules/auth/service.ts';

const anna: User = { id: 'u1', name: 'Анна', email: 'anna@example.com', role: 'SYSTEM_ADMIN' };
const olga: User = { id: 'u3', name: 'Ольга', email: 'olga@example.com', role: 'ADMIN' };
const boris: User = { id: 'u2', name: 'Борис', email: 'boris@example.com', role: 'USER' };
const category: ProviderCategory = { id: 'cat1', name: 'Приветствие', description: '' };
const prompt: ProviderPrompt = {
  id: 'p1',
  name: 'Продажи',
  text: 'Оцени звонок.',
  isDefault: true,
  categories: [category],
  updatedAt: '2026-11-04T00:00:00.000Z',
};

class FakePromptClient extends PromptClient {
  sent: unknown[] = [];
  constructor() {
    super(new DataProvider('http://data-provider'));
  }
  override async list(): Promise<{ prompts: ProviderPrompt[]; total: number }> {
    return { prompts: [{ ...prompt, createdAt: 'x', extra: 'not for the browser' } as ProviderPrompt], total: 1 };
  }
  override async create(input: PromptInput): Promise<ProviderPrompt> {
    this.sent.push(input);
    return prompt;
  }
  override async update(_: string, input: PromptInput): Promise<ProviderPrompt> {
    this.sent.push(input);
    return prompt;
  }
  override async addCategory(_: string, input: CategoryInput): Promise<ProviderCategory> {
    this.sent.push(input);
    return category;
  }
}

describe('PromptService', () => {
  it('gives the system admin the prompts with only the fields the pages need', async () => {
    const page = await new PromptService(new FakePromptClient()).list(anna, { offset: '0', limit: '50' });
    assert.deepEqual(page, { prompts: [prompt], total: 1 });
  });

  it('sends on only the known fields', async () => {
    const client = new FakePromptClient();
    const service = new PromptService(client);
    await service.create(anna, { name: 'Продажи', isDefault: true, extra: 1 } as PromptInput);
    await service.update(anna, 'p1', { text: 'Новый текст', isDefault: true });
    await service.addCategory(anna, 'p1', { name: 'Тон', description: '', promptId: 'p9' } as CategoryInput);
    assert.deepEqual(client.sent, [{ name: 'Продажи' }, { text: 'Новый текст', isDefault: true }, { name: 'Тон', description: '' }]);
  });

  it('refuses everyone but the system admin, admins too', async () => {
    const service = new PromptService(new FakePromptClient());
    const forbidden = (err: HttpError) => err.status === 403;
    await assert.rejects(service.list(olga), forbidden);
    await assert.rejects(service.list(boris), forbidden);
    await assert.rejects(service.create(boris, { name: 'x' }), forbidden);
    await assert.rejects(service.deleteCategory(boris, 'p1', 'cat1'), forbidden);
  });
});

let base: string;
let server: http.Server;

before(async () => {
  server = http.createServer(async (req, res) => {
    if (!(await handlePromptRequest(req, res))) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
afterEach(() => mock.restoreAll());

describe('prompt routes', () => {
  it('POST /api/prompts creates a prompt as the current user (201)', async () => {
    mock.method(authService, 'current', async () => anna);
    const create = mock.method(promptService, 'create', async () => prompt);
    const res = await fetch(`${base}/api/prompts`, { method: 'POST', body: JSON.stringify({ name: 'Продажи' }) });
    assert.equal(res.status, 201);
    assert.deepEqual((await res.json()).prompt, prompt);
    assert.deepEqual(create.mock.calls[0]?.arguments, [anna, { name: 'Продажи' }]);
  });

  it('category routes pass the prompt and the category', async () => {
    mock.method(authService, 'current', async () => anna);
    const update = mock.method(promptService, 'updateCategory', async () => category);
    const remove = mock.method(promptService, 'deleteCategory', async () => {});
    const body = JSON.stringify({ name: 'Тон' });
    assert.equal((await fetch(`${base}/api/prompts/p1/categories/cat1`, { method: 'PATCH', body })).status, 200);
    assert.equal((await fetch(`${base}/api/prompts/p1/categories/cat1`, { method: 'DELETE' })).status, 204);
    assert.deepEqual(update.mock.calls[0]?.arguments, [anna, 'p1', 'cat1', { name: 'Тон' }]);
    assert.deepEqual(remove.mock.calls[0]?.arguments, [anna, 'p1', 'cat1']);
  });

  it('answers 403 to a user who is not the system admin', async () => {
    mock.method(authService, 'current', async () => boris);
    const res = await fetch(`${base}/api/prompts`);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'Промты доступны только системному администратору');
  });
});
