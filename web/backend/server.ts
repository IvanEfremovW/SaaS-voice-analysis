import http from 'node:http';
import path from 'node:path';
import { config } from '#backend/config.ts';
import { createFrontendHandler } from '#backend/infrastructure/frontend.ts';
import { HttpError, sendJson } from '#backend/infrastructure/http.ts';
import { PUBLIC_ROUTES, handleAuthRequest } from '#backend/modules/auth/api.ts';
import { authService } from '#backend/modules/auth/service.ts';
import { handleCallRequest } from '#backend/modules/call/api.ts';
import { handlePromptRequest } from '#backend/modules/prompt/api.ts';
import { handleUserRequest } from '#backend/modules/user/api.ts';

// Where "npm run build" puts the frontend.
const serveFrontend = createFrontendHandler(path.join(import.meta.dirname, '../frontend/dist'));

http
  .createServer(async (req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (pathname !== '/api' && !pathname.startsWith('/api/')) return serveFrontend(req, res);

    // Everything else of the API needs a logged-in user.
    if (!PUBLIC_ROUTES.includes(pathname)) {
      try {
        await authService.guard(req, res);
      } catch (err) {
        if (!(err instanceof HttpError)) console.error(err);
        return sendJson(res, err instanceof HttpError ? err.status : 500, {
          error: err instanceof HttpError ? err.message : 'Внутренняя ошибка сервера',
        });
      }
    }

    if (await handleAuthRequest(req, res)) return;
    if (await handleCallRequest(req, res)) return;
    if (await handleUserRequest(req, res)) return;
    if (await handlePromptRequest(req, res)) return;
    sendJson(res, 404, { error: `Нет маршрута ${req.method} ${pathname}` });
  })
  .listen(config.port, () => console.log(`web слушает порт ${config.port}`));
