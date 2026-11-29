import { Form, useActionData, useNavigation } from 'react-router';
import type { loginAction } from './route.ts';

export function LoginPage() {
  const result = useActionData<typeof loginAction>();
  const navigation = useNavigation();

  return (
    <div className="login">
      <Form method="post">
        <h1>Анализ звонков</h1>
        <label className="field">
          Email
          <input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label className="field">
          Пароль
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        <button type="submit" disabled={navigation.state !== 'idle'}>
          Войти
        </button>
        {result?.error && <p className="error">{result.error}</p>}
      </Form>
    </div>
  );
}
