import { redirect } from 'react-router';
import type { ActionFunctionArgs, RouteObject } from 'react-router';
import type { Prompt } from '#backend/modules/prompt/entity.ts';
import { HttpError, api } from '#frontend/api.ts';
import { PromptsPage } from './PromptsPage.tsx';

/** All prompts (admins only: anyone else gets ErrorPage with 403). */
export async function promptsLoader() {
  return (await api.get<{ prompts: Prompt[] }>('/prompts')).prompts;
}

/** Creates a prompt with the name from the form and opens its page, where its text and categories are written. */
export async function promptsAction({ request }: ActionFunctionArgs) {
  const name = String((await request.formData()).get('name') ?? '');
  let prompt: Prompt;
  try {
    ({ prompt } = await api.post<{ prompt: Prompt }>('/prompts', { name }));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return { error: err.message };
  }
  return redirect(`/prompt/${prompt.id}`);
}

export const promptsRoute: RouteObject = {
  path: '/prompts',
  loader: promptsLoader,
  action: promptsAction,
  Component: PromptsPage,
};
