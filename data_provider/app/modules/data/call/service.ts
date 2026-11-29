import { database } from '#app/infrastructure/database.ts';
import { audioDuration } from '#app/modules/data/file/duration.ts';
import type { FileContent } from '#app/modules/data/file/entity.ts';
import { fileService } from '#app/modules/data/file/service.ts';
import type { FileService } from '#app/modules/data/file/service.ts';
import { CALL_STATUSES } from '#app/modules/data/status/entity.ts';
import type { Status, UpdateStatusInput } from '#app/modules/data/status/entity.ts';
import { statusService } from '#app/modules/data/status/service.ts';
import type { StatusService } from '#app/modules/data/status/service.ts';
import { TaskRepository } from '#app/modules/data/task/repository.ts';
import { transcriptionService } from '#app/modules/data/transcription/service.ts';
import type { TranscriptionService } from '#app/modules/data/transcription/service.ts';
import { checkPage } from '#app/infrastructure/page.ts';
import { CALL_DIRECTIONS, CALL_SORTS, CallError } from './entity.ts';
import type {
  AssignReviewerInput,
  Call,
  CallFilter,
  CallMetadata,
  CallPage,
  CreateCallInput,
  Recording,
  UpdateCallInput,
} from './entity.ts';
import { PHONE_RULE, formatPhone } from './phone.ts';
import { CallRepository } from './repository.ts';

// Most calls whose status one request changes.
const MAX_BATCH = 1000;
const MAX_DESCRIPTION = 5000;

export class CallService {
  #calls: CallRepository;
  #files: FileService;
  #statuses: StatusService;
  #transcriptions: TranscriptionService;
  // Not the task service: it uses this service, so it would be a cycle.
  #tasks: Pick<TaskRepository, 'findUnfinished'>;

  constructor(
    calls: CallRepository,
    files: FileService,
    statuses: StatusService,
    transcriptions: TranscriptionService,
    tasks: Pick<TaskRepository, 'findUnfinished'>,
  ) {
    this.#calls = calls;
    this.#files = files;
    this.#statuses = statuses;
    this.#transcriptions = transcriptions;
    this.#tasks = tasks;
  }

  /**
   * Uploads the recording (with the file module's validation), then saves the call as UNREVIEWED.
   * Its length is read from the recording.
   */
  async create({ recording, ...metadata }: CreateCallInput): Promise<Call> {
    const checked = validate(metadata, true) as Omit<CallMetadata, 'durationSec'>;
    const file = await this.#uploadRecording(recording);
    try {
      return await this.#calls.create({ ...checked, durationSec: lengthOf(recording) }, file.id);
    } catch (err) {
      await this.#files.delete(file.id).catch(() => {});
      throw err;
    }
  }

  async get(id: string): Promise<Call> {
    return (await this.#calls.findById(id)) ?? notFound(id);
  }

  /** One page of the calls that match (50 if no limit is given), and how many match in all. */
  async list(filter: CallFilter = {}): Promise<CallPage> {
    const page = checkPage(filter, (message) => {
      throw new CallError(400, message);
    });
    if (filter.direction !== undefined && !CALL_DIRECTIONS.includes(filter.direction)) {
      throw new CallError(400, `Поле "direction" должно быть одним из: ${CALL_DIRECTIONS.join(', ')}`);
    }
    if (filter.sort !== undefined && !CALL_SORTS.includes(filter.sort)) {
      throw new CallError(400, `Поле "sort" должно быть одним из: ${CALL_SORTS.join(', ')}`);
    }
    if (filter.order !== undefined && filter.order !== 'asc' && filter.order !== 'desc') {
      throw new CallError(400, 'Поле "order" должно быть asc или desc');
    }
    if (filter.status !== undefined && !CALL_STATUSES.includes(filter.status)) {
      throw new CallError(400, `Поле "status" должно быть одним из: ${CALL_STATUSES.join(', ')}`);
    }
    if (filter.reviewerId !== undefined && (typeof filter.reviewerId !== 'string' || !filter.reviewerId)) {
      throw new CallError(400, 'Поле "reviewerId" должно быть id пользователя или none');
    }
    for (const key of ['from', 'to'] as const) {
      if (filter[key] !== undefined && Number.isNaN(Date.parse(filter[key]))) {
        throw new CallError(400, `Поле "${key}" должно быть датой ISO-8601`);
      }
    }
    return this.#calls.list({ ...filter, ...page });
  }

  async update(id: string, input: UpdateCallInput): Promise<Call> {
    return (await this.#calls.update(id, validate(input, false))) ?? notFound(id);
  }

  async downloadRecording(id: string): Promise<FileContent> {
    return this.#files.download((await this.get(id)).fileId);
  }

  /**
   * Replaces the recording. Its transcription no longer matches the audio, so it is deleted,
   * and the analysis made from it with it. The status stays: only an admin changes it.
   */
  async replaceRecording(id: string, recording: Recording): Promise<Call> {
    const call = await this.get(id);
    const file = await this.#uploadRecording(recording);
    try {
      await this.#calls.update(id, { durationSec: lengthOf(recording) }, file.id);
    } catch (err) {
      await this.#files.delete(file.id).catch(() => {});
      throw err;
    }
    await this.#deleteTranscription(id);
    await this.#files.delete(call.fileId).catch((err) => console.error(`Старая запись ${call.fileId} не удалена:`, err));
    return this.get(id);
  }

  async updateStatus(id: string, input: UpdateStatusInput): Promise<Status> {
    return this.#statuses.update((await this.get(id)).status.id, input);
  }

  /** One reviewer (or none) for many calls, in one write; gives how many calls were changed. */
  async assignReviewer(input: AssignReviewerInput): Promise<number> {
    if (typeof input !== 'object' || input === null) throw new CallError(400, 'Тело запроса должно быть JSON-объектом');
    const { ids, reviewerId, onlyIfReviewerIn } = input;
    checkIds(ids);
    if (reviewerId !== null && (typeof reviewerId !== 'string' || !reviewerId)) {
      throw new CallError(400, 'Поле "reviewerId" должно быть id пользователя или null');
    }
    const reviewerOrNobody = (id: unknown) => id === null || (typeof id === 'string' && id !== '');
    if (onlyIfReviewerIn !== undefined && (!Array.isArray(onlyIfReviewerIn) || !onlyIfReviewerIn.every(reviewerOrNobody))) {
      throw new CallError(400, 'Поле "onlyIfReviewerIn" должно быть списком id пользователей и null');
    }
    return this.#calls.assignReviewer({
      ids: [...new Set(ids)],
      reviewerId,
      ...(onlyIfReviewerIn !== undefined && { onlyIfReviewerIn }),
    });
  }

