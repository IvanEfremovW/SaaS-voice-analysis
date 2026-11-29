import { dataProvider } from '#backend/infrastructure/data-provider.ts';
import type { RawBody } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import { analysisModule, transcriptionModule } from '#backend/infrastructure/processing.ts';
import type { ProcessingModule } from '#backend/infrastructure/processing.ts';
import { PromptClient } from '#backend/modules/prompt/client.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { canReview, checkSystemAdmin } from '#backend/modules/user/roles.ts';
import { userService } from '#backend/modules/user/service.ts';
import type { UserService } from '#backend/modules/user/service.ts';
import { CallClient } from './client.ts';
import { SPEAKERS } from './entity.ts';
import type {
  AnalysisInfo,
  Call,
  CallDetails,
  CallList,
  CallQuery,
  CallStatus,
  DeleteResult,
  FileInfo,
  NewCallQuery,
  ReviewerResult,
  TaskInfo,
  TranscriptLine,
} from './entity.ts';
import type { ProviderAnalysis, ProviderCall, ProviderFile, ProviderTask, ProviderTranscriptionDocument } from './types.ts';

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
   * One page of the calls (50 unless asked otherwise) with the names of their employees, and how many match in all.
   * data_provider filters, sorts (newest first if no sort is given; no rating or score last) and pages them.
   * An employee gets only their own calls, and can't sort or filter by what they don't see (the rating, the score,
   * the review status).
   */
  async list(by: User, query: CallQuery = {}): Promise<CallList> {
    const admin = canReview(by);
    const { direction, from, to, order, offset, limit } = query;
    const userId = admin ? query.userId : by.id;
    // Who reviews and whether a call is reviewed is a matter of admins; filtering by it would tell an employee.
    const reviewerId = admin ? query.reviewerId : undefined;
    const status = admin ? query.status : undefined;
    const sort = !admin && (query.sort === 'rating' || query.sort === 'reviewScore') ? undefined : query.sort;

    const [{ calls, total }, users] = await Promise.all([
      this.#calls.list({ userId, reviewerId, status, direction, from, to, sort, order, offset, limit }),
      this.#users.list(),
    ]);
    const names = new Map(users.map((user) => [user.id, user.name]));
    return { calls: calls.map((call) => toCall(call, names, admin)), total };
  }

  /** The call with its employee, review, recording, and its transcription and analysis with their latest runs. */
  async get(by: User, id: string): Promise<CallDetails> {
    const call = await this.#visible(by, id);
    // An employee gets neither transcription nor analysis, so they aren't even read.
    const admin = canReview(by);
    const [users, recording, transcription, transcriptionTask, analysis, analysisTask] = await Promise.all([
      this.#users.list(),
      this.#calls.getFile(call.fileId),
      admin ? this.#calls.findTranscription(id) : null,
      admin ? this.#calls.lastTask(id, 'TRANSCRIPTION') : null,
      admin ? this.#calls.findAnalysis(id) : null,
      admin ? this.#calls.lastTask(id, 'ANALYSIS') : null,
    ]);
    const names = new Map(users.map((user) => [user.id, user.name]));
    const [transcriptionFile, document] = transcription
      ? await Promise.all([this.#calls.getFile(transcription.fileId), this.#calls.getTranscriptionDocument(transcription.id)])
      : [null, null];
    const { reviewerId, reviewedAt } = call.status;
    return {
      ...toCall(call, names, canReview(by)),
      review: admin && reviewedAt ? { reviewerName: (reviewerId && names.get(reviewerId)) || null, reviewedAt } : null,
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
    checkAdmin(by);
    await this.#visible(by, id);
    const transcription = await this.#calls.findTranscription(id);
    if (!transcription) throw new HttpError(404, `У звонка ${id} нет транскрибации`);
    return this.#calls.downloadFile(transcription.fileId);
  }

  /** The transcription module creates the task and runs it; the page then follows it through get(). */
  async requestTranscription(by: User, id: string): Promise<void> {
    checkAdmin(by);
    await this.#visible(by, id);
    await this.#transcription.request(id);
  }

  /** Same for the analysis, made with the default prompt. */
  /**
   * A new analysis with the chosen prompt, or the default one. Admins choose a published prompt; only the system
   * admin may try a draft.
   */
  async requestAnalysis(by: User, id: string, input: { promptId?: unknown } = {}): Promise<void> {
    checkAdmin(by);
    await this.#visible(by, id);
    const { promptId } = input ?? {};
    if (promptId === undefined || promptId === null || promptId === '') return this.#analysis.request(id);
    if (typeof promptId !== 'string') throw new HttpError(400, 'Поле "promptId" должно быть id промта');
    const prompt = await this.#prompts.get(promptId).catch((err: unknown) => {
      throw err instanceof HttpError && err.status === 404 ? new HttpError(400, 'Такого промта нет: обновите страницу') : err;
    });
    if (!prompt.isPublished && by.role !== 'SYSTEM_ADMIN') {
      throw new HttpError(403, 'Черновик промта может выбрать только системный администратор');
    }
    await this.#analysis.request(id, { prompt_id: promptId });
  }

  /** Admins and the system admin review calls; REVIEWED records them as the reviewer. */
  async setStatus(by: User, id: string, status: CallStatus): Promise<void> {
    if (!canReview(by)) throw new HttpError(403, 'Отмечать звонки проверенными может только администратор');
    if (!STATUSES.includes(status)) throw new HttpError(400, `Поле "status" должно быть одним из: ${STATUSES.join(', ')}`);
    await this.#calls.updateStatus(id, status, status === 'REVIEWED' ? by.id : undefined);
  }

  /**
   * An admin uploads a call: its recording (streamed on, never read into memory here) and who had it, with whom
   * and when. data_provider checks every field and the recording, and answers why it refuses.
   */
  async create(by: User, query: NewCallQuery, recording: RawBody): Promise<Call> {
    if (!canReview(by)) throw new HttpError(403, 'Загружать звонки может только администратор');
    const { userId, clientPhone, direction, startedAt, name } = query;
    const fields = Object.entries({ userId, clientPhone, direction, startedAt, name }).filter(([, value]) => value);
    const call = await this.#calls.create(Object.fromEntries(fields) as NewCallQuery, recording);
    const names = new Map((await this.#users.list()).map((user) => [user.id, user.name]));
    return toCall(call, names, true);
  }

  /**
   * An admin takes calls to review, or gives back the ones they have. Nobody gives calls to someone else:
   * calls already taken by another admin are skipped (checked in the same write), as are others' calls on release.
   */
  async setReviewer(by: User, input: { ids?: unknown; action?: unknown }): Promise<ReviewerResult> {
    if (!canReview(by)) throw new HttpError(403, 'Брать звонки на проверку может только администратор');
    const { ids, action } = input ?? {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => typeof id === 'string' && id)) {
      throw new HttpError(400, `Выберите от 1 до ${MAX_BATCH} звонков`);
    }
    if (action !== 'take' && action !== 'release') throw new HttpError(400, 'Поле "action" должно быть take или release');
    const unique = [...new Set(ids as string[])];
    const updated =
      action === 'take'
        ? await this.#calls.assignReviewer(unique, by.id, [null, by.id])
        : await this.#calls.assignReviewer(unique, null, [by.id]);
    return { updated, skipped: unique.length - updated };
  }

  /** Any admin writes the call's description, up to 5000 characters; an empty one or null clears it. */
  async setDescription(by: User, id: string, input: { description?: unknown }): Promise<void> {
    if (!canReview(by)) throw new HttpError(403, 'Описание звонка меняют только администраторы');
    const description = input?.description;
    if (description !== null && typeof description !== 'string') {
      throw new HttpError(400, 'Описание должно быть строкой или null');
    }
    await this.#calls.setDescription(id, description);
  }

  /** Any admin scores a call, 0 to 10, or clears the score with null. */
  async setReviewScore(by: User, id: string, input: { score?: unknown }): Promise<void> {
    if (!canReview(by)) throw new HttpError(403, 'Оценивать звонки может только администратор');
    const score = input?.score;
    if (score !== null && !(Number.isInteger(score) && (score as number) >= 0 && (score as number) <= 10)) {
      throw new HttpError(400, 'Оценка должна быть целым числом от 0 до 10');
    }
    await this.#calls.setReviewScore(id, score as number | null);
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

  /** Only the system admin deletes a call, for good: with its recording, transcription and analysis. */
  async delete(by: User, id: string): Promise<void> {
    checkSystemAdmin(by, 'Удалять звонки может только системный администратор');
    await this.#calls.delete(id);
  }

  /**
   * Deletes the chosen calls one by one. A call being transcribed or analysed right now (409), or already
   * deleted by someone else (404), is skipped; the rest go on.
   */
  async deleteMany(by: User, input: { ids?: unknown }): Promise<DeleteResult> {
    checkSystemAdmin(by, 'Удалять звонки может только системный администратор');
    const { ids } = input ?? {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => typeof id === 'string' && id)) {
      throw new HttpError(400, `Выберите от 1 до ${MAX_BATCH} звонков`);
    }
    const result: DeleteResult = { deleted: 0, skipped: 0 };
    for (const id of new Set(ids as string[])) {
      try {
        await this.#calls.delete(id);
        result.deleted++;
      } catch (err) {
        if (!(err instanceof HttpError && (err.status === 409 || err.status === 404))) throw err;
        result.skipped++;
      }
    }
    return result;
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

/**
 * names: the users' names by id, for the employee and the reviewer. forAdmin: the review status, the reviewer,
 * the score, the description and the rating are for admins only; an employee gets null for each.
 */
function toCall(call: ProviderCall, names: Map<string, string>, forAdmin: boolean): Call {
  return {
    id: call.id,
    userId: call.userId,
    userName: names.get(call.userId) ?? '—',
    reviewer: forAdmin && call.reviewerId ? { id: call.reviewerId, name: names.get(call.reviewerId) ?? '—' } : null,
    reviewScore: forAdmin ? call.reviewScore : null,
    description: forAdmin ? call.description : null,
    clientPhone: call.clientPhone,
    direction: call.direction,
    startedAt: call.startedAt,
    durationSec: call.durationSec,
    status: forAdmin ? call.status.value : null,
    rating: forAdmin ? call.rating : null,
  };
}

/**
 * The phrases with their times and speakers; without phrases, the whole text as one line. A stereo recording
 * is transcribed channel by channel, so each phrase knows its speaker; a mono one doesn't ("unknown").
 */
function toLines(document: ProviderTranscriptionDocument): TranscriptLine[] {
  const utterances = Array.isArray(document.utterances) ? document.utterances : [];
  const lines = utterances
    .map((utterance: { start?: unknown; text?: unknown; role?: unknown }) => ({
      start: typeof utterance?.start === 'number' ? utterance.start : null,
      speaker: SPEAKERS.find((speaker) => speaker === utterance?.role) ?? null,
      text: typeof utterance?.text === 'string' ? utterance.text.trim() : '',
    }))
    .filter((line) => line.text);
  if (lines.length > 0) return lines;
  const text = typeof document.text === 'string' ? document.text.trim() : '';
  return text ? [{ start: null, speaker: null, text }] : [];
}

/** Transcriptions and analyses are for admins only. */
function checkAdmin(by: User): void {
  if (!canReview(by)) throw new HttpError(403, 'Транскрибация и анализ доступны только администраторам');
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


export const callService = new CallService(
  new CallClient(dataProvider),
  userService,
  new PromptClient(dataProvider),
  transcriptionModule,
  analysisModule,
);
