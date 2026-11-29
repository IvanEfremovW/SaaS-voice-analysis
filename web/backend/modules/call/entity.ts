// What the backend gives to the pages. The frontend imports these types (types only, never code).

/** Whether an admin has reviewed the call. */
export type CallStatus = 'UNREVIEWED' | 'REVIEWED';
export type CallDirection = 'INCOMING' | 'OUTGOING';

export type Call = {
  id: string;
  userId: string;
  /** Name of the employee who had the call. */
  userName: string;
  clientPhone: string;
  direction: CallDirection;
  /** ISO-8601 */
  startedAt: string;
  durationSec: number;
  /** Whether an admin has reviewed it. Admins only: always null for an employee. */
  status: CallStatus | null;
  /** Who has taken the call to review; null while nobody has. Admins only: always null for an employee. */
  reviewer: { id: string; name: string } | null;
  /** The admins' own score, 0 to 10; null if nobody has scored it. Admins only: always null for an employee. */
  reviewScore: number | null;
  /** The admins' note about the call. Admins only: always null for an employee. */
  description: string | null;
  /**
   * Share of the possible score of the analysis, from 0 to 1; null while the call has no analysis.
   * Admins only: always null for an employee.
   */
  rating: number | null;
};

export type FileInfo = {
  name: string;
  sizeBytes: number;
};

export type TaskStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';

/** One run of a processing step of a call. */
export type TaskInfo = {
  status: TaskStatus;
  /** Why it failed; set only when status is FAILED. */
  error: string | null;
  /** ISO-8601 */
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

/** Who says a phrase of the transcription. */
export const SPEAKERS = ['client', 'employee'] as const;
export type Speaker = (typeof SPEAKERS)[number];

/** One phrase of the transcription. */
export type TranscriptLine = {
  /** Seconds from the start of the call; null if the transcription has no times. */
  start: number | null;
  /** Null if unknown: a mono recording, or a transcription made before speakers were told apart. */
  speaker: Speaker | null;
  text: string;
};

/** The model's score of one category, from 0 to 10. */
export type CategoryScore = {
  category: string;
  score: number;
  /** Why the model gave it; '' if it said nothing. */
  comment: string;
};

export type AnalysisInfo = {
  /** From 0 to 1 */
  rating: number;
  /** In the order of the prompt's categories */
  scores: CategoryScore[];
  summary: string;
  /** Name of the prompt it was made with; null once that prompt is deleted. */
  promptName: string | null;
  /** ISO-8601 */
  createdAt: string;
};

/**
 * One call with everything its page shows. Transcription and analysis are for admins only: for an employee
 * they and their runs are always null.
 */
export type CallDetails = Call & {
  /**
   * Who marked the call REVIEWED, and when; null while UNREVIEWED, and always for an employee.
   * reviewerName is null once that user is deleted.
   */
  review: { reviewerName: string | null; reviewedAt: string } | null;
  /** Its content is at GET /api/calls/:id/recording */
  recording: FileInfo;
  /** Its file is at GET /api/calls/:id/transcription; null if the call has none. */
  transcription: { createdAt: string; file: FileInfo; lines: TranscriptLine[] } | null;
  /** The latest run of the transcription; null if there was none. */
  transcriptionTask: TaskInfo | null;
  /** Null if the call has none. */
  analysis: AnalysisInfo | null;
  /** The latest run of the analysis; null if there was none. */
  analysisTask: TaskInfo | null;
};

/** A call an admin uploads: the recording goes in the request body, these in the URL (data_provider checks them). */
export type NewCallQuery = {
  userId?: string;
  clientPhone?: string;
  direction?: string;
  /** ISO-8601 */
  startedAt?: string;
  /** The recording's file name (its length data_provider reads from the recording itself) */
  name?: string;
};

/** What admins do with the chosen calls' reviewer: take them themselves, or give back the ones they have. */
export type ReviewerAction = 'take' | 'release';

/** How many of the chosen calls changed, and how many were left: taken by someone else, or not one's own. */
export type ReviewerResult = { updated: number; skipped: number };

/** How many of the chosen calls were deleted, and how many were left: being processed right now, or already gone. */
export type DeleteResult = { deleted: number; skipped: number };

/** The columns the list can be sorted by; direction and status are filters instead. */
export type CallSort = 'startedAt' | 'userName' | 'clientPhone' | 'durationSec' | 'rating' | 'reviewScore';

export type CallQuery = {
  userId?: string;
  /** Calls taken by this user to review, or "none" for the ones nobody has taken (admins only) */
  reviewerId?: string;
  direction?: CallDirection;
  status?: CallStatus;
  /** Calls with from <= startedAt < to, ISO-8601 */
  from?: string;
  to?: string;
  /** startedAt if not given */
  sort?: CallSort;
  /** desc if not given */
  order?: 'asc' | 'desc';
  /** The page: 0 and 50 if not given (data_provider's paging) */
  offset?: string;
  limit?: string;
};

/** One page of the list, and how many calls match in all. */
export type CallList = { calls: Call[]; total: number };
