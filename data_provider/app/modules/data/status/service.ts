import { database } from '#app/infrastructure/database.ts';
import { CALL_STATUSES, StatusError } from './entity.ts';
import type { CallStatus, Status, UpdateStatusInput } from './entity.ts';
import { StatusRepository } from './repository.ts';
import type { StatusChange } from './types.ts';

export class StatusService {
  #statuses: StatusRepository;

  constructor(statuses: StatusRepository) {
    this.#statuses = statuses;
  }

  /** UNREVIEWED unless the input says otherwise. */
  async create(input: Partial<UpdateStatusInput> = {}): Promise<Status> {
    if (typeof input !== 'object' || input === null) throw new StatusError(400, 'Тело запроса должно быть JSON-объектом');
    return this.#statuses.create(toChange({ value: 'UNREVIEWED', ...input }));
  }

  async get(id: string): Promise<Status> {
    return (await this.#statuses.findById(id)) ?? notFound(id);
  }

  async list(value?: CallStatus): Promise<Status[]> {
    return this.#statuses.list(value === undefined ? undefined : checkValue(value));
  }

  /** Marking REVIEWED records who did it and when; UNREVIEWED clears both. */
  async update(id: string, input: UpdateStatusInput): Promise<Status> {
    return (await this.#statuses.update(id, toChange(input))) ?? notFound(id);
  }

  /** The same change for the statuses of many calls at once (all or none); how many were changed. */
  async updateForCalls(callIds: string[], input: UpdateStatusInput): Promise<number> {
    return this.#statuses.updateForCalls(callIds, toChange(input));
  }

  async delete(id: string): Promise<void> {
    if (!(await this.#statuses.delete(id))) notFound(id);
  }
}

function toChange(input: UpdateStatusInput): StatusChange {
  if (typeof input !== 'object' || input === null) throw new StatusError(400, 'Тело запроса должно быть JSON-объектом');
  const value = checkValue(input.value);
  if (value === 'UNREVIEWED') {
    if (input.reviewerId !== undefined) throw new StatusError(400, 'Поле "reviewerId" допустимо только со статусом REVIEWED');
    return { value, reviewerId: null, reviewedAt: null };
  }
  if (typeof input.reviewerId !== 'string' || !input.reviewerId) {
    throw new StatusError(400, 'Поле "reviewerId" должно указывать пользователя, проверившего звонок');
  }
  return { value, reviewerId: input.reviewerId, reviewedAt: new Date() };
}

function checkValue(value: unknown): CallStatus {
  if (!CALL_STATUSES.includes(value as CallStatus)) {
    throw new StatusError(400, `Поле "value" должно быть одним из: ${CALL_STATUSES.join(', ')}`);
  }
  return value as CallStatus;
}

function notFound(id: string): never {
  throw new StatusError(404, `Статус ${id} не найден`);
}

export const statusService = new StatusService(new StatusRepository(database));
