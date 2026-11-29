import type { IncomingMessage } from 'node:http';

/** The cookie that holds the session token. */
export const SESSION_COOKIE = 'session';

/** The value of a cookie of the request, if it has it. */
export function readCookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return decodeURIComponent(value.join('='));
  }
  return undefined;
}

/**
 * The session cookie: HttpOnly, so scripts of the page can't read it; SameSite=Lax, so other sites can't send
 * requests with it; Secure where the site runs on https (SESSION_COOKIE_SECURE).
 */
export function sessionCookie(token: string, expiresAt: string, secure: boolean): string {
  const attributes = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  attributes.push(`Expires=${new Date(expiresAt).toUTCString()}`);
  if (secure) attributes.push('Secure');
  return attributes.join('; ');
}

/** Tells the browser to forget the session cookie. */
export function clearedSessionCookie(secure: boolean): string {
  return sessionCookie('', new Date(0).toISOString(), secure);
}
