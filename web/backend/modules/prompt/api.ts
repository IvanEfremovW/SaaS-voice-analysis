// GET    /api/prompts?offset=&limit=               -> { prompts, total }  (all without offset/limit)
// GET    /api/prompts/options                      -> { prompts: [{ id, name, isDefault, isPublished }] }  (what an
//        analysis can be made with, the default first: published ones for admins, drafts too for the system admin)
// POST   /api/prompts              { name, text?, isPublished? }  -> 201 { prompt }  (the first prompt becomes the
//        default; isPublished: false makes a draft)
// GET    /api/prompts/:id                          -> { prompt }
// PATCH  /api/prompts/:id          { name?, text?, isDefault?, isPublished? } -> { prompt }  (409: the default prompt
//        can't become a draft, nor a draft the default)
// DELETE /api/prompts/:id                          -> 204  (409 for the default prompt)
// POST   /api/prompts/:id/categories       { name, description? }   -> 201 { category }
// PATCH  /api/prompts/:id/categories/:cid  { name?, description? }  -> { category }
// DELETE /api/prompts/:id/categories/:cid                          -> 204
//
// The system admin only (403 for others), except the options, which admins get too.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleRoutes, readJson, readPage, sendJson } from '#backend/infrastructure/http.ts';
import type { Route } from '#backend/infrastructure/http.ts';
import { authService } from '#backend/modules/auth/service.ts';
import { promptService } from './service.ts';

const routes: Route[] = [
  {
    method: 'GET',
    pattern: /^\/api\/prompts$/,
    handler: async (req, res, url) => sendJson(res, 200, await promptService.list(await authService.current(req), readPage(url))),
  },
  // Before /api/prompts/:id, which it would match too.
  {
    method: 'GET',
    pattern: /^\/api\/prompts\/options$/,
    handler: async (req, res) => sendJson(res, 200, { prompts: await promptService.options(await authService.current(req)) }),
  },
  {
    method: 'POST',
    pattern: /^\/api\/prompts$/,
    handler: async (req, res) => {
      const prompt = await promptService.create(await authService.current(req), await readJson(req));
      sendJson(res, 201, { prompt });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/prompts\/([^/]+)$/,
    handler: async (req, res, _, id) => sendJson(res, 200, { prompt: await promptService.get(await authService.current(req), id) }),
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/prompts\/([^/]+)$/,
    handler: async (req, res, _, id) => {
      sendJson(res, 200, { prompt: await promptService.update(await authService.current(req), id, await readJson(req)) });
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/prompts\/([^/]+)$/,
    handler: async (req, res, _, id) => {
      await promptService.delete(await authService.current(req), id);
      res.writeHead(204).end();
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/prompts\/([^/]+)\/categories$/,
    handler: async (req, res, _, id) => {
      const category = await promptService.addCategory(await authService.current(req), id, await readJson(req));
      sendJson(res, 201, { category });
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/prompts\/([^/]+)\/categories\/([^/]+)$/,
    handler: async (req, res, _, id, categoryId) => {
      const category = await promptService.updateCategory(await authService.current(req), id, categoryId, await readJson(req));
      sendJson(res, 200, { category });
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/prompts\/([^/]+)\/categories\/([^/]+)$/,
    handler: async (req, res, _, id, categoryId) => {
      await promptService.deleteCategory(await authService.current(req), id, categoryId);
      res.writeHead(204).end();
    },
  },
];

/** Answers the request and returns true if it is a prompt route, otherwise returns false. */
export function handlePromptRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  return handleRoutes(routes, req, res);
}
