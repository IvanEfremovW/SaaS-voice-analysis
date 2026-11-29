import { redirect } from 'react-router';

/** An error answer of the backend. Thrown while a page loads, it makes React Router draw ErrorPage. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Every request to the backend goes through here. A File is sent as it is (an upload), anything else as JSON.
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    ...(body instanceof File
      ? { body, headers: { 'Content-Type': body.type || 'application/octet-stream' } }
      : body !== undefined && { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
  });
  // Not logged in, or the session has ended: to the login page, which comes back here afterwards.
  // Requests run in loaders and actions, where React Router follows a thrown redirect.
  if (res.status === 401 && path !== '/auth/login') {
    throw redirect(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
  }
  const answer = res.status === 204 ? undefined : await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(res.status, answer?.error ?? `Ошибка сервера (${res.status})`);
  return answer as T;
}

export const api = {
  /** Empty query values are left out. */
  get<T>(path: string, query: Record<string, string | undefined> = {}): Promise<T> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    const search = params.toString();
    return request<T>('GET', search ? `${path}?${search}` : path);
  },
  post: <T = void>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T = void>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T = void>(path: string, body: unknown) => request<T>('PUT', path, body),
  delete: <T = void>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  /** POSTs a file as the request body, with the other fields in the URL. */
  upload<T>(path: string, query: Record<string, string>, file: File): Promise<T> {
    return request<T>('POST', `${path}?${new URLSearchParams(query)}`, file);
  },
};
