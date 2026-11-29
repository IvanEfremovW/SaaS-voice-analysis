import type { User } from '#app/modules/data/user/entity.ts';

/** A login. Its token is given out only once, when it is created; only the token's hash is stored. */
export type Session = {
  id: string;
  userId: string;
  /** ISO-8601; moves on while the session is used */
  expiresAt: string;
  createdAt: string;
};

export type CreatedSession = {
  session: Session;
  /** What the browser keeps (in a cookie) and sends back to be recognized */
  token: string;
};

export type ResolvedSession = {
  session: Session;
  user: User;
};

/** An error with the HTTP status the API answers with. */
export class SessionError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
