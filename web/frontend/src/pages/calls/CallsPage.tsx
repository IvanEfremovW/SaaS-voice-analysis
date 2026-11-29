import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Form, Link, useActionData, useLoaderData, useNavigation, useSearchParams } from 'react-router';
import type { CallSort, CallStatus } from '#backend/modules/call/entity.ts';
import { StatusBadge } from '#frontend/components/StatusBadge.tsx';
import { canReview, useCurrentUser } from '#frontend/currentUser.ts';
import { DIRECTION_LABELS, STATUS_LABELS, formatDate, formatDuration, formatRating } from '#frontend/format.ts';
import type { callsAction, callsLoader } from './route.ts';

export function CallsPage() {
  // What callsLoader returned: the page is drawn only once the calls have arrived.
  const { calls, users, sort, order } = useLoaderData<typeof callsLoader>();
  const result = useActionData<typeof callsAction>();
  const navigation = useNavigation();
  const [searchParams] = useSearchParams();
  const value = (name: string) => searchParams.get(name) ?? '';
  // Admins pick calls to change their status together; an employee sees only their own calls, no picking.
  const reviewer = canReview(useCurrentUser());

  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Only calls still in the list count (a filter may have hidden some).
  const chosen = calls.filter((call) => selected.has(call.id)).map((call) => call.id);
  const allChosen = calls.length > 0 && chosen.length === calls.length;
  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // Once the statuses are changed, a new choice starts.
  useEffect(() => {
    if (result && !result.error) setSelected(new Set());
  }, [result]);

  return (
    <>
      <h1>Звонки</h1>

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
        <label>
          Направление
          <select name="direction" defaultValue={value('direction')}>
            <option value="">Все</option>
            <option value="INCOMING">{DIRECTION_LABELS.INCOMING}</option>
            <option value="OUTGOING">{DIRECTION_LABELS.OUTGOING}</option>
          </select>
        </label>
        <label>
          Статус
          <select name="status" defaultValue={value('status')}>
            <option value="">Все</option>
            <option value="UNREVIEWED">{STATUS_LABELS.UNREVIEWED}</option>
            <option value="REVIEWED">{STATUS_LABELS.REVIEWED}</option>
          </select>
        </label>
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
            const status = new FormData(event.currentTarget).get('status') as CallStatus;
            if (!confirm(`Изменить статус выбранных звонков (${chosen.length}) на «${STATUS_LABELS[status]}»?`)) {
              event.preventDefault();
            }
          }}
        >
          <span>Выбрано: {chosen.length}</span>
          {chosen.map((id) => (
            <input key={id} type="hidden" name="ids" value={id} />
          ))}
          <select name="status" defaultValue="REVIEWED" aria-label="Новый статус">
            <option value="REVIEWED">{STATUS_LABELS.REVIEWED}</option>
            <option value="UNREVIEWED">{STATUS_LABELS.UNREVIEWED}</option>
          </select>
          <button type="submit" disabled={chosen.length === 0 || navigation.state !== 'idle'}>
            Изменить статус
          </button>
          {result?.error && <span className="error">{result.error}</span>}
          {result && !result.error && <span className="muted">Статус изменён у звонков: {result.updated}</span>}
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
              <SortableTh column="clientPhone">Клиент</SortableTh>
              <th>Направление</th>
              <SortableTh column="durationSec">Длительность</SortableTh>
              <SortableTh column="rating">Рейтинг</SortableTh>
              <th>Статус</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((call) => (
              <tr key={call.id}>
                {reviewer && (
                  <td className="pick">
                    <input
                      type="checkbox"
                      checked={selected.has(call.id)}
                      onChange={() => toggle(call.id)}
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
                <td>{call.rating === null ? <span className="muted">—</span> : formatRating(call.rating)}</td>
                <td>
                  <StatusBadge status={call.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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

  return (
    <th>
      <Link to={`?${next}`}>
        {children} {active ? (order === 'desc' ? '▼' : '▲') : <span className="muted">↕</span>}
      </Link>
    </th>
  );
}
