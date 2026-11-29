// What the backend gives to the pages. The frontend imports these types (types only, never code).

/**
 * USER: an employee. ADMIN: also reviews calls. SYSTEM_ADMIN: also manages users and prompts;
 * there is exactly one, made by data_provider from SYSTEM_ADMIN_EMAIL.
 */
export type UserRole = 'USER' | 'ADMIN' | 'SYSTEM_ADMIN';

/** The roles a new user can get. */
export type AssignableRole = Exclude<UserRole, 'SYSTEM_ADMIN'>;

export type User = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
};

/** A user on the Users page, with the number of their calls. */
export type UserListItem = User & { callCount: number };

/** One page of users, and how many there are in all. */
export type UserPage = { users: UserListItem[]; total: number };

export type CreateUserInput = {
  name?: string;
  email?: string;
  role?: AssignableRole;
  password?: string;
};
