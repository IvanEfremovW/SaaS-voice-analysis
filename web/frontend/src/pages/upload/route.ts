import { redirect } from 'react-router';
import type { ActionFunctionArgs, RouteObject } from 'react-router';
import type { Call } from '#backend/modules/call/entity.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { HttpError, api } from '#frontend/api.ts';
import { canReview } from '#frontend/currentUser.ts';
import { PHONE_RULE, formatPhone } from '#frontend/phone.ts';
import { UploadPage } from './UploadPage.tsx';

/** The users a call can belong to. Only admins upload calls. */
export async function uploadLoader() {
  const [{ user }, { users }] = await Promise.all([api.get<{ user: User }>('/me'), api.get<{ users: User[] }>('/users')]);
  if (!canReview(user)) throw new HttpError(403, 'Загружать звонки может только администратор');
  return [...users].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** Uploads the recording with the call's fields, then opens the new call. */
export async function uploadAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const field = (name: string) => String(form.get(name) ?? '');
  const recording = form.get('recording');
  if (!(recording instanceof File) || recording.size === 0) return { error: 'Выберите файл записи' };
  // datetime-local gives the browser's local time without a zone; as a Date it becomes an exact moment.
  const startedAt = new Date(field('startedAt'));
  if (Number.isNaN(startedAt.getTime())) return { error: 'Укажите дату и время звонка' };
  // Checked before the recording (up to 100 MB) is sent; data_provider checks it again.
  const clientPhone = formatPhone(field('clientPhone'));
  if (clientPhone === null) return { error: PHONE_RULE };

  let call: Call;
  try {
    ({ call } = await api.upload<{ call: Call }>(
      '/calls',
      {
        userId: field('userId'),
        clientPhone,
        direction: field('direction'),
        startedAt: startedAt.toISOString(),
        name: recording.name,
      },
      recording,
    ));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return { error: err.message };
  }
  // The call exists now; its page shows the description, or lets it be written again if saving it failed.
  const description = field('description').trim();
  if (description) await api.patch(`/calls/${call.id}/description`, { description }).catch(() => {});
  return redirect(`/call/${call.id}`);
}

export const uploadRoute: RouteObject = {
  path: '/calls/new',
  loader: uploadLoader,
  action: uploadAction,
  Component: UploadPage,
};
