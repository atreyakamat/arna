import crypto from 'crypto';
import Database from 'better-sqlite3';
import { getIstDateString, nowUtcIso } from '../utils/time';
import { ensureDailyRecurringInstances } from './recurringService';
import { createNotificationIdempotent } from './notificationService';

export interface SchedulerSweepResult {
  dateIst: string;
  recurringCreated: number;
  notificationsCreated: number;
}

export function runSchedulerSweep(db: Database.Database): SchedulerSweepResult {
  const todayIst = getIstDateString(0);
  const now = nowUtcIso();
  const nowMs = Date.now();
  const upcomingCutoffIso = new Date(nowMs + 4 * 3600_000).toISOString();

  // 1. Idempotently ensure RR01 and OA01 daily instances exist
  const { createdIds } = ensureDailyRecurringInstances(db, todayIst);

  let notificationsCreated = 0;

  // 2. Overdue tasks -> deduplicated notifications
  const overdueTasks = db
    .prepare(
      `SELECT id, title, assignee_id, created_by_id FROM tasks
       WHERE status NOT IN ('VERIFIED', 'CANCELLED')
       AND COALESCE(revised_due_at, original_due_at) < ?`
    )
    .all(now) as { id: string; title: string; assignee_id: string; created_by_id: string }[];

  for (const t of overdueTasks) {
    const res = createNotificationIdempotent(db, {
      dedupeKey: `OVERDUE:${t.id}:${todayIst}`,
      recipientId: t.created_by_id,
      category: 'OVERDUE',
      title: `Overdue Task: ${t.id}`,
      message: `${t.id} ("${t.title}") has passed its deadline.`,
      relatedEntityType: 'TASK',
      relatedEntityId: t.id,
      alsoSimulateWhatsApp: true,
    });
    if (res.createdInApp) notificationsCreated++;
  }

  // 3. Upcoming deadline within 4 hours
  const upcomingTasks = db
    .prepare(
      `SELECT id, title, assignee_id FROM tasks
       WHERE status IN ('NEW', 'ACCEPTED', 'IN_PROGRESS', 'REOPENED')
       AND COALESCE(revised_due_at, original_due_at) >= ?
       AND COALESCE(revised_due_at, original_due_at) <= ?`
    )
    .all(now, upcomingCutoffIso) as { id: string; title: string; assignee_id: string }[];

  for (const t of upcomingTasks) {
    const res = createNotificationIdempotent(db, {
      dedupeKey: `UPCOMING:${t.id}:${todayIst}`,
      recipientId: t.assignee_id,
      category: 'UPCOMING_DEADLINE',
      title: `Upcoming Deadline: ${t.id}`,
      message: `${t.id} ("${t.title}") is due within 4 hours.`,
      relatedEntityType: 'TASK',
      relatedEntityId: t.id,
      alsoSimulateWhatsApp: true,
    });
    if (res.createdInApp) notificationsCreated++;
  }

  // 4. Pending verification reminders
  const submittedTasks = db
    .prepare("SELECT id, title, created_by_id FROM tasks WHERE status = 'SUBMITTED'")
    .all() as { id: string; title: string; created_by_id: string }[];

  for (const t of submittedTasks) {
    const res = createNotificationIdempotent(db, {
      dedupeKey: `PENDING_VERIFICATION:${t.id}:${todayIst}`,
      recipientId: t.created_by_id,
      category: 'PENDING_VERIFICATION',
      title: `Awaiting Verification: ${t.id}`,
      message: `${t.id} ("${t.title}") is awaiting supervisor review.`,
      relatedEntityType: 'TASK',
      relatedEntityId: t.id,
      alsoSimulateWhatsApp: false,
    });
    if (res.createdInApp) notificationsCreated++;
  }

  // 5. Missing attendance / daily reports today (after 11:00 IST or during sweep)
  const missingReports = db
    .prepare(
      `SELECT u.id, u.name FROM users u
       WHERE u.is_active = 1
       AND NOT EXISTS (
         SELECT 1 FROM daily_work_reports r
         WHERE r.employee_id = u.id AND r.report_date = ?
       )`
    )
    .all(todayIst) as { id: string; name: string }[];

  if (missingReports.length > 0) {
    const res = createNotificationIdempotent(db, {
      dedupeKey: `MISSING_REPORTS:${todayIst}`,
      recipientId: 'emp-admin-mgr',
      category: 'ATTENDANCE_EXCEPTION',
      title: `Missing Daily Reports (${todayIst})`,
      message: `${missingReports.length} staff member(s) have not submitted today's daily report yet.`,
      relatedEntityType: 'ATTENDANCE',
      relatedEntityId: todayIst,
      alsoSimulateWhatsApp: false,
    });
    if (res.createdInApp) notificationsCreated++;
  }

  return {
    dateIst: todayIst,
    recurringCreated: createdIds.length,
    notificationsCreated,
  };
}

function tryAcquireSchedulerLease(
  db: Database.Database,
  instanceId: string,
  leaseDurationMs: number
): boolean {
  const nowMs = Date.now();
  const expiresIso = new Date(nowMs + leaseDurationMs).toISOString();
  const tx = db.transaction(() => {
    const existing = db
      .prepare("SELECT value FROM application_settings WHERE key = 'scheduler_lease'")
      .get() as { value: string } | undefined;

    if (existing) {
      try {
        const parsed = JSON.parse(existing.value) as { instanceId?: string; expiresAtMs?: number };
        if (
          parsed.instanceId &&
          parsed.instanceId !== instanceId &&
          typeof parsed.expiresAtMs === 'number' &&
          parsed.expiresAtMs > nowMs
        ) {
          return false;
        }
      } catch {
        // overwrite malformed lease
      }
    }

    db.prepare(
      `INSERT INTO application_settings (key, value, updated_at) VALUES ('scheduler_lease', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(
      JSON.stringify({ instanceId, expiresAtMs: nowMs + leaseDurationMs, expiresAtUtc: expiresIso }),
      nowUtcIso()
    );
    return true;
  });
  return tx.immediate();
}

function releaseSchedulerLease(db: Database.Database, instanceId: string): void {
  try {
    const existing = db
      .prepare("SELECT value FROM application_settings WHERE key = 'scheduler_lease'")
      .get() as { value: string } | undefined;
    if (!existing) return;
    const parsed = JSON.parse(existing.value) as { instanceId?: string };
    if (parsed.instanceId === instanceId) {
      db.prepare("DELETE FROM application_settings WHERE key = 'scheduler_lease'").run();
    }
  } catch {
    // ignore cleanup during shutdown
  }
}

export function startLocalScheduler(
  db: Database.Database,
  intervalMs = 60_000
): () => void {
  const instanceId = `sched-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  const leaseDurationMs = Math.max(intervalMs * 2, 120_000);

  const runIfLeader = () => {
    try {
      if (!tryAcquireSchedulerLease(db, instanceId, leaseDurationMs)) {
        return;
      }
      runSchedulerSweep(db);
    } catch (err) {
      console.error('Periodic scheduler sweep error:', err);
    }
  };

  // Run immediately on startup safely (idempotent & lease-guarded)
  runIfLeader();

  const timer = setInterval(runIfLeader, intervalMs);

  return () => {
    clearInterval(timer);
    releaseSchedulerLease(db, instanceId);
  };
}
