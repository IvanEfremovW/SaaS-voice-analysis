import type { CallStatus } from '#backend/modules/call/entity.ts';
import { STATUS_LABELS } from '#frontend/format.ts';

/** Whether the call is reviewed; its colour comes from styles.css (.badge.REVIEWED). */
export function StatusBadge({ status }: { status: CallStatus }) {
  return <span className={`badge ${status}`}>{STATUS_LABELS[status]}</span>;
}
