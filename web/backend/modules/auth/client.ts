import type { DataProvider } from '#backend/infrastructure/data-provider.ts';
import type { ProviderUser } from '#backend/modules/user/types.ts';

export type ProviderSession = {
  id: string;
  userId: string;
  expiresAt: string;
};

/** The routes of data_provider for passwords and sessions. */
export class AuthClient {
  #dataProvider: DataProvider;

  constructor(dataProvider: DataProvider) {
    this.#dataProvider = dataProvider;
  }

  /** The user with this email and password; 401 if either is wrong. */
  async checkPassword(email: string, password: string): Promise<ProviderUser> {
    return (await this.#dataProvider.send<{ user: ProviderUser }>('POST', '/users/check-password', { email, password })).user;
  }

  async createSession(userId: string): Promise<{ session: ProviderSession; token: string }> {
    return this.#dataProvider.send('POST', '/sessions', { userId });
  }

  /** 401 if the token is unknown or the session has ended. The session lasts on. */
  async resolveSession(token: string): Promise<{ session: ProviderSession; user: ProviderUser }> {
    return this.#dataProvider.send('POST', '/sessions/resolve', { token });
  }

  async deleteSession(id: string): Promise<void> {
    await this.#dataProvider.send('DELETE', `/sessions/${encodeURIComponent(id)}`);
  }
}
