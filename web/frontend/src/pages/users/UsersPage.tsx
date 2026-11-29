import { Form, Link, useActionData, useLoaderData, useNavigation } from 'react-router';
import { useCurrentUser } from '#frontend/currentUser.ts';
import { ROLE_LABELS, formatDate } from '#frontend/format.ts';
import type { UsersIntent, usersAction, usersLoader } from './route.ts';

const PASSWORD_MIN = 8;

export function UsersPage() {
  const { users, calls } = useLoaderData<typeof usersLoader>();
  const result = useActionData<typeof usersAction>();
  const me = useCurrentUser();
  const navigation = useNavigation();
  const sending = navigation.state !== 'idle';
  /** The outcome of the last sent form, if it was this one (a user's forms are told apart by their id). */
  const outcome = (intents: UsersIntent[], id: string | null = null) =>
    result && intents.includes(result.intent) && result.id === id ? result : null;
  const created = outcome(['create']);

  return (
    <>
      <h1>Пользователи</h1>

      <table>
        <thead>
          <tr>
            <th>Имя</th>
            <th>Email</th>
            <th>Роль</th>
            <th>Звонки</th>
            <th>Пароль</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {users.map((user) => {
            const userCalls = calls.filter((call) => call.userId === user.id);
            const password = outcome(['setPassword'], user.id);
            const removed = outcome(['delete'], user.id);
            return (
              <tr key={user.id}>
                <td>{user.name}</td>
                <td>{user.email}</td>
                <td>{ROLE_LABELS[user.role]}</td>
                <td>
                  {userCalls.length === 0 ? (
                    <span className="muted">нет</span>
                  ) : (
                    // <details> opens and closes by itself, no state needed.
                    <details>
                      <summary>Звонков: {userCalls.length}</summary>
                      <ul>
                        {userCalls.map((call) => (
                          <li key={call.id}>
                            <Link to={`/call/${call.id}`}>{formatDate(call.startedAt)}</Link>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </td>
                <td>
                  <details>
                    <summary>Сменить</summary>
                    {/* The key empties the field once the password is saved. */}
                    <Form method="post" className="row" key={password?.done ? 'saved' : 'editing'}>
                      <input type="hidden" name="id" value={user.id} />
                      <input name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN} required placeholder="Новый пароль" />
                      <button type="submit" name="intent" value="setPassword" disabled={sending}>
                        Сохранить
                      </button>
                    </Form>
                  </details>
                  {password?.done && <span className="muted">Пароль изменён, сессии пользователя завершены</span>}
                  {password?.error && <span className="error">{password.error}</span>}
                </td>
                <td>
                  {/* Each row has its own small form; the hidden field tells usersAction which user. */}
                  <Form
                    method="post"
                    onSubmit={(event) => {
                      if (!confirm(`Удалить пользователя ${user.name}?`)) event.preventDefault();
                    }}
                  >
                    <input type="hidden" name="id" value={user.id} />
                    <button
                      type="submit"
                      name="intent"
                      value="delete"
                      disabled={user.id === me.id || user.role === 'SYSTEM_ADMIN' || sending}
                    >
                      Удалить
                    </button>
                  </Form>
                  {removed?.error && <span className="error">{removed.error}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2 className="spaced">Новый пользователь</h2>
      {/* The key empties the fields once the user is created. */}
      <Form method="post" className="row" key={created?.done ? users.length : 'new'}>
        <input name="name" placeholder="Имя" required />
        <input name="email" type="email" placeholder="Email" autoComplete="off" required />
        <select name="role" defaultValue="USER" aria-label="Роль">
          <option value="USER">{ROLE_LABELS.USER}</option>
          <option value="ADMIN">{ROLE_LABELS.ADMIN}</option>
        </select>
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={PASSWORD_MIN}
          required
          placeholder={`Пароль, от ${PASSWORD_MIN} символов`}
        />
        <button type="submit" name="intent" value="create" disabled={sending}>
          Создать
        </button>
        {created?.error && <span className="error">{created.error}</span>}
      </Form>
      <p className="muted">
        Сотрудник видит звонки, администратор ещё и отмечает их проверенными. Пароль пользователю задаёт и меняет
        системный администратор.
      </p>
    </>
  );
}
