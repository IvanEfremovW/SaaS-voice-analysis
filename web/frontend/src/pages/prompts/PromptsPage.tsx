import { Form, Link, useActionData, useLoaderData, useNavigation } from 'react-router';
import { Pager } from '#frontend/components/Pager.tsx';
import { PublishedBadge } from '#frontend/components/PublishedBadge.tsx';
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
        Модель читает текст промта и оценивает звонок по каждой его категории от 0 до 10. Администраторы выбирают промт
        при анализе звонка, сначала предлагается промт по умолчанию. Черновики видите и пробуете только вы.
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
                  <PublishedBadge prompt={prompt} />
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
        <label className="row" title="Черновик не видят администраторы; опубликовать его можно на странице промта">
          <input type="checkbox" name="draft" /> черновик
        </label>
        <button type="submit" disabled={navigation.state !== 'idle'}>
          Создать
        </button>
        {result?.error && <span className="error">{result.error}</span>}
      </Form>
    </>
  );
}
