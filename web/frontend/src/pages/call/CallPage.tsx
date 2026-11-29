import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { Form, Link, useActionData, useLoaderData, useNavigation, useRevalidator } from 'react-router';
import type { CallDetails, TaskInfo, TranscriptLine } from '#backend/modules/call/entity.ts';
import type { PromptOption } from '#backend/modules/prompt/entity.ts';
import { StatusBadge } from '#frontend/components/StatusBadge.tsx';
import { canReview, isSystemAdmin, useCurrentUser } from '#frontend/currentUser.ts';
import {
  DIRECTION_LABELS,
  SPEAKER_LABELS,
  TASK_STATUS_LABELS,
  formatDate,
  formatDuration,
  formatRating,
  formatSize,
} from '#frontend/format.ts';
import type { CallIntent, callAction, callLoader } from './route.ts';

const REFRESH_MS = 5000;
// Every category is scored from 0 to 10 (data_provider checks it).
const MAX_SCORE = 10;

const inProgress = (task: TaskInfo | null) => task?.status === 'QUEUED' || task?.status === 'RUNNING';

export function CallPage() {
  const { call, prompts } = useLoaderData<typeof callLoader>();
  // What callAction returned, once a form has been sent.
  const result = useActionData<typeof callAction>();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const me = useCurrentUser();
  // Admins see and do everything here; an employee sees the call's details and recording only.
  const admin = canReview(me);
  // A call has at most one unfinished task, so both buttons wait while either step runs.
  const busy = inProgress(call.transcriptionTask) || inProgress(call.analysisTask);
  const disabled = busy || navigation.state !== 'idle';
  const errorOf = (intents: CallIntent[]) => (result && intents.includes(result.intent) ? result.error : null);

  // While a worker is busy, the loader runs again every few seconds, so the page shows when it is done.
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => revalidator.revalidate(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [busy, revalidator]);

  return (
    <>
      <p>
        <Link to="/calls">← Все звонки</Link>
      </p>
      <h1>Звонок {call.clientPhone}</h1>

      <section>
        <h2>Информация</h2>
        <table className="details">
          <tbody>
            <tr>
              <th>Дата</th>
              <td>{formatDate(call.startedAt)}</td>
            </tr>
            <tr>
              <th>Сотрудник</th>
              <td>{call.userName}</td>
            </tr>
            <tr>
              <th>Собеседник</th>
              <td>{call.clientPhone}</td>
            </tr>
            <tr>
              <th>Направление</th>
              <td>{DIRECTION_LABELS[call.direction]}</td>
            </tr>
            <tr>
              <th>Длительность</th>
              <td>{formatDuration(call.durationSec)}</td>
            </tr>
            {/* The rating, who reviews the call, the admins' score and the status are for admins; an employee
                doesn't see them. */}
            {admin && (
              <>
                <tr>
                  <th>Рейтинг</th>
                  <td>
                    {call.rating === null ? <span className="muted">нет анализа</span> : formatRating(call.rating)}
                  </td>
                </tr>
                <tr>
                  <th>Проверяющий</th>
                  <td>
                    <Reviewer call={call} error={errorOf(['take', 'release'])} disabled={navigation.state !== 'idle'} />
                  </td>
                </tr>
                <tr>
                  <th>Оценка проверяющего</th>
                  <td>
                    <ReviewScore
                      call={call}
                      error={errorOf(['score', 'clearScore'])}
                      disabled={navigation.state !== 'idle'}
                    />
                  </td>
                </tr>
                <tr>
                  <th>Статус</th>
                  <td>
                    <ReviewStatus
                      call={call}
                      error={errorOf(['REVIEWED', 'UNREVIEWED'])}
                      disabled={navigation.state !== 'idle'}
                    />
                  </td>
                </tr>
              </>
            )}
            <tr>
              <th>Запись</th>
              <td>
                {/* A plain link: the backend answers with the file, and "download" makes the browser save it. */}
                <a href={`/api/calls/${call.id}/recording`} download>
                  {call.recording.name}
                </a>{' '}
                <span className="muted">{formatSize(call.recording.sizeBytes)}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      {/* Description, transcription and analysis are for admins only. */}
      {admin && (
        <>
          <section>
            <h2>Описание</h2>
            <Description call={call} error={errorOf(['description'])} disabled={navigation.state !== 'idle'} />
          </section>

          <section>
            <h2>Транскрибация</h2>
            {call.transcription ? (
              <>
                <p>
                  <a href={`/api/calls/${call.id}/transcription`} download>
                    {call.transcription.file.name}
                  </a>{' '}
                  <span className="muted">
                    {formatSize(call.transcription.file.sizeBytes)}, создана {formatDate(call.transcription.createdAt)}
                  </span>
                </p>
                <Transcript lines={call.transcription.lines} />
              </>
            ) : (
              <p className="muted">Транскрибации нет</p>
            )}
            <LastRun task={call.transcriptionTask} />
            <RunForm
              intent="transcription"
              label={call.transcription ? 'Перегенерировать' : 'Сгенерировать'}
              confirmText={
                call.analysis
                  ? 'Текущая транскрибация и анализ звонка будут удалены. Продолжить?'
                  : call.transcription && 'Текущая транскрибация будет удалена. Продолжить?'
              }
              disabled={disabled}
              error={errorOf(['transcription'])}
            />
          </section>

          <section>
            <h2>Анализ</h2>
            {call.analysis ? (
              <Analysis analysis={call.analysis} />
            ) : (
              <p className="muted">
                {call.transcription
                  ? 'Анализа нет'
                  : 'Анализа нет: он делается по транскрибации, сначала сгенерируйте её'}
              </p>
            )}
            <LastRun task={call.analysisTask} />
            <RunForm
              intent="analysis"
              label={call.analysis ? 'Перегенерировать' : 'Сгенерировать'}
              confirmText={call.analysis && 'Текущий анализ будет удалён. Продолжить?'}
              disabled={disabled || !call.transcription}
              error={errorOf(['analysis'])}
            >
              <PromptChoice prompts={prompts} />
            </RunForm>
          </section>
        </>
      )}

      {isSystemAdmin(me) && (
        <section>
          <h2>Удаление</h2>
          <RunForm
            intent="delete"
            label="Удалить звонок"
            confirmText="Звонок удалится вместе с записью, транскрибацией и анализом. Это нельзя отменить. Удалить?"
            disabled={disabled}
            error={errorOf(['delete'])}
            hint={busy ? 'нельзя, пока идёт транскрибация или анализ' : 'вместе с записью, транскрибацией и анализом'}
            danger
          />
        </section>
      )}
    </>
  );
}

