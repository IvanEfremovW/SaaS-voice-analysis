import { dataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import { analysisModule, transcriptionModule } from '#backend/infrastructure/processing.ts';
import type { ProcessingModule } from '#backend/infrastructure/processing.ts';
import { PromptClient } from '#backend/modules/prompt/client.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { canReview } from '#backend/modules/user/roles.ts';
import { userService } from '#backend/modules/user/service.ts';
import type { UserService } from '#backend/modules/user/service.ts';
import { CallClient } from './client.ts';
import type {
  AnalysisInfo,
  Call,
  CallDetails,
  CallDirection,
  CallQuery,
  CallSort,
  CallStatus,
  FileInfo,
  TaskInfo,
  TranscriptLine,
} from './entity.ts';
import type { ProviderAnalysis, ProviderCall, ProviderFile, ProviderTask, ProviderTranscriptionDocument } from './types.ts';

const SORTS: CallSort[] = ['startedAt', 'userName', 'clientPhone', 'durationSec', 'rating'];
const DIRECTIONS: CallDirection[] = ['INCOMING', 'OUTGOING'];
const STATUSES: CallStatus[] = ['UNREVIEWED', 'REVIEWED'];
// Most calls whose status one request changes (data_provider's limit too).
const MAX_BATCH = 1000;

export class CallService {
  #calls: CallClient;
  #users: UserService;
  #prompts: PromptClient;
  #transcription: ProcessingModule;
  #analysis: ProcessingModule;

  constructor(
    calls: CallClient,
    users: UserService,
    prompts: PromptClient,
    transcription: ProcessingModule,
    analysis: ProcessingModule,
  ) {
    this.#calls = calls;
    this.#users = users;
    this.#prompts = prompts;
    this.#transcription = transcription;
    this.#analysis = analysis;
  }

  /**
   * Calls with the names of their employees, filtered and sorted (newest first if no sort is given).
   * Calls without a rating come last, whichever the order. An employee gets only their own calls.
   */
  async list(by: User, query: CallQuery = {}): Promise<Call[]> {
    const { direction, status, from, to, sort = 'startedAt', order = 'desc' } = query;
    const userId = canReview(by) ? query.userId : by.id;
    if (direction !== undefined && !DIRECTIONS.includes(direction)) {
      throw new HttpError(400, `Поле "direction" должно быть одним из: ${DIRECTIONS.join(', ')}`);
    }
    if (status !== undefined && !STATUSES.includes(status)) {
      throw new HttpError(400, `Поле "status" должно быть одним из: ${STATUSES.join(', ')}`);
    }
    if (!SORTS.includes(sort)) throw new HttpError(400, `Поле "sort" должно быть одним из: ${SORTS.join(', ')}`);
    if (order !== 'asc' && order !== 'desc') throw new HttpError(400, 'Поле "order" должно быть asc или desc');

    // data_provider filters by employee, status and period; it doesn't know directions.
    const [calls, users] = await Promise.all([this.#calls.list({ userId, status, from, to }), this.#users.list()]);
    const names = new Map(users.map((user) => [user.id, user.name]));
    const sign = order === 'asc' ? 1 : -1;
    return calls
      .filter((call) => direction === undefined || call.direction === direction)
      .map((call) => toCall(call, names.get(call.userId) ?? '—'))
      .sort((a, b) => {
        const [x, y] = [a[sort], b[sort]];
        if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0);
        return compare(x, y) * sign;
      });
  }

  /** The call with its employee, review, recording, and its transcription and analysis with their latest runs. */
  async get(by: User, id: string): Promise<CallDetails> {
    const call = await this.#visible(by, id);
    const [users, recording, transcription, transcriptionTask, analysis, analysisTask] = await Promise.all([
      this.#users.list(),
      this.#calls.getFile(call.fileId),
      this.#calls.findTranscription(id),
      this.#calls.lastTask(id, 'TRANSCRIPTION'),
      this.#calls.findAnalysis(id),
      this.#calls.lastTask(id, 'ANALYSIS'),
    ]);
    const names = new Map(users.map((user) => [user.id, user.name]));
    const [transcriptionFile, document] = transcription
      ? await Promise.all([this.#calls.getFile(transcription.fileId), this.#calls.getTranscriptionDocument(transcription.id)])
      : [null, null];
    const { reviewerId, reviewedAt } = call.status;
    return {
      ...toCall(call, names.get(call.userId) ?? '—'),
      review: reviewedAt ? { reviewerName: (reviewerId && names.get(reviewerId)) || null, reviewedAt } : null,
      recording: toFileInfo(recording),
      transcription: transcription &&
        transcriptionFile &&
        document && {
          createdAt: transcription.createdAt,
          file: toFileInfo(transcriptionFile),
          lines: toLines(document),
        },
      transcriptionTask: transcriptionTask && toTaskInfo(transcriptionTask),
      analysis: analysis && (await this.#toAnalysisInfo(analysis)),
      analysisTask: analysisTask && toTaskInfo(analysisTask),
    };
  }

  async downloadRecording(by: User, id: string): Promise<Response> {
    return this.#calls.downloadFile((await this.#visible(by, id)).fileId);
  }

  async downloadTranscription(by: User, id: string): Promise<Response> {
    await this.#visible(by, id);
    const transcription = await this.#calls.findTranscription(id);
    if (!transcription) throw new HttpError(404, `У звонка ${id} нет транскрибации`);
    return this.#calls.downloadFile(transcription.fileId);
  }

  /** The transcription module creates the task and runs it; the page then follows it through get(). */
  async requestTranscription(by: User, id: string): Promise<void> {
    await this.#visible(by, id);
    await this.#transcription.request(id);
  }

  /** Same for the analysis, made with the default prompt. */
  async requestAnalysis(by: User, id: string): Promise<void> {
    await this.#visible(by, id);
    await this.#analysis.request(id);
  }

  /** Admins and the system admin review calls; REVIEWED records them as the reviewer. */
  async setStatus(by: User, id: string, status: CallStatus): Promise<void> {
    if (!canReview(by)) throw new HttpError(403, 'Отмечать звонки проверенными может только администратор');
    if (!STATUSES.includes(status)) throw new HttpError(400, `Поле "status" должно быть одним из: ${STATUSES.join(', ')}`);
    await this.#calls.updateStatus(id, status, status === 'REVIEWED' ? by.id : undefined);
  }

  /** The same status for many calls at once (all or none); how many were changed. */
  async setStatuses(by: User, input: { ids?: unknown; status?: unknown }): Promise<number> {
    if (!canReview(by)) throw new HttpError(403, 'Отмечать звонки проверенными может только администратор');
    const { ids, status } = input ?? {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => typeof id === 'string' && id)) {
      throw new HttpError(400, `Выберите от 1 до ${MAX_BATCH} звонков`);
    }
    if (!STATUSES.includes(status as CallStatus)) {
      throw new HttpError(400, `Поле "status" должно быть одним из: ${STATUSES.join(', ')}`);
    }
    return this.#calls.updateStatuses(ids, status as CallStatus, status === 'REVIEWED' ? by.id : undefined);
  }

  /** An employee sees only their own calls; another one's is "not found", as if it didn't exist. */
  async #visible(by: User, id: string): Promise<ProviderCall> {
    const call = await this.#calls.get(id);
    if (!canReview(by) && call.userId !== by.id) throw new HttpError(404, `Звонок ${id} не найден`);
    return call;
  }

  async #toAnalysisInfo(analysis: ProviderAnalysis): Promise<AnalysisInfo> {
    // Deleting a prompt clears promptId, so a set one still exists; a failed lookup only loses the name.
    const prompt = analysis.promptId && (await this.#prompts.get(analysis.promptId).catch(() => null));
    return {
      rating: analysis.rating,
      scores: analysis.scores.map(({ category, score, comment }) => ({
        category,
        score,
        comment: typeof comment === 'string' ? comment : '',
      })),
      summary: analysis.summary,
      promptName: prompt ? prompt.name : null,
      createdAt: analysis.createdAt,
    };
  }
}

function toCall(call: ProviderCall, userName: string): Call {
  return {
    id: call.id,
    userId: call.userId,
    userName,
    clientPhone: call.clientPhone,
    direction: call.direction,
    startedAt: call.startedAt,
    durationSec: call.durationSec,
    status: call.status.value,
    rating: call.rating,
  };
}

/** The phrases with their times; without phrases, the whole text as one line. */
function toLines(document: ProviderTranscriptionDocument): TranscriptLine[] {
  const utterances = Array.isArray(document.utterances) ? document.utterances : [];
  const lines = utterances
    .map((utterance: { start?: unknown; text?: unknown }) => ({
      start: typeof utterance?.start === 'number' ? utterance.start : null,
      text: typeof utterance?.text === 'string' ? utterance.text.trim() : '',
    }))
    .filter((line) => line.text);
  if (lines.length > 0) return lines;
  const text = typeof document.text === 'string' ? document.text.trim() : '';
  return text ? [{ start: null, text }] : [];
}

function toFileInfo(file: ProviderFile): FileInfo {
  return { name: file.name, sizeBytes: file.sizeBytes };
}

function toTaskInfo(task: ProviderTask): TaskInfo {
  return {
    status: task.status,
    error: task.error,
    createdAt: task.createdAt,
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
  };
}

function compare(a: string | number, b: string | number): number {
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ru');
}

export const callService = new CallService(
  new CallClient(dataProvider),
  userService,
  new PromptClient(dataProvider),
  transcriptionModule,
  analysisModule,
);
