/** USER: an employee. ADMIN: also reviews calls. SYSTEM_ADMIN: also manages users and prompts. */
export const USER_ROLES = ['USER', 'ADMIN', 'SYSTEM_ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** The roles the API gives. There is exactly one SYSTEM_ADMIN, made at start from SYSTEM_ADMIN_EMAIL. */
export const ASSIGNABLE_ROLES = ['USER', 'ADMIN'] as const;
export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];

/** The user never includes the password or its hash. */
export type User = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /** ISO-8601 */
  createdAt: string;
  updatedAt: string;
};

/** A user in the list, with the number of their calls (as the employee who had them). */
export type UserListItem = User & { callCount: number };

/** One page of users (or all of them), with the number of all users. */
export type UserPage = { users: UserListItem[]; total: number };

export type CreateUserInput = {
  name: string;
  email: string;
  /** Only its hash is stored. */
  password: string;
  /** USER if omitted */
  role?: AssignableRole;
};

/** The password is changed separately, with PUT /users/:id/password. */
export type UpdateUserInput = Partial<Omit<CreateUserInput, 'password'>>;

export type CheckPasswordInput = {
  email: string;
  password: string;
};

/** An error with the HTTP status the API answers with. */
export class UserError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
