import { redirect } from 'react-router';
import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from 'react-router';
import type { CallDetails, ReviewerAction, ReviewerResult } from '#backend/modules/call/entity.ts';
import type { PromptOption } from '#backend/modules/prompt/entity.ts';
import { HttpError, api } from '#frontend/api.ts';
import { CallPage } from './CallPage.tsx';

/**
 * What the page's forms ask for: a new transcription or analysis, a new review status, taking the call to review,
 * the admins' score and note, or (the system admin) deleting the call.
 */
export type CallIntent =
  | 'transcription'
  | 'analysis'
  | 'REVIEWED'
  | 'UNREVIEWED'
  | ReviewerAction
  | 'score'
  | 'clearScore'
  | 'description'
  | 'delete';

const BUSY = 'Этот звонок уже обрабатывается — дождитесь окончания и обновите страницу';

/** Gets the call whose id is in the URL (/call/:id), and for an admin the prompts an analysis can be made with. */
export async function callLoader({ params }: LoaderFunctionArgs) {
  const [{ call }, prompts] = await Promise.all([
    api.get<{ call: CallDetails }>(`/calls/${encodeURIComponent(params.id ?? '')}`),
    promptOptions(),
  ]);
  return { call, prompts };
}

/** An employee doesn't make analyses, so they get none (403). */
async function promptOptions(): Promise<PromptOption[]> {
  try {
    return (await api.get<{ prompts: PromptOption[] }>('/prompts/options')).prompts;
  } catch (err) {
    if (err instanceof HttpError && err.status === 403) return [];
    throw err;
  }
}

/**
 * Runs when one of the page's <Form method="post"> is sent; its hidden "intent" field says which one.
 * After an action React Router runs the loader again, so the page shows the new state.
 */
export async function callAction({ params, request }: ActionFunctionArgs) {
  const id = encodeURIComponent(params.id ?? '');
  const form = await request.formData();
  const intent = String(form.get('intent')) as CallIntent;
  try {
    if (intent === 'transcription') await api.post(`/calls/${id}/transcription`);
    else if (intent === 'analysis') await api.post(`/calls/${id}/analysis`, { promptId: form.get('promptId') || undefined });
    // Only the review button sends these; the status never changes as a side effect of anything else.
    else if (intent === 'REVIEWED' || intent === 'UNREVIEWED') await api.patch(`/calls/${id}/status`, { status: intent });
    else if (intent === 'take' || intent === 'release') {
      const { skipped } = await api.patch<ReviewerResult>('/calls/reviewer', { ids: [params.id], action: intent });
      // The page was older than someone else taking the call.
      if (skipped) return { intent, error: 'Этот звонок уже взял на проверку другой администратор — обновите страницу' };
    } else if (intent === 'description') {
      await api.patch(`/calls/${id}/description`, { description: String(form.get('description') ?? '').trim() || null });
    } else if (intent === 'score' || intent === 'clearScore') {
      const score = intent === 'score' ? Number(form.get('score')) : null;
      await api.patch(`/calls/${id}/score`, { score });
    } else if (intent === 'delete') {
      await api.delete(`/calls/${id}`);
      return redirect('/calls');
    } else throw new Error(`Неизвестное действие формы: ${intent}`);
    return { intent, error: null };
  } catch (err) {
    // Shown next to the button instead of replacing the page with ErrorPage.
    if (!(err instanceof HttpError)) throw err;
    return { intent, error: describe(intent, err) };
  }
}

function describe(intent: CallIntent, err: HttpError): string {
  if (err.status !== 409) return err.message;
  // A transcription is refused only while the call has an unfinished task, e.g. someone else asked first.
  if (intent === 'transcription') return BUSY;
  // An analysis is also refused without a transcription, a default prompt or categories; those reasons are clear as they are.
  return err.message.includes('незавершённое задание') ? BUSY : err.message;
}

export const callRoute: RouteObject = {
  path: '/call/:id',
  loader: callLoader,
  action: callAction,
  Component: CallPage,
};
