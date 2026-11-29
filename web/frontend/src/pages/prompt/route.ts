import { redirect } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from 'react-router';
import type { Prompt } from '#backend/modules/prompt/entity.ts';
import { HttpError, api } from '#frontend/api.ts';
import { PromptPage } from './PromptPage.tsx';

/** What the page's forms do; the submit button's "intent" says which. */
export type PromptIntent =
  | 'save'
  | 'makeDefault'
  | 'publish'
  | 'unpublish'
  | 'delete'
  | 'addCategory'
  | 'updateCategory'
  | 'deleteCategory';

/** Gets the prompt whose id is in the URL (/prompt/:id). */
export async function promptLoader({ params }: LoaderFunctionArgs) {
  return (await api.get<{ prompt: Prompt }>(`/prompts/${encodeURIComponent(params.id ?? '')}`)).prompt;
}

/** Runs when a form of the page is sent; afterwards the loader runs again and the page shows the saved prompt. */
export async function promptAction({ params, request }: ActionFunctionArgs) {
  const path = `/prompts/${encodeURIComponent(params.id ?? '')}`;
  const form = await request.formData();
  const field = (name: string) => String(form.get(name) ?? '');
  const intent = field('intent') as PromptIntent;
  const categoryId = field('categoryId') || null;
  const categoryPath = `${path}/categories/${encodeURIComponent(categoryId ?? '')}`;

  try {
    switch (intent) {
      case 'save':
        await api.patch(path, { name: field('name'), text: field('text') });
        break;
      case 'makeDefault':
        await api.patch(path, { isDefault: true });
        break;
      case 'publish':
      case 'unpublish':
        await api.patch(path, { isPublished: intent === 'publish' });
        break;
      case 'delete':
        await api.delete(path);
        break;
      case 'addCategory':
        await api.post(`${path}/categories`, { name: field('name'), description: field('description') });
        break;
      case 'updateCategory':
        await api.patch(categoryPath, { name: field('name'), description: field('description') });
        break;
      case 'deleteCategory':
        await api.delete(categoryPath);
        break;
    }
  } catch (err) {
    // Shown next to the form that was sent.
    if (!(err instanceof HttpError)) throw err;
    return { intent, categoryId, error: err.message };
  }
  return intent === 'delete' ? redirect('/prompts') : { intent, categoryId, error: null };
}

export const promptRoute: RouteObject = {
  path: '/prompt/:id',
  loader: promptLoader,
  action: promptAction,
  Component: PromptPage,
};
