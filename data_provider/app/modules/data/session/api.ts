// POST   /sessions          { userId }  -> 201 { session, token }  (the token is given only here)
// POST   /sessions/resolve  { token }   -> { session, user }       (401 if unknown or ended; the session lasts on)
// DELETE /sessions/:id                  -> 204                     (logout)
//
// A session lasts 7 days since it was last used. Only the token's sha256 is stored. A user's sessions end
// when they get a new password (PUT /users/:id/password) or are deleted.
// This service doesn't check passwords here: the caller (web) logs a user in after POST /users/check-password.
// The token goes in the body, not the URL, so it doesn't end up in logs.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { SessionError } from './entity.ts';
import { sessionService } from './service.ts';

type Route = {
  method: string;
  pattern: RegExp;
  handler: (req: IncomingMessage, res: ServerResponse, id: string) => Promise<void>;
};

const routes: Route[] = [
  {
    method: 'POST',
    pattern: /^\/sessions$/,
    handler: async (req, res) => sendJson(res, 201, await sessionService.create(await readJson(req))),
  },
  {
    method: 'POST',
    pattern: /^\/sessions\/resolve$/,
    handler: async (req, res) => sendJson(res, 200, await sessionService.resolve(await readJson(req))),
  },
  {
    method: 'DELETE',
    pattern: /^\/sessions\/([^/]+)$/,
    handler: async (_, res, id) => {
      await sessionService.delete(id);
      res.writeHead(204).end();
    },
  },
];

/** Answers the request and returns true if it is a session route, otherwise returns false. */
export async function handleSessionRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  for (const route of routes) {
    const match = route.pattern.exec(url.pathname);
    if (!match || route.method !== req.method) continue;
    try {
      await route.handler(req, res, decodeURIComponent(match[1] ?? ''));
    } catch (err) {
      const status = err instanceof SessionError ? err.status : 500;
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
    throw new SessionError(400, 'Тело запроса должно быть корректным JSON');
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
