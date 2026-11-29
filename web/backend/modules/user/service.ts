import { dataProvider } from '#backend/infrastructure/data-provider.ts';
import { HttpError } from '#backend/infrastructure/http.ts';
import { UserClient } from './client.ts';
import type { CreateUserInput, User, UserPage } from './entity.ts';
import { checkSystemAdmin } from './roles.ts';
import type { ProviderUser } from './types.ts';

const MANAGE = 'Пользователями управляет только системный администратор';

export class UserService {
  #client: UserClient;

  constructor(client: UserClient) {
    this.#client = client;
  }

  /** All users, for everyone logged in: the calls page filters by them, and names come from them. */
  async list(): Promise<User[]> {
    return (await this.#client.list()).users.map(toUser);
  }

  /** One page of users with their numbers of calls, for the system admin's Users page. */
  async page(by: User, page: { offset?: string; limit?: string }): Promise<UserPage> {
    checkSystemAdmin(by, MANAGE);
    const { users, total } = await this.#client.list(page);
    return { users: users.map((user) => ({ ...toUser(user), callCount: user.callCount ?? 0 })), total };
  }

  async get(id: string): Promise<User> {
    return toUser(await this.#client.get(id));
  }

  /** The system admin creates employees and admins; data_provider checks the fields. */
  async create(by: User, input: CreateUserInput): Promise<User> {
    checkSystemAdmin(by, MANAGE);
    if (typeof input !== 'object' || input === null) throw new HttpError(400, 'Тело запроса должно быть JSON-объектом');
    // Only the known fields go on to data_provider.
    const { name, email, role, password } = input;
    const fields = Object.entries({ name, email, role, password }).filter(([, value]) => value !== undefined);
    return toUser(await this.#client.create(Object.fromEntries(fields) as CreateUserInput));
  }

  /** The system admin sets anyone's password, their own too; the user's sessions end. */
  async setPassword(by: User, id: string, input: { password?: unknown }): Promise<void> {
    checkSystemAdmin(by, MANAGE);
    if (typeof input?.password !== 'string') throw new HttpError(400, 'Поле "password" должно быть строкой');
    await this.#client.setPassword(id, input.password);
  }

  /** The system admin deletes users, but not themselves (data_provider refuses that anyway). */
  async delete(by: User, id: string): Promise<void> {
    checkSystemAdmin(by, MANAGE);
    if (by.id === id) throw new HttpError(400, 'Нельзя удалить самого себя');
    await this.#client.delete(id);
  }
}

/** Only these fields go to the browser, whatever else data_provider keeps about users. */
export function toUser(user: ProviderUser): User {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

export const userService = new UserService(new UserClient(dataProvider));
