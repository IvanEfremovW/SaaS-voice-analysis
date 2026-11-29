// GET    /api/me                                        -> { user }  (the logged-in user)
// GET    /api/users                                     -> { users }  (all of them, e.g. for a select)
// GET    /api/users?offset=&limit=                      -> { users, total }  (one page with each one's callCount;
//                                                          system admin only)
// POST   /api/users   { name, email, role, password }   -> 201 { user }  (system admin only; role USER or ADMIN)
// PUT    /api/users/:id/password   { password }         -> 204  (system admin only; ends the user's sessions)
// DELETE /api/users/:id                                 -> 204  (system admin only; 409 if the user still has calls)

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleRoutes, readJson, readPage, sendJson } from '#backend/infrastructure/http.ts';
import type { Route } from '#backend/infrastructure/http.ts';
import { authService } from '#backend/modules/auth/service.ts';
import { userService } from './service.ts';

const routes: Route[] = [
  {
    method: 'GET',
    pattern: /^\/api\/me$/,
    handler: async (req, res) => sendJson(res, 200, { user: await authService.current(req) }),
  },
  {
    method: 'GET',
    pattern: /^\/api\/users$/,
    handler: async (req, res, url) => {
      const page = readPage(url);
      if (!page) return sendJson(res, 200, { users: await userService.list() });
      sendJson(res, 200, await userService.page(await authService.current(req), page));
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/users$/,
    handler: async (req, res) => {
      sendJson(res, 201, { user: await userService.create(await authService.current(req), await readJson(req)) });
    },
  },
  {
    method: 'PUT',
    pattern: /^\/api\/users\/([^/]+)\/password$/,
    handler: async (req, res, _, id) => {
      await userService.setPassword(await authService.current(req), id, await readJson(req));
      res.writeHead(204).end();
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/users\/([^/]+)$/,
    handler: async (req, res, _, id) => {
      await userService.delete(await authService.current(req), id);
      res.writeHead(204).end();
    },
  },
];

/** Answers the request and returns true if it is a user route, otherwise returns false. */
export function handleUserRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  return handleRoutes(routes, req, res);
}
