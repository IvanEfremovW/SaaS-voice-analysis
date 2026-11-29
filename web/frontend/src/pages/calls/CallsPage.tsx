import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Form, Link, useActionData, useLoaderData, useNavigation, useSearchParams } from 'react-router';
import type { CallSort, CallStatus } from '#backend/modules/call/entity.ts';
import { Pager } from '#frontend/components/Pager.tsx';
import { StatusBadge } from '#frontend/components/StatusBadge.tsx';
import { canReview, isSystemAdmin, useCurrentUser } from '#frontend/currentUser.ts';
import type { User } from '#backend/modules/user/entity.ts';
import { DIRECTION_LABELS, STATUS_LABELS, formatDate, formatDuration, formatRating } from '#frontend/format.ts';
import type { BulkIntent, callsAction, callsLoader } from './route.ts';

/** What happened to the chosen calls, in words. */
function outcome({ intent, updated, skipped }: { intent: BulkIntent; updated: number; skipped: number }): string {
  if (intent === 'status') return `Статус изменён у звонков: ${updated}`;
  if (intent === 'delete')
    return `Удалено звонков: ${updated}${skipped ? `, пропущено (идёт транскрибация или анализ): ${skipped}` : ''}`;
  if (intent === 'take')
    return `Взято на проверку: ${updated}${skipped ? `, пропущено (у другого проверяющего): ${skipped}` : ''}`;
  return `Снято с вас: ${updated}${skipped ? `, пропущено (не ваши): ${skipped}` : ''}`;
}

