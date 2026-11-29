import { HttpError } from '#backend/infrastructure/http.ts';
import type { User } from './entity.ts';

/** Admins and the system admin mark calls reviewed. */
export function canReview(user: User): boolean {
  return user.role === 'ADMIN' || user.role === 'SYSTEM_ADMIN';
}

/** Only the system admin manages users and prompts. */
export function checkSystemAdmin(user: User, message: string): void {
  if (user.role !== 'SYSTEM_ADMIN') throw new HttpError(403, message);
}
