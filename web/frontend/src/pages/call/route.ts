import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from 'react-router';
import type { CallDetails } from '#backend/modules/call/entity.ts';
import { HttpError, api } from '#frontend/api.ts';
import { CallPage } from './CallPage.tsx';

/** What the page's forms ask for: a new transcription or analysis, or a new review status. */
export type CallIntent = 'transcription' | 'analysis' | 'REVIEWED' | 'UNREVIEWED';

const BUSY = 'Этот звонок уже обрабатывается — дождитесь окончания и обновите страницу';

/** Gets the call whose id is in the URL (/call/:id). */
export async function callLoader({ params }: LoaderFunctionArgs) {
  return (await api.get<{ call: CallDetails }>(`/calls/${encodeURIComponent(params.id ?? '')}`)).call;
}

/**
 * Runs when one of the page's <Form method="post"> is sent; its hidden "intent" field says which one.
 * After an action React Router runs the loader again, so the page shows the new state.
 */
export async function callAction({ params, request }: ActionFunctionArgs) {
  const id = encodeURIComponent(params.id ?? '');
  const intent = String((await request.formData()).get('intent')) as CallIntent;
  try {
    if (intent === 'transcription' || intent === 'analysis') await api.post(`/calls/${id}/${intent}`);
    // Only the review button sends these; the status never changes as a side effect of anything else.
    else if (intent === 'REVIEWED' || intent === 'UNREVIEWED') await api.patch(`/calls/${id}/status`, { status: intent });
    else throw new Error(`Неизвестное действие формы: ${intent}`);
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
