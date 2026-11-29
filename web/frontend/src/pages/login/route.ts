import { redirect } from 'react-router';
import type { ActionFunctionArgs, RouteObject } from 'react-router';
import { HttpError, api } from '#frontend/api.ts';
import { PageLoader } from '#frontend/layout/PageLoader.tsx';
import { LoginPage } from './LoginPage.tsx';

/** Someone already logged in has nothing to do here. */
export async function loginLoader() {
  const res = await fetch('/api/me');
  return res.ok ? redirect('/calls') : null;
}

/** Logs in, then goes back to the page that sent here (?next=), or to the calls. */
export async function loginAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  try {
    await api.post('/auth/login', { email: form.get('email'), password: form.get('password') });
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return { error: err.message };
  }
  const next = new URL(request.url).searchParams.get('next') ?? '';
  // Only a page of this site ("//other.site" is another site), and not the login page itself.
  const local = next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/login');
  return redirect(local ? next : '/calls');
}

export const loginRoute: RouteObject = {
  path: '/login',
  loader: loginLoader,
  action: loginAction,
  Component: LoginPage,
  HydrateFallback: PageLoader,
};

/** The sidebar's "Выйти" posts here: the session ends, and the login page opens. */
export const logoutRoute: RouteObject = {
  path: '/logout',
  action: async () => {
    await api.post('/auth/logout');
    return redirect('/login');
  },
};
