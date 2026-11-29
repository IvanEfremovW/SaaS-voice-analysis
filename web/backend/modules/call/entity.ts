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
  status: CallStatus;
  /** Share of the possible score of the analysis, from 0 to 1; null while the call has no analysis. */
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

/** One phrase of the transcription. */
export type TranscriptLine = {
  /** Seconds from the start of the call; null if the transcription has no times. */
  start: number | null;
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

/** One call with everything its page shows. */
export type CallDetails = Call & {
  /** Who marked the call REVIEWED, and when; null while UNREVIEWED. reviewerName is null once that user is deleted. */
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

/** The columns the list can be sorted by; direction and status are filters instead. */
export type CallSort = 'startedAt' | 'userName' | 'clientPhone' | 'durationSec' | 'rating';

export type CallQuery = {
  userId?: string;
  direction?: CallDirection;
  status?: CallStatus;
  /** Calls with from <= startedAt < to, ISO-8601 */
  from?: string;
  to?: string;
  /** startedAt if not given */
  sort?: CallSort;
  /** desc if not given */
  order?: 'asc' | 'desc';
};
