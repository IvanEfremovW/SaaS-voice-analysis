/** Every category is scored with a whole number from MIN_SCORE to MAX_SCORE. */
export const MIN_SCORE = 0;
export const MAX_SCORE = 10;

/** The score of one category. Other fields the analysis module adds (e.g. "comment") are kept as they are. */
export type Score = {
  category: string;
  score: number;
  [field: string]: unknown;
};

/** What the analysis model concluded about a call from its transcription. */
export type Analysis = {
  id: string;
  callId: string;
  /** The transcription it was made from; deleting that transcription deletes the analysis. */
  transcriptionId: string;
  /** The prompt it was made with; null if none was given, or once that prompt is deleted. */
  promptId: string | null;
  /** One per category, in the order they were given */
  scores: Score[];
  /** Share of the possible score, from 0 to 1: the sum of the scores divided by MAX_SCORE per score. */
  rating: number;
  summary: string;
  /** ISO-8601 */
  createdAt: string;
  updatedAt: string;
};

export type CreateAnalysisInput = {
  callId: string;
  promptId?: string | null;
  scores: Score[];
  summary: string;
};

/** An error with the HTTP status the API answers with. */
export class AnalysisError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
