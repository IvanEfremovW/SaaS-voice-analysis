import { useState } from 'react';
import { Form, Link, useActionData, useLoaderData, useNavigation } from 'react-router';
import { DIRECTION_LABELS, formatDuration } from '#frontend/format.ts';
import type { uploadAction, uploadLoader } from './route.ts';

/** Now, as datetime-local wants it: "2026-11-29T10:15" in the browser's time zone. */
function nowLocal(): string {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function UploadPage() {
  const users = useLoaderData<typeof uploadLoader>();
  const result = useActionData<typeof uploadAction>();
  const navigation = useNavigation();
  const sending = navigation.state === 'submitting';
  // The browser reads the recording's length, so nobody has to type it; it stays editable.
  const [duration, setDuration] = useState('');
  const [durationHint, setDurationHint] = useState<string | null>(null);

  function readDuration(file: File | undefined) {
    setDuration('');
    setDurationHint(null);
    if (!file) return;
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration)) setDuration(String(Math.round(audio.duration)));
      else setDurationHint('Не удалось прочитать длительность записи — введите её');
      URL.revokeObjectURL(url);
    };
    audio.onerror = () => {
      setDurationHint('Браузер не смог прочитать запись — введите длительность');
      URL.revokeObjectURL(url);
    };
    audio.src = url;
  }

  return (
    <>
      <p>
        <Link to="/calls">← Все звонки</Link>
      </p>
      <h1>Загрузить звонок</h1>

      <Form method="post" encType="multipart/form-data">
        <label className="field">
          Запись (WAV, MP3, OGG, FLAC или M4A)
          <input
            type="file"
            name="recording"
            accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a"
            required
            onChange={(event) => readDuration(event.currentTarget.files?.[0])}
          />
        </label>
        <label className="field">
          Сотрудник
          <select name="userId" required defaultValue="">
            <option value="" disabled>
              Выберите сотрудника
            </option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.name} ({user.email})
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Телефон клиента
          <input name="clientPhone" type="tel" required placeholder="+7 900 123-45-67" />
        </label>
        <label className="field">
          Направление
          <select name="direction" defaultValue="INCOMING">
            <option value="INCOMING">{DIRECTION_LABELS.INCOMING}</option>
            <option value="OUTGOING">{DIRECTION_LABELS.OUTGOING}</option>
          </select>
        </label>
        <label className="field">
          Начало звонка
          <input name="startedAt" type="datetime-local" required defaultValue={nowLocal()} />
        </label>
        <label className="field">
          Длительность, секунд
          <span className="row">
            <input
              name="durationSec"
              type="number"
              min={0}
              step={1}
              required
              value={duration}
              onChange={(event) => setDuration(event.target.value)}
              className="score"
            />
            {duration && <span className="muted">{formatDuration(Number(duration))}</span>}
          </span>
          {durationHint && <span className="error">{durationHint}</span>}
        </label>
        <label className="field">
          Описание (необязательно, сотруднику не видно)
          <textarea name="description" rows={3} maxLength={5000} />
        </label>
        <div className="row">
          <button type="submit" disabled={sending}>
            {sending ? 'Загрузка…' : 'Загрузить'}
          </button>
          {result?.error && <span className="error">{result.error}</span>}
        </div>
      </Form>
    </>
  );
}
