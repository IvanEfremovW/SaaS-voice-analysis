import type { Score } from './entity.ts';

export type NewAnalysis = {
  callId: string;
  transcriptionId: string;
  promptId: string | null;
  scores: Score[];
  rating: number;
  summary: string;
};
