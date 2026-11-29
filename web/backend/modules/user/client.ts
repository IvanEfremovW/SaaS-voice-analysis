import type { DataProvider } from '#backend/infrastructure/data-provider.ts';
import type { CreateUserInput } from './entity.ts';
import type { ProviderUser } from './types.ts';

/** The user routes of data_provider. Its 4xx answers (e.g. 409: the email is taken) are passed on as they are. */
export class UserClient {
  #dataProvider: DataProvider;

  constructor(dataProvider: DataProvider) {
    this.#dataProvider = dataProvider;
  }

  async list(): Promise<ProviderUser[]> {
    return (await this.#dataProvider.get<{ users: ProviderUser[] }>('/users')).users;
  }

  async get(id: string): Promise<ProviderUser> {
    return (await this.#dataProvider.get<{ user: ProviderUser }>(`/users/${encodeURIComponent(id)}`)).user;
  }

  async create(input: CreateUserInput): Promise<ProviderUser> {
    return (await this.#dataProvider.send<{ user: ProviderUser }>('POST', '/users', input)).user;
  }

  /** data_provider also ends all of the user's sessions. */
  async setPassword(id: string, password: string): Promise<void> {
    await this.#dataProvider.send('PUT', `/users/${encodeURIComponent(id)}/password`, { password });
  }

  async delete(id: string): Promise<void> {
    await this.#dataProvider.send('DELETE', `/users/${encodeURIComponent(id)}`);
  }
}