/** The admins' note about the call; saving an empty one clears it. The key keeps the field in step with it. */
function Description({ call, error, disabled }: { call: CallDetails; error: string | null; disabled: boolean }) {
  return (
    <Form method="post" key={call.description ?? ''}>
      <label className="field">
        Заметка администраторов о звонке, сотруднику не видна
        <textarea name="description" rows={4} maxLength={5000} defaultValue={call.description ?? ''} />
      </label>
      <div className="row">
        <button type="submit" name="intent" value="description" disabled={disabled}>
          Сохранить
        </button>
        {error && <span className="error">{error}</span>}
      </div>
    </Form>
  );
}

/** The admins' own score, 0 to 10; any admin sets, changes or clears it. The key keeps the field in step with it. */
function ReviewScore({ call, error, disabled }: { call: CallDetails; error: string | null; disabled: boolean }) {
  return (
    <Form method="post" className="row" key={call.reviewScore ?? 'none'}>
      <input
        name="score"
        type="number"
        min={0}
        max={10}
        step={1}
        required
        defaultValue={call.reviewScore ?? ''}
        aria-label="Оценка от 0 до 10"
        className="score"
      />
      <span className="muted">из 10</span>
      <button type="submit" name="intent" value="score" disabled={disabled}>
        Сохранить
      </button>
      {call.reviewScore !== null && (
        <button type="submit" name="intent" value="clearScore" disabled={disabled} formNoValidate>
          Убрать
        </button>
      )}
      {error && <span className="error">{error}</span>}
    </Form>
  );
}

/** Who has taken the call to review; an admin can take a free call or give back their own, not someone else's. */
function Reviewer({ call, error, disabled }: { call: CallDetails; error: string | null; disabled: boolean }) {
  const me = useCurrentUser();
  const mine = call.reviewer?.id === me.id;
  return (
    <Form method="post" className="row">
      {call.reviewer ? (
        <span>{mine ? `${call.reviewer.name} (вы)` : call.reviewer.name}</span>
      ) : (
        <span className="muted">никто</span>
      )}
      {canReview(me) && !call.reviewer && (
        <button type="submit" name="intent" value="take" disabled={disabled}>
          Взять на себя
        </button>
      )}
      {mine && (
        <button type="submit" name="intent" value="release" disabled={disabled}>
          Снять с себя
        </button>
      )}
      {error && <span className="error">{error}</span>}
    </Form>
  );
}

