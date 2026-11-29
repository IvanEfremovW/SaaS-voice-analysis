import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';

/** An error with the HTTP status the API answers with. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Route = {
  method: string;
  pattern: RegExp;
  /** `id` and `secondId` are the first and second groups of the pattern, if it has them. */
  handler: (req: IncomingMessage, res: ServerResponse, url: URL, id: string, secondId: string) => Promise<void>;
};

const MAX_JSON_BYTES = 1024 * 1024;

/**
 * Answers the request with the first matching route and returns true, or returns false if none matches.
 * An HttpError is answered with its status; anything else is logged and answered with 500.
 */
export async function handleRoutes(routes: Route[], req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  for (const route of routes) {
    const match = route.pattern.exec(url.pathname);
    if (!match || route.method !== req.method) continue;
    try {
      await route.handler(req, res, url, decodeURIComponent(match[1] ?? ''), decodeURIComponent(match[2] ?? ''));
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      if (res.headersSent) res.destroy();
      else if (err instanceof HttpError) sendJson(res, err.status, { error: err.message });
      else sendJson(res, 500, { error: 'Внутренняя ошибка сервера' });
    }
    return true;
  }
  return false;
}

/** The JSON body of the request ({} if it is empty); 400 if it is not JSON, 413 if it is over 1 MB. */
export async function readJson<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_JSON_BYTES) throw new HttpError(413, 'Тело запроса больше 1 МБ');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, 'Тело запроса должно быть корректным JSON');
  }
}

/**
 * The page a list route asks for (?offset=&limit=), passed on to data_provider as it is; data_provider checks it.
 * Undefined when neither is given.
 */
export function readPage(url: URL): { offset?: string; limit?: string } | undefined {
  const offset = url.searchParams.get('offset') ?? undefined;
  const limit = url.searchParams.get('limit') ?? undefined;
  return offset === undefined && limit === undefined ? undefined : { ...(offset && { offset }), ...(limit && { limit }) };
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/** Streams a file answer of another service (e.g. a recording from data_provider) to the browser. */
export async function sendFile(res: ServerResponse, file: Response): Promise<void> {
  const headers: Record<string, string> = {};
  for (const name of ['content-type', 'content-length', 'content-disposition']) {
    const value = file.headers.get(name);
    if (value) headers[name] = value;
  }
  res.writeHead(200, headers);
  // The cast only settles a mismatch between the DOM and Node typings of the same stream.
  if (file.body) await pipeline(Readable.fromWeb(file.body as WebReadableStream), res);
  else res.end();
}
