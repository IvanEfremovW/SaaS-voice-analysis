// POST   /prompts                        { name, text?, isPublished?, categories?: [{ name, description? }] }
//                                                                        -> 201 { prompt }
// GET    /prompts?offset=&limit=&published=                             -> { prompts, total }  (by name; all
//                                                                           without offset/limit; published=true:
//                                                                           only the ones admins choose from)
// GET    /prompts/default                                               -> { prompt }   (404 if there are no prompts)
// GET    /prompts/:id                                                   -> { prompt }
// PATCH  /prompts/:id                    { name?, text?, isPublished?, isDefault? } -> { prompt }
// DELETE /prompts/:id                                                   -> 204 (409 for the default prompt)
// POST   /prompts/:id/categories         { name, description? }         -> 201 { category }
// PATCH  /prompts/:id/categories/:catId  { name?, description? }        -> { category }
// DELETE /prompts/:id/categories/:catId                                 -> 204
//
// A prompt comes with its categories, in the order they were added. Names of prompts, and of the
// categories within a prompt, are unique (409). The first prompt becomes the default one;
// PATCH { isDefault: true } makes another one the default instead. isPublished: false makes a prompt a draft,
// which admins can't choose; the default prompt is always published (409 otherwise).
// This service doesn't know who is logged in: the caller (the web backend) lets only admins change prompts.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { readPage } from '#app/infrastructure/page.ts';
import { PromptError } from './entity.ts';
import { promptService } from './service.ts';

type Route = {
  method: string;
  pattern: RegExp;
  /** ids: the decoded groups of the pattern, e.g. [promptId, categoryId] */
  handler: (req: IncomingMessage, res: ServerResponse, ids: string[]) => Promise<void>;
};

const routes: Route[] = [
  {
    method: 'POST',
    pattern: /^\/prompts$/,
    handler: async (req, res) => sendJson(res, 201, { prompt: await promptService.create(await readJson(req)) }),
  },
  {
    method: 'GET',
    pattern: /^\/prompts$/,
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const published = url.searchParams.get('published') ?? undefined;
      sendJson(res, 200, await promptService.list({ ...readPage(url), ...(published !== undefined && { published }) }));
    },
  },
  // Before /prompts/:id, which it would match too.
  {
    method: 'GET',
    pattern: /^\/prompts\/default$/,
    handler: async (_, res) => sendJson(res, 200, { prompt: await promptService.getDefault() }),
  },
  {
    method: 'GET',
    pattern: /^\/prompts\/([^/]+)$/,
    handler: async (_, res, [id]) => sendJson(res, 200, { prompt: await promptService.get(id!) }),
  },
  {
    method: 'PATCH',
    pattern: /^\/prompts\/([^/]+)$/,
    handler: async (req, res, [id]) => sendJson(res, 200, { prompt: await promptService.update(id!, await readJson(req)) }),
  },
  {
    method: 'DELETE',
    pattern: /^\/prompts\/([^/]+)$/,
    handler: async (_, res, [id]) => {
      await promptService.delete(id!);
      res.writeHead(204).end();
    },
  },
  {
    method: 'POST',
    pattern: /^\/prompts\/([^/]+)\/categories$/,
    handler: async (req, res, [promptId]) => {
      sendJson(res, 201, { category: await promptService.addCategory(promptId!, await readJson(req)) });
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/prompts\/([^/]+)\/categories\/([^/]+)$/,
    handler: async (req, res, [promptId, id]) => {
      sendJson(res, 200, { category: await promptService.updateCategory(promptId!, id!, await readJson(req)) });
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/prompts\/([^/]+)\/categories\/([^/]+)$/,
    handler: async (_, res, [promptId, id]) => {
      await promptService.deleteCategory(promptId!, id!);
      res.writeHead(204).end();
    },
  },
];

/** Answers the request and returns true if it is a prompt route, otherwise returns false. */
export async function handlePromptRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  for (const route of routes) {
    const match = route.pattern.exec(url.pathname);
    if (!match || route.method !== req.method) continue;
    try {
      await route.handler(req, res, match.slice(1).map((id) => decodeURIComponent(id)));
    } catch (err) {
      const status = err instanceof PromptError ? err.status : 500;
      if (status === 500) console.error(err);
      sendJson(res, status, { error: status === 500 ? 'Внутренняя ошибка сервера' : (err as Error).message });
    }
    return true;
  }
  return false;
}

async function readJson(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new PromptError(400, 'Тело запроса должно быть корректным JSON');
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
