import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it, mock } from 'node:test';
import { handlePromptRequest } from '#app/modules/data/prompt/api.ts';
import { PromptError } from '#app/modules/data/prompt/entity.ts';
import type { Prompt, PromptCategory } from '#app/modules/data/prompt/entity.ts';
import { promptService } from '#app/modules/data/prompt/service.ts';

const NOW = '2026-11-01T10:00:00.000Z';
const category: PromptCategory = { id: 'cat1', promptId: 'p1', name: 'Вежливость', description: '', createdAt: NOW, updatedAt: NOW };
const prompt: Prompt = {
  id: 'p1',
  name: 'Продажи',
  text: '',
  isDefault: true,
  isPublished: true,
  categories: [category],
  createdAt: NOW,
  updatedAt: NOW,
};

let base: string;
let server: http.Server;
let handled: boolean;

before(async () => {
  server = http.createServer(async (req, res) => {
    handled = await handlePromptRequest(req, res);
    if (!handled) res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
afterEach(() => mock.restoreAll());

const send = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, { method, ...(body !== undefined && { body: JSON.stringify(body) }) });

describe('prompt routes', () => {
  it('POST /prompts creates a prompt (201)', async () => {
    const create = mock.method(promptService, 'create', async () => prompt);
    const res = await send('POST', '/prompts', { name: 'Продажи' });
    assert.equal(res.status, 201);
    assert.deepEqual((await res.json()).prompt, prompt);
    assert.deepEqual(create.mock.calls[0]?.arguments, [{ name: 'Продажи' }]);
  });

  it('GET /prompts passes the page and the published filter on', async () => {
    const list = mock.method(promptService, 'list', async () => ({ prompts: [prompt], total: 1 }));
    await send('GET', '/prompts?published=true');
    await send('GET', '/prompts?offset=0&limit=50');
    assert.deepEqual(list.mock.calls.map((call) => call.arguments[0]), [{ published: 'true' }, { offset: 0, limit: 50 }]);
  });

  it('GET /prompts/default is not taken for a prompt id', async () => {
    mock.method(promptService, 'getDefault', async () => prompt);
    const get = mock.method(promptService, 'get', async () => prompt);
    const res = await send('GET', '/prompts/default');
    assert.deepEqual((await res.json()).prompt, prompt);
    assert.equal(get.mock.callCount(), 0);
  });

  it('PATCH and DELETE /prompts/:id pass the id', async () => {
    const update = mock.method(promptService, 'update', async () => prompt);
    const remove = mock.method(promptService, 'delete', async () => {});
    assert.equal((await send('PATCH', '/prompts/p1', { isDefault: true })).status, 200);
    assert.equal((await send('DELETE', '/prompts/p1')).status, 204);
    assert.deepEqual(update.mock.calls[0]?.arguments, ['p1', { isDefault: true }]);
    assert.deepEqual(remove.mock.calls[0]?.arguments, ['p1']);
  });

  it('category routes pass the prompt id and the category id', async () => {
    const add = mock.method(promptService, 'addCategory', async () => category);
    const update = mock.method(promptService, 'updateCategory', async () => category);
    const remove = mock.method(promptService, 'deleteCategory', async () => {});

    const created = await send('POST', '/prompts/p1/categories', { name: 'Вежливость' });
    assert.equal(created.status, 201);
    assert.deepEqual((await created.json()).category, category);
    assert.equal((await send('PATCH', '/prompts/p1/categories/cat1', { name: 'Тон' })).status, 200);
    assert.equal((await send('DELETE', '/prompts/p1/categories/cat1')).status, 204);

    assert.deepEqual(add.mock.calls[0]?.arguments, ['p1', { name: 'Вежливость' }]);
    assert.deepEqual(update.mock.calls[0]?.arguments, ['p1', 'cat1', { name: 'Тон' }]);
    assert.deepEqual(remove.mock.calls[0]?.arguments, ['p1', 'cat1']);
  });

  it('answers with the status of a PromptError, and 400 for a broken body', async () => {
    mock.method(promptService, 'delete', async () => Promise.reject(new PromptError(409, 'Промт по умолчанию нельзя удалить')));
    const res = await send('DELETE', '/prompts/p1');
    assert.equal(res.status, 409);
    assert.equal((await res.json()).error, 'Промт по умолчанию нельзя удалить');

    const broken = await fetch(`${base}/prompts`, { method: 'POST', body: '{oops' });
    assert.equal(broken.status, 400);
  });

  it('leaves other routes to the caller', async () => {
    await send('GET', '/calls');
    assert.equal(handled, false);
  });
});
