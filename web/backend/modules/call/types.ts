// Answers of data_provider (only the fields the backend uses).

import type { CallDirection, CallStatus, CategoryScore, TaskStatus } from './entity.ts';

export type ProviderCall = {
  id: string;
  userId: string;
  clientPhone: string;
  direction: CallDirection;
  startedAt: string;
  durationSec: number;
  fileId: string;
  status: { value: CallStatus; reviewerId: string | null; reviewedAt: string | null };
  /** Who has taken the call to review (not the one who marked it REVIEWED, that is status.reviewerId) */
  reviewerId: string | null;
  reviewScore: number | null;
  description: string | null;
  rating: number | null;
};

export type ProviderCallFilter = {
  userId?: string | undefined;
  reviewerId?: string | undefined;
  status?: CallStatus | undefined;
  direction?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  sort?: string | undefined;
  order?: string | undefined;
  offset?: string | undefined;
  limit?: string | undefined;
};

export type ProviderFile = {
  id: string;
  name: string;
  sizeBytes: number;
};

export type ProviderTranscription = {
  id: string;
  callId: string;
  fileId: string;
  createdAt: string;
};

/** The JSON the transcription module saves (only the fields the backend uses). */
export type ProviderTranscriptionDocument = {
  text?: unknown;
  /** Phrases split at pauses and sentence ends */
  utterances?: unknown;
};

export type ProviderAnalysis = {
  id: string;
  callId: string;
  promptId: string | null;
  /** The analysis module adds "comment"; other modules may not. */
  scores: (Omit<CategoryScore, 'comment'> & { comment?: unknown })[];
  rating: number;
  summary: string;
  createdAt: string;
};

export type ProviderTask = {
  id: string;
  callId: string;
  type: 'TRANSCRIPTION' | 'ANALYSIS';
  status: TaskStatus;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};
