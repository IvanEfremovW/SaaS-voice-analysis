import { Form, Link, useActionData, useLoaderData, useNavigation } from 'react-router';
import { Pager } from '#frontend/components/Pager.tsx';
import { formatDate } from '#frontend/format.ts';
import type { promptsAction, promptsLoader } from './route.ts';

export function PromptsPage() {
  const { prompts, total, page } = useLoaderData<typeof promptsLoader>();
  const result = useActionData<typeof promptsAction>();
  const navigation = useNavigation();

  return (
    <>
      <h1>Промты</h1>
      <p className="muted">
        Звонки анализируются по промту по умолчанию: модель читает его текст и оценивает звонок по каждой его категории
        от 0 до 10.
      </p>

      {prompts.length === 0 ? (
        <p className="muted">Промтов нет: пока вы не создадите промт, звонки не анализируются.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Название</th>
              <th>Категорий</th>
              <th>Изменён</th>
            </tr>
          </thead>
          <tbody>
            {prompts.map((prompt) => (
              <tr key={prompt.id}>
                <td>
                  <Link to={`/prompt/${prompt.id}`}>{prompt.name}</Link>{' '}
                  {prompt.isDefault && <span className="badge default">по умолчанию</span>}
                </td>
                <td>{prompt.categories.length}</td>
                <td>{formatDate(prompt.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager page={page} total={total} />

      <h2 className="spaced">Новый промт</h2>
      <Form method="post" className="row">
        <input name="name" placeholder="Название" required />
        <button type="submit" disabled={navigation.state !== 'idle'}>
          Создать
        </button>
        {result?.error && <span className="error">{result.error}</span>}
      </Form>
    </>
  );
}
