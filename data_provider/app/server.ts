import http from 'node:http';
import { config } from '#app/config.ts';
import { s3Storage } from '#app/infrastructure/s3.ts';
import { handleAnalysisRequest } from '#app/modules/data/analysis/api.ts';
import { handleCallRequest } from '#app/modules/data/call/api.ts';
import { handleFileRequest } from '#app/modules/data/file/api.ts';
import { handleSessionRequest } from '#app/modules/data/session/api.ts';
import { handlePromptRequest } from '#app/modules/data/prompt/api.ts';
import { handleStatusRequest } from '#app/modules/data/status/api.ts';
import { handleTaskRequest } from '#app/modules/data/task/api.ts';
import { handleTranscriptionRequest } from '#app/modules/data/transcription/api.ts';
import { handleUserRequest } from '#app/modules/data/user/api.ts';
import { userService } from '#app/modules/data/user/service.ts';

await s3Storage.ensureBucket();
console.log(await userService.ensureSystemAdmin(config.systemAdmin));

http
  .createServer(async (req, res) => {
    if (await handleUserRequest(req, res)) return;
    if (await handleSessionRequest(req, res)) return;
    if (await handleFileRequest(req, res)) return;
    if (await handleStatusRequest(req, res)) return;
    if (await handleTranscriptionRequest(req, res)) return;
    if (await handleCallRequest(req, res)) return;
    if (await handleTaskRequest(req, res)) return;
    if (await handlePromptRequest(req, res)) return;
    if (await handleAnalysisRequest(req, res)) return;
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: `Нет маршрута ${req.method} ${req.url}` }));
  })
  .listen(config.port, () => console.log(`data_provider слушает порт ${config.port}`));