export function CallsPage() {
  // What callsLoader returned: the page is drawn only once the calls have arrived.
  const { calls, total, page, users, sort, order } = useLoaderData<typeof callsLoader>();
  const result = useActionData<typeof callsAction>();
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const value = (name: string) => searchParams.get(name) ?? '';
  // Admins pick calls to change their status or take them to review; an employee sees only their own calls.
  const me = useCurrentUser();
  const reviewer = canReview(me);
  // The other people who can review, for the reviewer filter.
  const otherReviewers = users.filter(
    (user: User) => user.id !== me.id && (user.role === 'ADMIN' || user.role === 'SYSTEM_ADMIN'),
  );

  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Only calls still in the list count (a filter may have hidden some).
  const chosen = calls.filter((call) => selected.has(call.id)).map((call) => call.id);
  const allChosen = calls.length > 0 && chosen.length === calls.length;
  // The row clicked last. Shift+click gives every row between it and the clicked one the clicked one's new
  // state, as in mail: a range is picked, or cleared, at once.
  const anchor = useRef<number | null>(null);
  const pick = (index: number, range: boolean) => {
    const select = !selected.has(calls[index]!.id);
    const from = range && anchor.current !== null ? Math.min(anchor.current, index) : index;
    const to = range && anchor.current !== null ? Math.max(anchor.current, index) : index;
    setSelected((current) => {
      const next = new Set(current);
      for (const call of calls.slice(from, to + 1)) {
        if (select) next.add(call.id);
        else next.delete(call.id);
      }
      return next;
    });
    anchor.current = index;
  };
  // Another list (a filter, a sort) has other rows at those places.
  useEffect(() => {
    anchor.current = null;
  }, [calls]);
  // Once the statuses are changed, a new choice starts.
  useEffect(() => {
    if (result && !result.error) setSelected(new Set());
  }, [result]);

  return (
    <>
      <div className="title-row">
        <h1>Звонки</h1>
        {reviewer && (
          <Link to="/calls/new" className="button">
            Загрузить звонок
          </Link>
        )}
      </div>

      {/* A plain GET form: "Показать" puts its fields into the URL (/calls?userId=...), so the loader runs again.
          The key draws the form anew when the URL changes some other way, e.g. by "Сбросить" or "Back". */}
      <Form key={searchParams.toString()} className="filters">
        {reviewer && (
          <label>
            Сотрудник
            <select name="userId" defaultValue={value('userId')}>
              <option value="">Все</option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {reviewer && (
          <label>
            Проверяющий
            <select name="reviewerId" defaultValue={value('reviewerId')}>
              <option value="">Все</option>
              <option value="none">Никто</option>
              <option value={me.id}>Я</option>
              {otherReviewers.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Направление
          <select name="direction" defaultValue={value('direction')}>
            <option value="">Все</option>
            <option value="INCOMING">{DIRECTION_LABELS.INCOMING}</option>
            <option value="OUTGOING">{DIRECTION_LABELS.OUTGOING}</option>
          </select>
        </label>
        {/* Whether a call is reviewed is for admins; an employee doesn't see it. */}
        {reviewer && (
          <label>
            Статус
            <select name="status" defaultValue={value('status')}>
              <option value="">Все</option>
              <option value="UNREVIEWED">{STATUS_LABELS.UNREVIEWED}</option>
              <option value="REVIEWED">{STATUS_LABELS.REVIEWED}</option>
            </select>
          </label>
        )}
        <label>
          С
          <input type="date" name="from" defaultValue={value('from')} />
        </label>
        <label>
          По
          <input type="date" name="to" defaultValue={value('to')} />
        </label>
        {/* Keeps the sort when the filter changes. */}
        <input type="hidden" name="sort" value={sort} />
        <input type="hidden" name="order" value={order} />
        <button type="submit">Показать</button>
        <Link to="/calls">Сбросить</Link>
      </Form>

      {reviewer && calls.length > 0 && (
        // Sends the chosen ids and the status to callsAction (a POST to this page's URL).
        <Form
          method="post"
          className="row bulk"
          onSubmit={(event) => {
            // The status change and deletion ask first; taking calls or giving them back is easy to undo.
            const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
            if (submitter?.value === 'delete') {
              const question = `Удалить выбранные звонки (${chosen.length}) вместе с записями, транскрибациями и анализами? Это нельзя отменить.`;
              if (!confirm(question)) event.preventDefault();
              return;
            }
            if (submitter?.value !== 'status') return;
            const status = new FormData(event.currentTarget).get('status') as CallStatus;
            if (!confirm(`Изменить статус выбранных звонков (${chosen.length}) на «${STATUS_LABELS[status]}»?`)) {
              event.preventDefault();
            }
          }}
        >
          <span title="Shift+щелчок выбирает все звонки между двумя щелчками">Выбрано: {chosen.length}</span>
          {chosen.map((id) => (
            <input key={id} type="hidden" name="ids" value={id} />
          ))}
          <select name="status" defaultValue="REVIEWED" aria-label="Новый статус">
            <option value="REVIEWED">{STATUS_LABELS.REVIEWED}</option>
            <option value="UNREVIEWED">{STATUS_LABELS.UNREVIEWED}</option>
          </select>
          <button
            type="submit"
            name="intent"
            value="status"
            disabled={chosen.length === 0 || navigation.state !== 'idle'}
          >
            Изменить статус
          </button>
          <span className="muted">·</span>
          <button
            type="submit"
            name="intent"
            value="take"
            disabled={chosen.length === 0 || navigation.state !== 'idle'}
          >
            Взять на себя
          </button>
          <button
            type="submit"
            name="intent"
            value="release"
            disabled={chosen.length === 0 || navigation.state !== 'idle'}
          >
            Снять с себя
          </button>
          {isSystemAdmin(me) && (
            <>
              <span className="muted">·</span>
              <button
                type="submit"
                name="intent"
                value="delete"
                className="danger"
                disabled={chosen.length === 0 || navigation.state !== 'idle'}
              >
                Удалить
              </button>
            </>
          )}
          {result?.error && <span className="error">{result.error}</span>}
          {result && !result.error && <span className="muted">{outcome(result)}</span>}
        </Form>
      )}

      {calls.length === 0 ? (
        <p className="muted">Звонков нет</p>
      ) : (
        <table>
          <thead>
            <tr>
              {reviewer && (
                <th className="pick">
                  <input
                    type="checkbox"
                    checked={allChosen}
                    onChange={() => setSelected(allChosen ? new Set() : new Set(calls.map((call) => call.id)))}
                    aria-label="Выбрать все звонки списка"
                  />
                </th>
              )}
              <SortableTh column="startedAt">Дата</SortableTh>
              <SortableTh column="userName">Сотрудник</SortableTh>
              <SortableTh column="clientPhone">Собеседник</SortableTh>
              <th>Направление</th>
              <SortableTh column="durationSec">Длительность</SortableTh>
              {reviewer && <SortableTh column="rating">Рейтинг</SortableTh>}
              {reviewer && <SortableTh column="reviewScore">Оценка</SortableTh>}
              {reviewer && <th>Статус</th>}
              {reviewer && <th>Проверяющий</th>}
            </tr>
          </thead>
          <tbody>
            {calls.map((call, index) => (
              <tr key={call.id}>
                {reviewer && (
                  <td className="pick">
                    {/* onClick, not onChange: only the click knows whether Shift was held. */}
                    <input
                      type="checkbox"
                      checked={selected.has(call.id)}
                      readOnly
                      onClick={(event) => pick(index, event.shiftKey)}
                      // Shift+click would also select the text between the rows.
                      onMouseDown={(event) => event.shiftKey && event.preventDefault()}
                      aria-label={`Выбрать звонок ${formatDate(call.startedAt)}`}
                    />
                  </td>
                )}
                <td>
                  <Link to={`/call/${call.id}`}>{formatDate(call.startedAt)}</Link>
                </td>
                <td>{call.userName}</td>
                <td>{call.clientPhone}</td>
                <td>{DIRECTION_LABELS[call.direction]}</td>
                <td>{formatDuration(call.durationSec)}</td>
                {reviewer && (
                  <td>{call.rating === null ? <span className="muted">—</span> : formatRating(call.rating)}</td>
                )}
                {reviewer && (
                  <td>{call.reviewScore === null ? <span className="muted">—</span> : `${call.reviewScore} / 10`}</td>
                )}
                {reviewer && <td>{call.status && <StatusBadge status={call.status} />}</td>}
                {reviewer && (
                  <td>
                    {call.reviewer ? (
                      call.reviewer.id === me.id ? (
                        <strong>Вы</strong>
                      ) : (
                        call.reviewer.name
                      )
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pager page={page} total={total} />
    </>
  );
}

/**
 * A column header that is a link to the same URL with another sort. The first click sorts the column
 * from the largest (the newest) down, the next one the other way.
 */
function SortableTh({ column, children }: { column: CallSort; children: ReactNode }) {
  const { sort, order } = useLoaderData<typeof callsLoader>();
  const [searchParams] = useSearchParams();

  const active = sort === column;
  const next = new URLSearchParams(searchParams);
  next.set('sort', column);
  next.set('order', active && order === 'desc' ? 'asc' : 'desc');
  // Another order puts other calls on each page, so it starts from the first one.
  next.delete('page');

  return (
    <th>
      <Link to={`?${next}`}>
        {children} {active ? order === 'desc' ? '▼' : '▲' : <span className="muted">↕</span>}
      </Link>
    </th>
  );
}
