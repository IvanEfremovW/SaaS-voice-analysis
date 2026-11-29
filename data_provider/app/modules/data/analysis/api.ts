// POST   /analyses  { callId, promptId?, scores, summary }  -> 201 { analysis }
// GET    /analyses?callId=<call id>                       -> { analyses }
// GET    /analyses/:id                                    -> { analysis }
// DELETE /analyses/:id                                    -> 204
//
// scores: [{ "category": "Вежливость", "score": 8, ...any other fields }], a whole score from 0 to 10 per category.
// The analysis gets the call's current transcription (409 if it has none) and its rating: the share of the
// possible score, from 0 to 1 (scores 8 and 6 give 14 / 20 = 0.7).
// A call has at most one analysis; deleting the call's transcription deletes it.

import type { IncomingMessage, ServerResponse } from 'node:http';
import { AnalysisError } from './entity.ts';
import { analysisService } from './service.ts';

type Route = {
  method: string;
  pattern: RegExp;
  handler: (req: IncomingMessage, res: ServerResponse, url: URL, id: string) => Promise<void>;
};

const routes: Route[] = [
  {
    method: 'POST',
    pattern: /^\/analyses$/,
    handler: async (req, res) => sendJson(res, 201, { analysis: await analysisService.create(await readJson(req)) }),
  },
  {
    method: 'GET',
    pattern: /^\/analyses$/,
    handler: async (_, res, url) => {
      const callId = url.searchParams.get('callId') ?? undefined;
      sendJson(res, 200, { analyses: await analysisService.list(callId) });
    },
  },
  {
    method: 'GET',
    pattern: /^\/analyses\/([^/]+)$/,
    handler: async (_, res, __, id) => sendJson(res, 200, { analysis: await analysisService.get(id) }),
  },
  {
    method: 'DELETE',
    pattern: /^\/analyses\/([^/]+)$/,
    handler: async (_, res, __, id) => {
      await analysisService.delete(id);
      res.writeHead(204).end();
    },
  },
];

/** Answers the request and returns true if it is an analysis route, otherwise returns false. */
export async function handleAnalysisRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  for (const route of routes) {
    const match = route.pattern.exec(url.pathname);
    if (!match || route.method !== req.method) continue;
    try {
      await route.handler(req, res, url, decodeURIComponent(match[1] ?? ''));
    } catch (err) {
      const status = err instanceof AnalysisError ? err.status : 500;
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
    throw new AnalysisError(400, 'Тело запроса должно быть корректным JSON');
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
