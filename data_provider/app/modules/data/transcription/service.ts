import { database } from '#app/infrastructure/database.ts';
import { FileError } from '#app/modules/data/file/entity.ts';
import type { FileContent } from '#app/modules/data/file/entity.ts';
import { fileService } from '#app/modules/data/file/service.ts';
import type { FileService } from '#app/modules/data/file/service.ts';
import { TranscriptionError } from './entity.ts';
import type { CreateTranscriptionInput, Transcription } from './entity.ts';
import { TranscriptionRepository } from './repository.ts';

export class TranscriptionService {
  #transcriptions: TranscriptionRepository;
  #files: FileService;

  constructor(transcriptions: TranscriptionRepository, files: FileService) {
    this.#transcriptions = transcriptions;
    this.#files = files;
  }

  /** Links an uploaded "transcription" file to a call; a call has at most one transcription. */
  async create(input: CreateTranscriptionInput): Promise<Transcription> {
    if (typeof input !== 'object' || input === null) throw new TranscriptionError(400, 'Тело запроса должно быть JSON-объектом');
    const { callId, fileId } = input;
    if (typeof callId !== 'string' || !callId) throw new TranscriptionError(400, 'Поле "callId" должно быть непустой строкой');
    if (typeof fileId !== 'string' || !fileId) throw new TranscriptionError(400, 'Поле "fileId" должно быть непустой строкой');

    const file = await this.#files.get(fileId).catch((err) => {
      throw err instanceof FileError && err.status === 404 ? new TranscriptionError(400, `Файла ${fileId} нет`) : err;
    });
    if (file.type !== 'transcription') {
      throw new TranscriptionError(400, `Файл ${fileId} имеет тип ${file.type}, а не transcription`);
    }

    const ofCall = await this.#transcriptions.findByCallId(callId);
    if (ofCall) throw new TranscriptionError(409, `У звонка ${callId} уже есть транскрибация ${ofCall.id}`);
    const ofFile = await this.#transcriptions.findByFileId(fileId);
    if (ofFile) throw new TranscriptionError(409, `Файл ${fileId} уже принадлежит транскрибации ${ofFile.id}`);

    return this.#transcriptions.create({ callId, fileId });
  }

  async get(id: string): Promise<Transcription> {
    return (await this.#transcriptions.findById(id)) ?? notFound(`Транскрибация ${id} не найдена`);
  }

  async getByCallId(callId: string): Promise<Transcription> {
    return (await this.#transcriptions.findByCallId(callId)) ?? notFound(`Транскрибация звонка ${callId} не найдена`);
  }

  /** All transcriptions, or only the one of the given call (an empty list if it has none). */
  async list(callId?: string): Promise<Transcription[]> {
    if (callId === undefined) return this.#transcriptions.list();
    const transcription = await this.#transcriptions.findByCallId(callId);
    return transcription ? [transcription] : [];
  }

  /** The transcription's file with its content (JSON). */
  async content(id: string): Promise<FileContent> {
    return this.#files.download((await this.get(id)).fileId);
  }

  /** Deletes the transcription and its file, which nothing else uses. */
  async delete(id: string): Promise<void> {
    const transcription = await this.get(id);
    if (!(await this.#transcriptions.delete(id))) notFound(`Транскрибация ${id} не найдена`);
    await this.#files.delete(transcription.fileId).catch((err) => {
      console.error(`Файл ${transcription.fileId} удалённой транскрибации ${id} не удалён:`, err);
    });
  }
}

function notFound(message: string): never {
  throw new TranscriptionError(404, message);
}

export const transcriptionService = new TranscriptionService(new TranscriptionRepository(database), fileService);
