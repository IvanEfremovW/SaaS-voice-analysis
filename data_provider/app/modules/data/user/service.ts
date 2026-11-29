import { database } from '#app/infrastructure/database.ts';
import { checkPage } from '#app/infrastructure/page.ts';
import { SessionRepository } from '#app/modules/data/session/repository.ts';
import { ASSIGNABLE_ROLES, UserError } from './entity.ts';
import type { CheckPasswordInput, CreateUserInput, UpdateUserInput, User, UserPage } from './entity.ts';
import { PasswordHasher, passwordHasher } from './password.ts';
import { UserRepository } from './repository.ts';

const PASSWORD_LENGTH = { min: 8, max: 128 };
const SYSTEM_ADMIN_NAME = 'Системный администратор';

/** The system admin given in the env file (SYSTEM_ADMIN_EMAIL, SYSTEM_ADMIN_PASSWORD). */
export type SystemAdminSettings = { email: string; password: string };

export class UserService {
  #users: UserRepository;
  #passwords: PasswordHasher;
  #sessions: SessionRepository;

  constructor(users: UserRepository, passwords: PasswordHasher, sessions: SessionRepository) {
    this.#users = users;
    this.#passwords = passwords;
    this.#sessions = sessions;
  }

  /** A USER or an ADMIN; the one SYSTEM_ADMIN is made only at start (ensureSystemAdmin). */
  async create(input: CreateUserInput): Promise<User> {
    const fields = validate(input, true) as Omit<CreateUserInput, 'password'>;
    const passwordHash = await this.#passwords.hash(validatePassword(input.password));
    return this.#users.create({ ...fields, passwordHash });
  }

  async get(id: string): Promise<User> {
    return (await this.#users.findById(id)) ?? notFound(id);
  }

  /** All users when no offset or limit is given (e.g. for a select), otherwise one page of them. */
  async list(query: { offset?: number; limit?: number } = {}): Promise<UserPage> {
    if (query.offset === undefined && query.limit === undefined) return this.#users.list();
    return this.#users.list(
      checkPage(query, (message) => {
        throw new UserError(400, message);
      }),
    );
  }

