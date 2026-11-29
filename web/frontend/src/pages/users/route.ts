import type { ActionFunctionArgs, RouteObject } from 'react-router';
import type { Call } from '#backend/modules/call/entity.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { HttpError, api } from '#frontend/api.ts';
import { UsersPage } from './UsersPage.tsx';

/** What the page's forms do; the submit button's "intent" says which. */
export type UsersIntent = 'create' | 'setPassword' | 'delete';

/** All users, and all calls to show the ones of each user. Only the system admin manages users. */
export async function usersLoader() {
  const [{ user }, { users }, { calls }] = await Promise.all([
    api.get<{ user: User }>('/me'),
    api.get<{ users: User[] }>('/users'),
    api.get<{ calls: Call[] }>('/calls'),
  ]);
  if (user.role !== 'SYSTEM_ADMIN') throw new HttpError(403, 'Пользователями управляет только системный администратор');
  return { users, calls };
}

/** Runs when a form of the page is sent; then the loader runs again and the list is fresh. */
export async function usersAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const field = (name: string) => String(form.get(name) ?? '');
  const intent = field('intent') as UsersIntent;
  const id = field('id') || null;
  try {
    switch (intent) {
      case 'create':
        await api.post('/users', { name: field('name'), email: field('email'), role: field('role'), password: field('password') });
        break;
      case 'setPassword':
        await api.put(`/users/${encodeURIComponent(id ?? '')}/password`, { password: field('password') });
        break;
      case 'delete':
        await api.delete(`/users/${encodeURIComponent(id ?? '')}`);
        break;
    }
    return { intent, id, error: null, done: true };
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    const error = intent === 'delete' && err.message.includes('звонки') ? 'Нельзя удалить: у пользователя есть звонки' : err.message;
    return { intent, id, error, done: false };
  }
}

export const usersRoute: RouteObject = {
  path: '/users',
  loader: usersLoader,
  action: usersAction,
  Component: UsersPage,
};
