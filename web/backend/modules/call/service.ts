import { dataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import { transcriptionApi } from '#backend/infrastructure/transcription.ts';
import type { TranscriptionApi } from '#backend/infrastructure/transcription.ts';
import { userService } from '#backend/modules/user/service.ts';
import type { UserService } from '#backend/modules/user/service.ts';
import { CallClient } from './client.ts';
import type { Call, CallDetails, CallDirection, CallQuery, CallSort, FileInfo, TaskInfo } from './entity.ts';
import type { ProviderCall, ProviderFile, ProviderTask } from './types.ts';

const SORTS: CallSort[] = ['startedAt', 'userName', 'clientPhone', 'direction', 'durationSec', 'status'];
const DIRECTIONS: CallDirection[] = ['INCOMING', 'OUTGOING'];

export class CallService {
  #calls: CallClient;
  #users: UserService;
  #transcription: TranscriptionApi;

  constructor(calls: CallClient, users: UserService, transcription: TranscriptionApi) {
    this.#calls = calls;
    this.#users = users;
    this.#transcription = transcription;
  }

  /** Calls with the names of their employees, filtered and sorted (newest first if no sort is given). */
  async list({ userId, direction, from, to, sort = 'startedAt', order = 'desc' }: CallQuery = {}): Promise<Call[]> {
    if (direction !== undefined && !DIRECTIONS.includes(direction)) {
      throw new HttpError(400, `Поле "direction" должно быть одним из: ${DIRECTIONS.join(', ')}`);
    }
    if (!SORTS.includes(sort)) throw new HttpError(400, `Поле "sort" должно быть одним из: ${SORTS.join(', ')}`);
    if (order !== 'asc' && order !== 'desc') throw new HttpError(400, 'Поле "order" должно быть asc или desc');

    const [calls, users] = await Promise.all([this.#calls.list({ userId, from, to }), this.#users.list()]);
    const names = new Map(users.map((user) => [user.id, user.name]));
    return calls
      .filter((call) => direction === undefined || call.direction === direction)
      .map((call) => toCall(call, names.get(call.userId) ?? '—'))
      .sort((a, b) => compare(a[sort], b[sort]) * (order === 'asc' ? 1 : -1));
  }

  /** The call with its employee, recording, transcription and the latest run of the transcription. */
  async get(id: string): Promise<CallDetails> {
    const call = await this.#calls.get(id);
    const [user, recording, transcription, task] = await Promise.all([
      this.#users.get(call.userId),
      this.#calls.getFile(call.fileId),
      this.#calls.findTranscription(id),
      this.#calls.lastTask(id, 'TRANSCRIPTION'),
    ]);
    const transcriptionFile = transcription && (await this.#calls.getFile(transcription.fileId));
    return {
      ...toCall(call, user.name),
      recording: toFileInfo(recording),
      transcription:
        transcription && transcriptionFile && { createdAt: transcription.createdAt, file: toFileInfo(transcriptionFile) },
      transcriptionTask: task && toTaskInfo(task),
    };
  }

  async downloadRecording(id: string): Promise<Response> {
    return this.#calls.downloadFile((await this.#calls.get(id)).fileId);
  }

  async downloadTranscription(id: string): Promise<Response> {
    const transcription = await this.#calls.findTranscription(id);
    if (!transcription) throw new HttpError(404, `У звонка ${id} нет транскрибации`);
    return this.#calls.downloadFile(transcription.fileId);
  }

  /** The transcription module creates the task and runs it; the page then follows it through get(). */
  async requestTranscription(id: string): Promise<void> {
    await this.#transcription.request(id);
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
    error: call.status.error,
  };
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

export const callService = new CallService(new CallClient(dataProvider), userService, transcriptionApi);