  /** One status for many calls, in one write; unknown ids are skipped. Gives how many calls were changed. */
  async updateStatuses(input: UpdateStatusInput & { ids: string[] }): Promise<number> {
    if (typeof input !== 'object' || input === null) throw new CallError(400, 'Тело запроса должно быть JSON-объектом');
    const { ids, ...status } = input;
    checkIds(ids);
    return this.#statuses.updateForCalls([...new Set(ids)], status);
  }

  /** Deletes the call with everything that belongs to it: transcription, analysis, tasks, status and recording. */
  /** With its recording, transcription, analysis and tasks; not while a worker is processing it. */
  async delete(id: string): Promise<void> {
    const call = await this.get(id);
    // The worker would fail to save its result, and the call would vanish under it.
    if (await this.#tasks.findUnfinished(id)) {
      throw new CallError(409, 'Звонок нельзя удалить, пока идёт его транскрибация или анализ');
    }
    await this.#deleteTranscription(id);
    if (!(await this.#calls.delete(id))) notFound(id);
    await this.#files.delete(call.fileId).catch((err) => console.error(`Запись ${call.fileId} не удалена:`, err));
  }

  #uploadRecording({ name, data }: Recording) {
    return this.#files.upload({ name: name || 'recording', type: 'call_recording', data });
  }

  /** Deletes the transcription's file too; the database deletes its analysis. */
  async #deleteTranscription(callId: string): Promise<void> {
    for (const transcription of await this.#transcriptions.list(callId)) {
      await this.#transcriptions.delete(transcription.id);
    }
  }
}

/** Whole seconds of the recording, read from the file; the file module has already checked its format. */
function lengthOf({ data }: Recording): number {
  const seconds = audioDuration(data);
  if (seconds === null) throw new CallError(400, 'Не удалось определить длительность записи: файл повреждён или обрезан');
  return Math.round(seconds);
}

function checkIds(ids: unknown): asserts ids is string[] {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BATCH || !ids.every((id) => typeof id === 'string' && id)) {
    throw new CallError(400, `Поле "ids" должно быть списком от 1 до ${MAX_BATCH} id звонков`);
  }
}

/** Checks metadata at runtime (it comes from a request) and returns only the known fields. */
function validate(input: UpdateCallInput, isCreate: boolean): UpdateCallInput {
  if (typeof input !== 'object' || input === null) throw new CallError(400, 'Тело запроса должно быть JSON-объектом');
  const result: UpdateCallInput = {};
  const required = (key: keyof CallMetadata) => input[key] !== undefined || isCreate;

  if (required('userId')) {
    if (typeof input.userId !== 'string' || !input.userId) throw new CallError(400, 'Поле "userId" должно быть непустой строкой');
    result.userId = input.userId;
  }
  if (required('clientPhone')) {
    // Saved in one format, "+7 900 123 45-67", however it was written.
    const phone = typeof input.clientPhone === 'string' ? formatPhone(input.clientPhone) : null;
    if (phone === null) throw new CallError(400, PHONE_RULE);
    result.clientPhone = phone;
  }
  if (required('direction')) {
    if (!CALL_DIRECTIONS.includes(input.direction as never)) {
      throw new CallError(400, `Поле "direction" должно быть одним из: ${CALL_DIRECTIONS.join(', ')}`);
    }
    result.direction = input.direction as CallMetadata['direction'];
  }
  if (required('startedAt')) {
    if (typeof input.startedAt !== 'string' || Number.isNaN(Date.parse(input.startedAt))) {
      throw new CallError(400, 'Поле "startedAt" должно быть датой ISO-8601');
    }
    result.startedAt = input.startedAt;
  }
  if (!isCreate && input.reviewScore !== undefined) {
    const score = input.reviewScore;
    if (score !== null && (!Number.isInteger(score) || score < 0 || score > 10)) {
      throw new CallError(400, 'Поле "reviewScore" должно быть целым числом от 0 до 10 или null');
    }
    result.reviewScore = score;
  }
  if (!isCreate && input.description !== undefined) {
    const { description } = input;
    if (description !== null && typeof description !== 'string') {
      throw new CallError(400, 'Поле "description" должно быть строкой или null');
    }
    // An empty description is none.
    const text = description?.trim() || null;
    if (text !== null && text.length > MAX_DESCRIPTION) {
      throw new CallError(400, `Описание длиннее ${MAX_DESCRIPTION} символов`);
    }
    result.description = text;
  }
  return result;
}

function notFound(id: string): never {
  throw new CallError(404, `Звонок ${id} не найден`);
}

export const callService = new CallService(
  new CallRepository(database),
  fileService,
  statusService,
  transcriptionService,
  new TaskRepository(database),
);
