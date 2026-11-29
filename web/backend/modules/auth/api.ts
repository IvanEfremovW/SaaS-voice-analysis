// POST /api/auth/login   { email, password }  -> { user }  (sets the session cookie; 401 if either is wrong)
// POST /api/auth/logout                       -> 204       (ends the session, clears the cookie)
//
// Every other /api route needs a live session (server.ts asks authService.guard).

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleRoutes, readJson, sendJson } from '#backend/infrastructure/http.ts';
import type { Route } from '#backend/infrastructure/http.ts';
import { authService } from './service.ts';

/** The routes that work without a session. */
export const PUBLIC_ROUTES = ['/api/auth/login', '/api/auth/logout'];

const routes: Route[] = [
  {
    method: 'POST',
    pattern: /^\/api\/auth\/login$/,
    handler: async (req, res) => sendJson(res, 200, { user: await authService.login(res, await readJson(req)) }),
  },
  {
    method: 'POST',
    pattern: /^\/api\/auth\/logout$/,
    handler: async (req, res) => {
      await authService.logout(req, res);
      res.writeHead(204).end();
    },
  },
];

/** Answers the request and returns true if it is an auth route, otherwise returns false. */
export function handleAuthRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  return handleRoutes(routes, req, res);
}