/** The status with who reviewed the call, and the button that changes it; admins only. */
function ReviewStatus({ call, error, disabled }: { call: CallDetails; error: string | null; disabled: boolean }) {
  const me = useCurrentUser();
  const next = call.status === 'REVIEWED' ? 'UNREVIEWED' : 'REVIEWED';
  return (
    <Form method="post" className="row">
      {call.status && <StatusBadge status={call.status} />}
      {call.review && (
        <span className="muted">
          {call.review.reviewerName ?? 'удалённый пользователь'}, {formatDate(call.review.reviewedAt)}
        </span>
      )}
      {canReview(me) && (
        <button type="submit" name="intent" value={next} disabled={disabled}>
          {next === 'REVIEWED' ? 'Отметить проверенным' : 'Снять отметку'}
        </button>
      )}
      {error && <span className="error">{error}</span>}
    </Form>
  );
}

/**
 * The text of the transcription, phrase by phrase with its time and, when known, its speaker in their own
 * colour; only to read. The two sides may talk at once, so phrases can overlap in time.
 */
function Transcript({ lines }: { lines: TranscriptLine[] }) {
  if (lines.length === 0) return <p className="muted">В транскрибации нет текста</p>;
  return (
    <div className="transcript">
      {lines.map((line, index) => (
        <p key={index}>
          {line.start !== null && <span className="time">{formatDuration(Math.floor(line.start))}</span>}
          {line.speaker && <span className={`speaker ${line.speaker}`}>{SPEAKER_LABELS[line.speaker]}</span>}
          <span>{line.text}</span>
        </p>
      ))}
    </div>
  );
}

function Analysis({ analysis }: { analysis: NonNullable<CallDetails['analysis']> }) {
  const total = analysis.scores.reduce((sum, { score }) => sum + score, 0);
  return (
    <>
      <p>
        Рейтинг <strong>{formatRating(analysis.rating)}</strong>{' '}
        <span className="muted">
          ({total} из {analysis.scores.length * MAX_SCORE} баллов), промт{' '}
          {analysis.promptName ? `«${analysis.promptName}»` : 'удалён'}, создан {formatDate(analysis.createdAt)}
        </span>
      </p>
      <table>
        <thead>
          <tr>
            <th>Категория</th>
            <th>Оценка</th>
            <th>Обоснование</th>
          </tr>
        </thead>
        <tbody>
          {analysis.scores.map((score) => (
            <tr key={score.category}>
              <td>{score.category}</td>
              <td>
                {score.score} / {MAX_SCORE}
              </td>
              <td>{score.comment || <span className="muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Резюме</h3>
      <p className="summary">{analysis.summary}</p>
    </>
  );
}

function LastRun({ task }: { task: TaskInfo | null }) {
  if (!task) return null;
  return (
    <p className="muted">
      Последний запуск: {TASK_STATUS_LABELS[task.status]},{' '}
      {formatDate(task.finishedAt ?? task.startedAt ?? task.createdAt)}
      {task.error && <span className="error"> — {task.error}</span>}
    </p>
  );
}

/** Which prompt a new analysis uses: the default one is chosen first; drafts (the system admin only) are marked. */
function PromptChoice({ prompts }: { prompts: PromptOption[] }) {
  if (prompts.length === 0) return <span className="muted">по промту по умолчанию</span>;
  return (
    <label className="row">
      <span className="muted">по промту</span>
      <select name="promptId" defaultValue={prompts.find((prompt) => prompt.isDefault)?.id ?? prompts[0]!.id}>
        {prompts.map((prompt) => (
          <option key={prompt.id} value={prompt.id}>
            {prompt.name}
            {prompt.isDefault ? ' (по умолчанию)' : ''}
            {prompt.isPublished ? '' : ' (черновик)'}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Sends a POST to this page's URL, which runs callAction; asks first if the current result will be deleted. */
function RunForm(props: {
  intent: CallIntent;
  label: string;
  confirmText: string | false | null;
  disabled: boolean;
  error: string | null;
  hint?: ReactNode;
  /** Looks like what it does can't be undone. */
  danger?: boolean;
  /** More fields of the form, after the button, e.g. which prompt to use */
  children?: ReactNode;
}) {
  return (
    <Form
      method="post"
      className="row"
      onSubmit={(event) => {
        if (props.confirmText && !confirm(props.confirmText)) event.preventDefault();
      }}
    >
      <button
        type="submit"
        name="intent"
        value={props.intent}
        disabled={props.disabled}
        className={props.danger ? 'danger' : undefined}
      >
        {props.label}
      </button>
      {props.children}
      {props.hint && <span className="muted">{props.hint}</span>}
      {props.error && <span className="error">{props.error}</span>}
    </Form>
  );
}
