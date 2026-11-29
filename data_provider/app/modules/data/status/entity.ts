/** Whether an admin has reviewed the call. Only an admin changes it; processing never does. */
export const CALL_STATUSES = ['UNREVIEWED', 'REVIEWED'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];

export type Status = {
  id: string;
  value: CallStatus;
  /** Who marked the call REVIEWED; null while UNREVIEWED, or once that user is deleted. */
  reviewerId: string | null;
  /** ISO-8601; when it was marked REVIEWED, null while UNREVIEWED. */
  reviewedAt: string | null;
  createdAt: string;
  /** When the value last changed. */
  updatedAt: string;
};

export type UpdateStatusInput = {
  value: CallStatus;
  /** The user marking the call REVIEWED: required for REVIEWED, not allowed for UNREVIEWED. */
  reviewerId?: string;
};

/** An error with the HTTP status the API answers with. */
export class StatusError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
