// GET   /api/calls?userId=&direction=&status=&from=&to=&sort=&order=  -> { calls }
//       sort: startedAt (default), userName, clientPhone, durationSec or rating (calls without one go last)
// GET   /api/calls/:id                  -> { call }  (with its recording, transcription, analysis and review)
// GET   /api/calls/:id/recording        -> the recording file
// GET   /api/calls/:id/transcription    -> the transcription file
// POST  /api/calls/:id/transcription    -> 204  (deletes the old transcription and its analysis, asks for a new one)
// POST  /api/calls/:id/analysis         -> 204  (deletes the old analysis, asks for a new one with the default prompt)
// PATCH /api/calls/:id/status  { status: "REVIEWED" | "UNREVIEWED" }  -> 204  (admins and the system admin)
// PATCH /api/calls/status  { ids, status }  -> { updated }  (the same status for up to 1000 calls; admins too)
//
// An employee (USER) sees and works only with their own calls: others' are "not found".

import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleRoutes, readJson, sendFile, sendJson } from '#backend/infrastructure/http.ts';
import type { Route } from '#backend/infrastructure/http.ts';
import { authService } from '#backend/modules/auth/service.ts';
import type { CallQuery, CallStatus } from './entity.ts';
import { callService } from './service.ts';

const routes: Route[] = [
  {
    method: 'GET',
    pattern: /^\/api\/calls$/,
    handler: async (req, res, url) => {
      // An empty field ("?userId=", an unused filter of a form) counts as not given.
      const query = Object.fromEntries([...url.searchParams].filter(([, value]) => value)) as CallQuery;
      sendJson(res, 200, { calls: await callService.list(await authService.current(req), query) });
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
      await callService.requestAnalysis(await authService.current(req), id);
      res.writeHead(204).end();
    },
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
