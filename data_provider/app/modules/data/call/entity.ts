import type { CallStatus, Status } from '#app/modules/data/status/entity.ts';

export const CALL_DIRECTIONS = ['INCOMING', 'OUTGOING'] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];

export type Call = {
  id: string;
  userId: string;
  clientPhone: string;
  direction: CallDirection;
  /** ISO-8601 */
  startedAt: string;
  durationSec: number;
  /** The recording; its content is at GET /calls/:id/recording. */
  fileId: string;
  /** Whether an admin has reviewed the call. */
  status: Status;
  /** Who has taken the call to review; null while nobody has. (Who marked it REVIEWED is status.reviewerId.) */
  reviewerId: string | null;
  /** The admins' own score, a whole number from 0 to 10; null if nobody has scored the call. */
  reviewScore: number | null;
  /** The admins' note about the call; null if there is none. */
  description: string | null;
  /** The analysis's share of the possible score, from 0 to 1; null while the call has no analysis. */
  rating: number | null;
  createdAt: string;
  updatedAt: string;
};

export type CallMetadata = {
  userId: string;
  clientPhone: string;
  direction: CallDirection;
  /** ISO-8601 */
  startedAt: string;
  /** Read from the recording itself (file/duration.ts), never given in a request */
  durationSec: number;
};

export type Recording = {
  /** Original file name */
  name: string;
  data: Buffer;
};

export type CreateCallInput = Omit<CallMetadata, 'durationSec'> & { recording: Recording };

/** reviewScore: 0 to 10, or null to clear it. description: text, or null (or "") to clear it. */
export type UpdateCallInput = Partial<CallMetadata> & { reviewScore?: number | null; description?: string | null };

/** What the list can be sorted by. userName: the employee's name; rating: the analysis's. */
export const CALL_SORTS = ['startedAt', 'userName', 'clientPhone', 'durationSec', 'rating', 'reviewScore'] as const;
export type CallSort = (typeof CALL_SORTS)[number];

export type CallFilter = {
  userId?: string;
  /** Calls taken by this user, or "none" for the ones nobody has taken */
  reviewerId?: string;
  status?: CallStatus;
  direction?: CallDirection;
  /** Calls with from <= startedAt < to, ISO-8601 */
  from?: string;
  to?: string;
  /** startedAt if not given. Calls without a rating or score come last, whichever the order. */
  sort?: CallSort;
  /** desc if not given */
  order?: 'asc' | 'desc';
  /** Paging: 0 and 50 if not given (see app/infrastructure/page.ts) */
  offset?: number;
  limit?: number;
};

/** One page of the list, with the number of all the calls that match. */
export type CallPage = { calls: Call[]; total: number };

/**
 * Gives the calls one reviewer (or none, with null). With onlyIfReviewerIn, only the calls whose reviewer is
 * one of these (null: nobody) change, checked in the same write, so two people can't take one call at once.
 */
export type AssignReviewerInput = {
  ids: string[];
  reviewerId: string | null;
  onlyIfReviewerIn?: (string | null)[];
};

/** An error with the HTTP status the API answers with. */
export class CallError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
