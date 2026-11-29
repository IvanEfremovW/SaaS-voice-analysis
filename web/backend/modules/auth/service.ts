import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from '#backend/config.ts';
import { dataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { toUser } from '#backend/modules/user/service.ts';
import { AuthClient } from './client.ts';
import type { ProviderSession } from './client.ts';
import { SESSION_COOKIE, clearedSessionCookie, readCookie, sessionCookie } from './cookie.ts';

type Login = { user: User; session: ProviderSession };

export class AuthService {
  #client: AuthClient;
  #secureCookie: boolean;
  // A request is checked once, however many times its handlers ask who sent it.
  #checked = new WeakMap<IncomingMessage, Promise<Login>>();

  constructor(client: AuthClient, secureCookie: boolean) {
    this.#client = client;
    this.#secureCookie = secureCookie;
  }

  /** Checks the email and password, starts a session and gives the browser its cookie. */
  async login(res: ServerResponse, input: { email?: unknown; password?: unknown }): Promise<User> {
    const { email, password } = input ?? {};
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      throw new HttpError(400, 'Введите email и пароль');
    }
    const user = await this.#client.checkPassword(email, password).catch((err) => {
      throw err instanceof HttpError && err.status === 401 ? new HttpError(401, 'Неверный email или пароль') : err;
    });
    const { session, token } = await this.#client.createSession(user.id);
    res.setHeader('Set-Cookie', sessionCookie(token, session.expiresAt, this.#secureCookie));
    return toUser(user);
  }

  /** Ends the session of the request, if it has one, and makes the browser forget the cookie. */
  async logout(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const login = await this.#login(req).catch(() => null);
    if (login) await this.#client.deleteSession(login.session.id).catch(() => {});
    res.setHeader('Set-Cookie', clearedSessionCookie(this.#secureCookie));
  }

  /** The logged-in user who sent the request; 401 if nobody is. */
  async current(req: IncomingMessage): Promise<User> {
    return (await this.#login(req)).user;
  }

  /**
   * Lets the request through only with a live session (401 otherwise), and renews the cookie,
   * since using a session moves its end on.
   */
  async guard(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const { session } = await this.#login(req);
    const token = readCookie(req, SESSION_COOKIE)!;
    res.setHeader('Set-Cookie', sessionCookie(token, session.expiresAt, this.#secureCookie));
  }

  #login(req: IncomingMessage): Promise<Login> {
    let checked = this.#checked.get(req);
    if (!checked) {
      checked = this.#resolve(req);
      this.#checked.set(req, checked);
    }
    return checked;
  }

  async #resolve(req: IncomingMessage): Promise<Login> {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) throw new HttpError(401, 'Войдите в систему');
    const { session, user } = await this.#client.resolveSession(token).catch((err) => {
      throw err instanceof HttpError && err.status === 401 ? new HttpError(401, 'Сессия закончилась, войдите снова') : err;
    });
    return { session, user: toUser(user) };
  }
}

export const authService = new AuthService(new AuthClient(dataProvider), config.sessionCookieSecure);
