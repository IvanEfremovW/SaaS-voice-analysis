import { redirect } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from 'react-router';
import type { Prompt, PromptPage } from '#backend/modules/prompt/entity.ts';
import { pageFromUrl, pageQuery } from '#frontend/components/Pager.tsx';
import { HttpError, api } from '#frontend/api.ts';
import { PromptsPage } from './PromptsPage.tsx';

/** All prompts (admins only: anyone else gets ErrorPage with 403). */
export async function promptsLoader({ request }: LoaderFunctionArgs) {
  const page = pageFromUrl(new URL(request.url));
  const { prompts, total } = await api.get<PromptPage>('/prompts', pageQuery(page));
  return { prompts, total, page };
}

/** Creates a prompt with the name from the form and opens its page, where its text and categories are written. */
export async function promptsAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const name = String(form.get('name') ?? '');
  let prompt: Prompt;
  try {
    ({ prompt } = await api.post<{ prompt: Prompt }>('/prompts', { name, isPublished: !form.get('draft') }));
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
