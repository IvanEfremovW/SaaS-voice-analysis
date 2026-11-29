import { Form, Link, useActionData, useLoaderData, useNavigation } from 'react-router';
import { PublishedBadge } from '#frontend/components/PublishedBadge.tsx';
import type { PromptIntent, promptAction, promptLoader } from './route.ts';

export function PromptPage() {
  const prompt = useLoaderData<typeof promptLoader>();
  const result = useActionData<typeof promptAction>();
  const navigation = useNavigation();
  const sending = navigation.state !== 'idle';
  /** The error of the last sent form, if it was this one (a category's forms are told apart by its id). */
  const errorOf = (intents: PromptIntent[], categoryId: string | null = null) =>
    result && intents.includes(result.intent) && result.categoryId === categoryId && result.error ? (
      <span className="error">{result.error}</span>
    ) : null;

  return (
    // The key draws the page anew for another prompt, so the fields show its values.
    <div key={prompt.id}>
      <p>
        <Link to="/prompts">← Все промты</Link>
      </p>
      <h1>
        {prompt.name} {prompt.isDefault && <span className="badge default">по умолчанию</span>}
        <PublishedBadge prompt={prompt} />
      </h1>

      <section>
        <h2>Текст</h2>
        <Form method="post">
          <label className="field">
            Название
            <input name="name" defaultValue={prompt.name} required />
          </label>
          <label className="field">
            Инструкции для модели: что важно в звонках, как оценивать
            <textarea name="text" rows={10} defaultValue={prompt.text} />
          </label>
          <div className="row">
            <button type="submit" name="intent" value="save" disabled={sending}>
              Сохранить
            </button>
            {errorOf(['save'])}
          </div>
        </Form>
      </section>

      <section>
        <h2>Категории</h2>
        <p className="muted">
          Модель оценивает звонок по каждой категории целым числом от 0 до 10; рейтинг звонка — доля набранных баллов.
        </p>
        {prompt.categories.length === 0 && (
          <p className="muted">Категорий нет: пока их нет, звонки по этому промту не анализируются.</p>
        )}
        <ul className="plain">
          {prompt.categories.map((category) => (
            <li key={category.id}>
              <Form method="post" className="row">
                <input type="hidden" name="categoryId" value={category.id} />
                <input name="name" defaultValue={category.name} aria-label="Название" required />
                <input name="description" defaultValue={category.description} aria-label="Описание" placeholder="Что оценивать" />
                <button type="submit" name="intent" value="updateCategory" disabled={sending}>
                  Сохранить
                </button>
                <button
                  type="submit"
                  name="intent"
                  value="deleteCategory"
                  disabled={sending}
                  formNoValidate
                  onClick={(event) => {
                    if (!confirm(`Удалить категорию «${category.name}»?`)) event.preventDefault();
                  }}
                >
                  Удалить
                </button>
                {errorOf(['updateCategory', 'deleteCategory'], category.id)}
              </Form>
            </li>
          ))}
        </ul>
        {/* The key empties the fields once the new category is in the list. */}
        <Form method="post" className="row" key={prompt.categories.length}>
          <input name="name" placeholder="Новая категория" required />
          <input name="description" placeholder="Что оценивать (необязательно)" />
          <button type="submit" name="intent" value="addCategory" disabled={sending}>
            Добавить
          </button>
          {errorOf(['addCategory'])}
        </Form>
      </section>

      <section>
        <h2>Промт</h2>
        <Form
          method="post"
          className="row"
          onSubmit={(event) => {
            const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            if (submitter?.value === 'delete' && !confirm(`Удалить промт «${prompt.name}»?`)) event.preventDefault();
          }}
        >
          {!prompt.isPublished && (
            <button type="submit" name="intent" value="publish" disabled={sending}>
              Опубликовать
            </button>
          )}
          {/* The default prompt is always published: admins get it first when they ask for an analysis. */}
          {prompt.isPublished && (
            <button type="submit" name="intent" value="unpublish" disabled={sending || prompt.isDefault}>
              Сделать черновиком
            </button>
          )}
          {prompt.isPublished && !prompt.isDefault && (
            <button type="submit" name="intent" value="makeDefault" disabled={sending}>
              Сделать промтом по умолчанию
            </button>
          )}
          <button type="submit" name="intent" value="delete" disabled={sending || prompt.isDefault}>
            Удалить промт
          </button>
        </Form>
        {prompt.isDefault && (
          <p className="muted">
            Промт по умолчанию всегда опубликован, и его нельзя удалить: администраторы получают его первым, когда
            запускают анализ. Чтобы сделать его черновиком или удалить, сначала сделайте промтом по умолчанию другой.
          </p>
        )}
        {!prompt.isPublished && (
          <p className="muted">
            Черновик видите только вы: администраторы не могут выбрать его для анализа. Чтобы они его увидели,
            опубликуйте его.
          </p>
        )}
        <div className="row">{errorOf(['makeDefault', 'publish', 'unpublish', 'delete'])}</div>
      </section>
    </div>
  );
}
