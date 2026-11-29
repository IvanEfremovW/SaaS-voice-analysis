import { useState } from 'react';
import { Form, Link, useActionData, useLoaderData, useNavigation } from 'react-router';
import { DIRECTION_LABELS } from '#frontend/format.ts';
import { PHONE_RULE, formatPhone } from '#frontend/phone.ts';
import type { uploadAction, uploadLoader } from './route.ts';

/**
 * The other side's phone. Once the field is left, it shows the number as it will be saved ("+7 900 123 45-67"),
 * or what is wrong with it.
 */
function PhoneField() {
  const [checked, setChecked] = useState<{ phone: string | null } | null>(null);
  return (
    <label className="field">
      Телефон собеседника
      <input
        name="clientPhone"
        type="tel"
        required
        placeholder="+7 900 123-45-67"
        onBlur={(event) => setChecked(event.target.value.trim() ? { phone: formatPhone(event.target.value) } : null)}
        onChange={() => setChecked(null)}
        aria-invalid={checked?.phone === null}
      />
      {checked && checked.phone === null && <span className="error">{PHONE_RULE}</span>}
      {checked?.phone && <span className="muted">Сохранится как {checked.phone}</span>}
    </label>
  );
}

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

  return (
    <>
      <p>
        <Link to="/calls">← Все звонки</Link>
      </p>
      <h1>Загрузить звонок</h1>

      <Form method="post" encType="multipart/form-data">
        <label className="field">
          Запись (WAV, MP3, OGG, FLAC или M4A); длительность берётся из файла
          <input type="file" name="recording" accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a" required />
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
        <PhoneField />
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
