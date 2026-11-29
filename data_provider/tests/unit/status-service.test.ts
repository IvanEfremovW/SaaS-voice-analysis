import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import type { DatabaseClient } from '#app/infrastructure/database.ts';
import { StatusError } from '#app/modules/data/status/entity.ts';
import type { CallStatus, Status, UpdateStatusInput } from '#app/modules/data/status/entity.ts';
import { StatusRepository } from '#app/modules/data/status/repository.ts';
import { StatusService } from '#app/modules/data/status/service.ts';
import type { StatusChange } from '#app/modules/data/status/types.ts';

class FakeStatusRepository extends StatusRepository {
  statuses = new Map<string, Status>();

  constructor() {
    super({} as DatabaseClient);
  }

  override async create(change: StatusChange): Promise<Status> {
    const now = new Date().toISOString();
    const status: Status = { id: randomUUID(), ...toFields(change), createdAt: now, updatedAt: now };
    this.statuses.set(status.id, status);
    return status;
  }

  override async findById(id: string) {
    return this.statuses.get(id) ?? null;
  }

  override async list(value?: CallStatus) {
    return [...this.statuses.values()].filter((s) => !value || s.value === value);
  }

  override async update(id: string, change: StatusChange) {
    const status = this.statuses.get(id);
    if (!status) return null;
    const updated = { ...status, ...toFields(change) };
    this.statuses.set(id, updated);
    return updated;
  }

  override async delete(id: string) {
    return this.statuses.delete(id);
  }
}

const toFields = ({ value, reviewerId, reviewedAt }: StatusChange) => ({
  value,
  reviewerId,
  reviewedAt: reviewedAt?.toISOString() ?? null,
});

const isStatusError = (status: number) => (err: unknown) => err instanceof StatusError && err.status === status;

describe('StatusService', () => {
  it('creates UNREVIEWED by default', async () => {
    const status = await new StatusService(new FakeStatusRepository()).create();
    assert.equal(status.value, 'UNREVIEWED');
    assert.equal(status.reviewerId, null);
    assert.equal(status.reviewedAt, null);
  });

  it('marking REVIEWED records the reviewer and the time; UNREVIEWED clears both', async () => {
    const service = new StatusService(new FakeStatusRepository());
    const { id } = await service.create();

    const reviewed = await service.update(id, { value: 'REVIEWED', reviewerId: 'admin1' });
    assert.equal(reviewed.reviewerId, 'admin1');
    assert.ok(reviewed.reviewedAt);

    const unreviewed = await service.update(id, { value: 'UNREVIEWED' });
    assert.equal(unreviewed.reviewerId, null);
    assert.equal(unreviewed.reviewedAt, null);
  });

  it('requires a reviewer for REVIEWED and refuses one for UNREVIEWED', async () => {
    const service = new StatusService(new FakeStatusRepository());
    const { id } = await service.create();
    await assert.rejects(service.update(id, { value: 'REVIEWED' }), isStatusError(400));
    await assert.rejects(service.update(id, { value: 'REVIEWED', reviewerId: '' }), isStatusError(400));
    await assert.rejects(service.update(id, { value: 'UNREVIEWED', reviewerId: 'admin1' }), isStatusError(400));
    await assert.rejects(service.create({ value: 'REVIEWED' }), isStatusError(400));
  });

  it('rejects unknown values', async () => {
    const service = new StatusService(new FakeStatusRepository());
    const { id } = await service.create();
    await assert.rejects(service.create({ value: 'DONE' as CallStatus }), isStatusError(400));
    await assert.rejects(service.update(id, { value: 'UPLOADED' } as unknown as UpdateStatusInput), isStatusError(400));
    await assert.rejects(service.update(id, null as unknown as UpdateStatusInput), isStatusError(400));
    await assert.rejects(service.list('DONE' as CallStatus), isStatusError(400));
  });

  it('answers 404 for an unknown status', async () => {
    const service = new StatusService(new FakeStatusRepository());
    await assert.rejects(service.get('nope'), isStatusError(404));
    await assert.rejects(service.update('nope', { value: 'UNREVIEWED' }), isStatusError(404));
    await assert.rejects(service.delete('nope'), isStatusError(404));
  });
});
