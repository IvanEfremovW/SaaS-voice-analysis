import type { ActionFunctionArgs, LoaderFunctionArgs, RouteObject } from 'react-router';
import type { CallList, CallSort, DeleteResult, ReviewerAction, ReviewerResult } from '#backend/modules/call/entity.ts';
import { pageFromUrl, pageQuery } from '#frontend/components/Pager.tsx';
import type { User } from '#backend/modules/user/entity.ts';
import { HttpError, api } from '#frontend/api.ts';
import { CallsPage } from './CallsPage.tsx';

const SORTS: CallSort[] = ['startedAt', 'userName', 'clientPhone', 'durationSec', 'rating', 'reviewScore'];

/**
 * Gets the calls, filtered and sorted as the URL says (/calls?userId=...&sort=durationSec&order=asc),
 * and the employees for the filter. Runs before the page is drawn, and again whenever the URL changes.
 */
export async function callsLoader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const query = url.searchParams;
  const page = pageFromUrl(url);
  // An unknown sort (e.g. an old link sorted by direction) falls back to the newest first.
  const sort = SORTS.find((column) => column === query.get('sort')) ?? 'startedAt';
  const order = query.get('order') === 'asc' ? 'asc' : 'desc';
  const from = query.get('from');
  const to = query.get('to');

  const [{ calls, total }, { users }] = await Promise.all([
    api.get<CallList>('/calls', {
      userId: query.get('userId') ?? undefined,
      direction: query.get('direction') ?? undefined,
      reviewerId: query.get('reviewerId') ?? undefined,
      status: query.get('status') ?? undefined,
      // The form gives days ("2026-11-24") of the browser's time zone; "to" includes its whole day.
      from: from ? startOfDay(from, 0) : undefined,
      to: to ? startOfDay(to, 1) : undefined,
      sort,
      order,
      ...pageQuery(page),
    }),
    api.get<{ users: User[] }>('/users'),
  ]);
  return { calls, total, page, users, sort, order };
}

/** The moment the day starts in the browser's time zone, `days` days after `date`. */
function startOfDay(date: string, days: number): string {
  const day = new Date(`${date}T00:00`);
  day.setDate(day.getDate() + days);
  return day.toISOString();
}

/** What the bar above the list does with the chosen calls; its pressed button says which. */
export type BulkIntent = 'status' | ReviewerAction | 'delete';

/**
 * Runs when the bar above the list is sent: one status for all the chosen calls, the admin takes them to review
 * (or gives back their own), or the system admin deletes them. Then the list reloads.
 */
export async function callsAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const ids = form.getAll('ids').map(String);
  const intent = String(form.get('intent')) as BulkIntent;
  try {
    if (intent === 'status') {
      const { updated } = await api.patch<{ updated: number }>('/calls/status', { ids, status: form.get('status') });
      return { intent, updated, skipped: 0, error: null };
    }
    if (intent === 'delete') {
      const { deleted, skipped } = await api.delete<DeleteResult>('/calls', { ids });
      return { intent, updated: deleted, skipped, error: null };
    }
    const { updated, skipped } = await api.patch<ReviewerResult>('/calls/reviewer', { ids, action: intent });
    return { intent, updated, skipped, error: null };
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return { intent, updated: 0, skipped: 0, error: err.message };
  }
}

export const callsRoute: RouteObject = {
  path: '/calls',
  loader: callsLoader,
  action: callsAction,
  Component: CallsPage,
};
