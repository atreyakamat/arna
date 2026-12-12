import crypto from 'crypto';
import Database from 'better-sqlite3';
import { getIstDateString, getIstHourMinute, nowUtcIso } from '../utils/time';
import { writeAuditLog } from './auditService';
import { ActorContext, HttpError } from './taskService';

export function checkIn(db: Database.Database, actor: ActorContext, propertyId: string): void {
  const todayIst = getIstDateString(0);
  const existing = db
    .prepare('SELECT id, check_in_at FROM attendance_records WHERE employee_id = ? AND attendance_date = ?')
    .get(actor.id, todayIst) as { id: string; check_in_at: string | null } | undefined;

  if (existing?.check_in_at) {
    throw new HttpError(409, 'Already checked in today.');
  }

  const now = nowUtcIso();
  const { hour, minute } = getIstHourMinute(now);
  const isLate = hour > 9 || (hour === 9 && minute > 30);

  const tx = db.transaction(() => {
    const id = `att-${actor.id}-${todayIst}`;
    db.prepare(
      `INSERT INTO attendance_records (
        id, employee_id, attendance_date, property_id, check_in_at, is_late_check_in, corrections_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, '[]', ?)`
    ).run(id, actor.id, todayIst, propertyId, now, isLate ? 1 : 0, now);

    writeAuditLog(db, {
      actorId: actor.id,
      action: 'ATTENDANCE_CHECK_IN',
      entityType: 'ATTENDANCE',
      entityId: id,
      details: { attendanceDate: todayIst, checkInAt: now, isLate },
    });
  });

  tx();
}

export function checkOut(db: Database.Database, actor: ActorContext): void {
  const todayIst = getIstDateString(0);
  const existing = db
    .prepare('SELECT id, check_in_at, check_out_at FROM attendance_records WHERE employee_id = ? AND attendance_date = ?')
    .get(actor.id, todayIst) as
    | { id: string; check_in_at: string | null; check_out_at: string | null }
    | undefined;

  if (!existing?.check_in_at) {
    throw new HttpError(400, 'Please check in before checking out.');
  }
  if (existing.check_out_at) {
    throw new HttpError(409, 'Already checked out today.');
  }

  const now = nowUtcIso();
  const tx = db.transaction(() => {
    db.prepare('UPDATE attendance_records SET check_out_at = ? WHERE id = ?').run(now, existing.id);
    writeAuditLog(db, {
      actorId: actor.id,
      action: 'ATTENDANCE_CHECK_OUT',
      entityType: 'ATTENDANCE',
      entityId: existing.id,
      details: { attendanceDate: todayIst, checkOutAt: now },
    });
  });
  tx();
}

export function correctAttendanceTimestamp(
  db: Database.Database,
  actor: ActorContext,
  recordId: string,
  field: 'checkInAt' | 'checkOutAt',
  newTimestampIso: string,
  reason: string
): void {
  if (reason.trim().length < 5) {
    throw new HttpError(400, 'A correction reason (minimum 5 characters) is mandatory.');
  }
  const rec = db.prepare('SELECT * FROM attendance_records WHERE id = ?').get(recordId) as
    | Record<string, unknown>
    | undefined;
  if (!rec) throw new HttpError(404, 'Attendance record not found.');

  const col = field === 'checkInAt' ? 'check_in_at' : 'check_out_at';
  const previousTimestamp = (rec[col] as string | null) ?? null;
  const parsedIso = new Date(newTimestampIso).toISOString();
  const existingCorrections = JSON.parse((rec.corrections_json as string) || '[]') as unknown[];
  const now = nowUtcIso();

  const newCorrection = {
    id: `corr-${crypto.randomUUID().slice(0, 8)}`,
    field,
    previousTimestamp,
    newTimestamp: parsedIso,
    reason: reason.trim(),
    correctedById: actor.id,
    correctedAt: now,
  };

  const tx = db.transaction(() => {
    db.prepare(`UPDATE attendance_records SET ${col} = ?, corrections_json = ? WHERE id = ?`).run(
      parsedIso,
      JSON.stringify([...existingCorrections, newCorrection]),
      recordId
    );
    writeAuditLog(db, {
      actorId: actor.id,
      action: 'CORRECT_ATTENDANCE_TIMESTAMP',
      entityType: 'ATTENDANCE',
      entityId: recordId,
      details: newCorrection,
    });
  });
  tx();
}

export function submitDailyWorkReport(
  db: Database.Database,
  actor: ActorContext,
  payload: {
    completedTaskIds: string[];
    pendingTaskIds: string[];
    blockers: string;
    workSummary: string;
  }
): void {
  if (payload.workSummary.trim().length < 6) {
    throw new HttpError(400, 'Work summary must be at least 6 characters.');
  }
  const todayIst = getIstDateString(0);
  const now = nowUtcIso();
  const id = `rep-${actor.id}-${todayIst}`;

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO daily_work_reports (
        id, employee_id, report_date, submitted_at, completed_task_ids_json,
        pending_task_ids_json, blockers, work_summary, reviewed_by_admin
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(employee_id, report_date) DO UPDATE SET
        submitted_at = excluded.submitted_at,
        completed_task_ids_json = excluded.completed_task_ids_json,
        pending_task_ids_json = excluded.pending_task_ids_json,
        blockers = excluded.blockers,
        work_summary = excluded.work_summary`
    ).run(
      id,
      actor.id,
      todayIst,
      now,
      JSON.stringify(payload.completedTaskIds),
      JSON.stringify(payload.pendingTaskIds),
      payload.blockers.trim() || 'None',
      payload.workSummary.trim()
    );

    writeAuditLog(db, {
      actorId: actor.id,
      action: 'SUBMIT_DAILY_REPORT',
      entityType: 'DAILY_REPORT',
      entityId: id,
      details: { reportDate: todayIst, completedCount: payload.completedTaskIds.length },
    });
  });
  tx();
}