  /** The system admin's role never changes. */
  async update(id: string, input: UpdateUserInput): Promise<User> {
    const change = validate(input, false);
    if (change.role !== undefined && (await this.get(id)).role === 'SYSTEM_ADMIN') {
      throw new UserError(409, 'Роль системного администратора не меняется');
    }
    return (await this.#users.update(id, change)) ?? notFound(id);
  }

  /**
   * Sets a new password and ends all of the user's sessions: anyone who knew the old one is logged out.
   * Who may change a password is decided by the caller, which knows who is logged in.
   */
  async setPassword(id: string, input: { password: string }): Promise<void> {
    if (typeof input !== 'object' || input === null) throw new UserError(400, 'Тело запроса должно быть JSON-объектом');
    const passwordHash = await this.#passwords.hash(validatePassword(input.password));
    if (!(await this.#users.setPasswordHash(id, passwordHash))) notFound(id);
    await this.#sessions.deleteByUser(id);
  }

  /** The user with this email and password. A wrong email and a wrong password get the same answer. */
  async checkPassword(input: CheckPasswordInput): Promise<User> {
    if (typeof input !== 'object' || input === null) throw new UserError(400, 'Тело запроса должно быть JSON-объектом');
    const { email, password } = input;
    if (typeof email !== 'string' || typeof password !== 'string') {
      throw new UserError(400, 'Поля "email" и "password" должны быть строками');
    }
    const found = await this.#users.findWithPasswordHash(email.trim().toLowerCase());
    const matches = await this.#passwords.verify(password, found?.passwordHash ?? null);
    if (!found || !matches) throw new UserError(401, 'Неверный email или пароль');
    return found.user;
  }

  /** Deletes the user and their sessions; the system admin can't be deleted. */
  async delete(id: string): Promise<void> {
    if ((await this.get(id)).role === 'SYSTEM_ADMIN') throw new UserError(409, 'Системного администратора нельзя удалить');
    if (!(await this.#users.delete(id))) notFound(id);
  }

  /**
   * Called at start. The first start with SYSTEM_ADMIN_EMAIL creates the system admin, or makes the user
   * with that email the system admin. Their password is set only while they have none, so a password changed
   * later in the site is kept. There is never a second system admin. Returns what happened, for the log.
   */
  async ensureSystemAdmin(settings: SystemAdminSettings | null): Promise<string> {
    const existing = await this.#users.findSystemAdmin();
    if (!settings) {
      return existing
        ? `Системный администратор: ${existing.user.email}`
        : 'Системного администратора нет: пользователями управлять некому (задайте SYSTEM_ADMIN_EMAIL и SYSTEM_ADMIN_PASSWORD)';
    }
    const email = validateEmail(settings.email, 'SYSTEM_ADMIN_EMAIL');
    if (existing && existing.user.email !== email) {
      return `Системный администратор уже есть (${existing.user.email}), SYSTEM_ADMIN_EMAIL=${email} не используется`;
    }

    const found = existing ?? (await this.#users.findWithPasswordHash(email));
    const passwordHash = () => this.#passwords.hash(validatePassword(settings.password, 'SYSTEM_ADMIN_PASSWORD'));
    if (!found) {
      await this.#users.create({ name: SYSTEM_ADMIN_NAME, email, role: 'SYSTEM_ADMIN', passwordHash: await passwordHash() });
      return `Создан системный администратор ${email}`;
    }
    const steps: string[] = [];
    if (found.user.role !== 'SYSTEM_ADMIN') {
      await this.#users.update(found.user.id, { role: 'SYSTEM_ADMIN' });
      steps.push('назначен системным администратором');
    }
    if (!found.passwordHash) {
      await this.#users.setPasswordHash(found.user.id, await passwordHash());
      steps.push('получил пароль из SYSTEM_ADMIN_PASSWORD');
    }
    return `Системный администратор: ${email}${steps.length ? ` (${steps.join(', ')})` : ''}`;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Checks the input at runtime (it comes from JSON) and returns only the known fields, without the password. */
function validate(input: UpdateUserInput, isCreate: boolean): UpdateUserInput {
  if (typeof input !== 'object' || input === null) throw new UserError(400, 'Тело запроса должно быть JSON-объектом');
  if (!isCreate && 'password' in input) throw new UserError(400, 'Пароль меняется через PUT /users/:id/password');
  const result: UpdateUserInput = {};

  if (input.name !== undefined || isCreate) {
    if (typeof input.name !== 'string' || !input.name.trim()) throw new UserError(400, 'Поле "name" должно быть непустой строкой');
    result.name = input.name.trim();
  }
  if (input.email !== undefined || isCreate) result.email = validateEmail(input.email, 'email');
  if (input.role !== undefined) {
    if (!ASSIGNABLE_ROLES.includes(input.role)) {
      throw new UserError(400, `Поле "role" должно быть одним из: ${ASSIGNABLE_ROLES.join(', ')} (системный администратор только один)`);
    }
    result.role = input.role;
  }
  return result;
}

function validateEmail(email: unknown, field: string): string {
  if (typeof email !== 'string' || !EMAIL.test(email.trim())) {
    throw new UserError(400, `Поле "${field}" должно быть корректным адресом почты`);
  }
  return email.trim().toLowerCase();
}

/** Kept exactly as typed (no trimming): spaces are allowed in a password. */
function validatePassword(password: unknown, field = 'password'): string {
  const { min, max } = PASSWORD_LENGTH;
  if (typeof password !== 'string' || password.length < min || password.length > max) {
    throw new UserError(400, `Поле "${field}" должно быть строкой длиной от ${min} до ${max} символов`);
  }
  return password;
}

function notFound(id: string): never {
  throw new UserError(404, `Пользователь ${id} не найден`);
}

export const userService = new UserService(new UserRepository(database), passwordHasher, new SessionRepository(database));
