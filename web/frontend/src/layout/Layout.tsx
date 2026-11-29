import { Form, NavLink, Outlet, useNavigation } from 'react-router';
import { isSystemAdmin, useCurrentUser } from '#frontend/currentUser.ts';
import { ROLE_LABELS } from '#frontend/format.ts';

export function Layout() {
  const user = useCurrentUser();
  // Not "idle" while the next page loads or a form is being sent.
  const navigation = useNavigation();

  return (
    <div className="layout">
      <nav className="sidebar">
        <p className="app-name">Анализ звонков</p>

        <h3>Общее</h3>
        <ul>
          <li>
            <NavLink to="/calls">Звонки</NavLink>
          </li>
          <li>
            <NavLink to="/user">Профиль</NavLink>
          </li>
        </ul>

        {isSystemAdmin(user) && (
          <>
            <h3>Администрирование</h3>
            <ul>
              <li>
                <NavLink to="/users">Пользователи</NavLink>
              </li>
              <li>
                <NavLink to="/prompts">Промты</NavLink>
              </li>
            </ul>
          </>
        )}

        <div className="account">
          <p>
            {user.name}
            <br />
            <span className="muted">{ROLE_LABELS[user.role]}</span>
          </p>
          {/* Sends a POST to /logout, whose action ends the session. */}
          <Form method="post" action="/logout">
            <button type="submit">Выйти</button>
          </Form>
        </div>
      </nav>

      <main className={navigation.state === 'idle' ? undefined : 'busy'}>
        <Outlet />
      </main>
    </div>
  );
}
