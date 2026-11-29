// GET   /api/calls?userId=&reviewerId=&direction=&status=&from=&to=&sort=&order=&offset=&limit=  -> { calls, total }
//       one page (0 and 50 if not given), sorted and paged by data_provider
//       reviewerId: calls taken by this admin to review, or "none" for the ones nobody has taken
//       sort: startedAt (default), userName, clientPhone, durationSec or rating (calls without one go last)
// POST  /api/calls?userId=&clientPhone=&direction=&startedAt=&name=   body: the recording
//       -> 201 { call }  (admins; the recording is streamed on to data_provider, which checks it and reads
//       its length)
// DELETE /api/calls/:id                 -> 204  (the system admin; with its recording, transcription and analysis;
//       409 while it is being transcribed or analysed)
// DELETE /api/calls  { ids }            -> { deleted, skipped }  (the system admin; calls being processed are skipped)
// GET   /api/calls/:id                  -> { call }  (with its recording, transcription, analysis and review)
// GET   /api/calls/:id/recording        -> the recording file
// GET   /api/calls/:id/transcription    -> the transcription file
// POST  /api/calls/:id/transcription    -> 204  (deletes the old transcription and its analysis, asks for a new one)
// POST  /api/calls/:id/analysis         -> 204  (deletes the old analysis, asks for a new one with the default prompt)
// PATCH /api/calls/:id/status  { status: "REVIEWED" | "UNREVIEWED" }  -> 204  (admins and the system admin)
// PATCH /api/calls/:id/score   { score: 0..10 | null }                -> 204  (admins: their own score of the call)
// PATCH /api/calls/:id/description   { description: string | null }   -> 204  (admins: their note about the call)
// PATCH /api/calls/status  { ids, status }  -> { updated }  (the same status for up to 1000 calls; admins too)
// PATCH /api/calls/reviewer  { ids, action: "take" | "release" }  -> { updated, skipped }  (admins take calls to
//       review themselves, or give back their own; calls taken by someone else are skipped)
//
// An employee (USER) sees and works only with their own calls: others' are "not found". They don't see whether
// a call is reviewed and by whom, who has taken it to review, the admins' score and description, the rating, the
// transcription or the analysis, and can't ask for a transcription or an analysis (403).

import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { handleRoutes, readJson, sendFile, sendJson } from '#backend/infrastructure/http.ts';
import type { Route } from '#backend/infrastructure/http.ts';
import { authService } from '#backend/modules/auth/service.ts';
import type { CallQuery, CallStatus, NewCallQuery } from './entity.ts';
import { callService } from './service.ts';

const routes: Route[] = [
  {
    method: 'POST',
    pattern: /^\/api\/calls$/,
    handler: async (req, res, url) => {
      const query = Object.fromEntries(url.searchParams) as NewCallQuery;
      // The body goes on as a stream; the cast only settles the Node and DOM typings of the same stream.
      const body = Readable.toWeb(req) as unknown as BodyInit;
      const contentType = req.headers['content-type'] ?? 'application/octet-stream';
      sendJson(res, 201, { call: await callService.create(await authService.current(req), query, { body, contentType }) });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/calls$/,
    handler: async (req, res, url) => {
      // An empty field ("?userId=", an unused filter of a form) counts as not given.
      const query = Object.fromEntries([...url.searchParams].filter(([, value]) => value)) as CallQuery;
      sendJson(res, 200, await callService.list(await authService.current(req), query));
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/calls\/([^/]+)$/,
    handler: async (req, res, _, id) => sendJson(res, 200, { call: await callService.get(await authService.current(req), id) }),
  },
  {
    method: 'GET',
    pattern: /^\/api\/calls\/([^/]+)\/recording$/,
    handler: async (req, res, _, id) => sendFile(res, await callService.downloadRecording(await authService.current(req), id)),
  },
  {
    method: 'GET',
    pattern: /^\/api\/calls\/([^/]+)\/transcription$/,
    handler: async (req, res, _, id) => sendFile(res, await callService.downloadTranscription(await authService.current(req), id)),
  },
  {
    method: 'POST',
    pattern: /^\/api\/calls\/([^/]+)\/transcription$/,
    handler: async (req, res, _, id) => {
      await callService.requestTranscription(await authService.current(req), id);
      res.writeHead(204).end();
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/calls\/([^/]+)\/analysis$/,
    handler: async (req, res, _, id) => {
      await callService.requestAnalysis(await authService.current(req), id, await readJson(req));
      res.writeHead(204).end();
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/calls$/,
    handler: async (req, res) => sendJson(res, 200, await callService.deleteMany(await authService.current(req), await readJson(req))),
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/calls\/([^/]+)$/,
    handler: async (req, res, _, id) => {
      await callService.delete(await authService.current(req), id);
      res.writeHead(204).end();
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/calls\/reviewer$/,
    handler: async (req, res) => sendJson(res, 200, await callService.setReviewer(await authService.current(req), await readJson(req))),
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/calls\/status$/,
    handler: async (req, res) => {
      sendJson(res, 200, { updated: await callService.setStatuses(await authService.current(req), await readJson(req)) });
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/calls\/([^/]+)\/description$/,
    handler: async (req, res, _, id) => {
      await callService.setDescription(await authService.current(req), id, await readJson(req));
      res.writeHead(204).end();
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/calls\/([^/]+)\/score$/,
    handler: async (req, res, _, id) => {
      await callService.setReviewScore(await authService.current(req), id, await readJson(req));
      res.writeHead(204).end();
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/calls\/([^/]+)\/status$/,
    handler: async (req, res, _, id) => {
      const { status } = await readJson<{ status: CallStatus }>(req);
      await callService.setStatus(await authService.current(req), id, status);
      res.writeHead(204).end();
    },
  },
];

/** Answers the request and returns true if it is a call route, otherwise returns false. */
export function handleCallRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  return handleRoutes(routes, req, res);
}
