import type { CallStatus } from './entity.ts';

/** The columns a status is written with. */
export type StatusChange = {
  value: CallStatus;
  reviewerId: string | null;
  reviewedAt: Date | null;
};
