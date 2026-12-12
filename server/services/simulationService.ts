import crypto from 'crypto';
import Database from 'better-sqlite3';
import { getIstDateString, istDateTimeUtcIso, nowUtcIso } from '../utils/time';
import { writeAuditLog } from './auditService';
import { generateNextTaskId } from './taskService';

export interface SimulationStepLog {
  step: number;
  title: string;
  actor: string;
  detail: string;
  timestamp: string;
  taskStatus?: string;
}

export function runSqlDemoSimulation(db: Database.Database): {
  createdTaskId: string;
  steps: SimulationStepLog[];
} {
  const baseMs = Date.now();
  const stepIso = (offsetMin: number) => new Date(baseMs + offsetMin * 60_000).toISOString();

  const bhavika = db.prepare("SELECT id, name, department_id FROM users WHERE id = 'emp-bhavika'").get() as
    | { id: string; name: string; department_id: string }
    | undefined;
  const arpan = db.prepare("SELECT id, name FROM users WHERE id = 'emp-arpan'").get() as
    | { id: string; name: string }
    | undefined;

  const assigneeId = bhavika?.id || 'emp-bhavika';
  const assigneeName = bhavika?.name || 'Bhavika';
  const deptId = bhavika?.department_id || 'dept-fo';
  const reviewerId = arpan?.id || 'emp-arpan';
  const reviewerName = arpan?.name || 'Arpan';

  const tx = db.transaction(() => {
    const simTaskId = generateNextTaskId(db);
    const dueUtc = istDateTimeUtcIso(0, 18, 0);

    const steps: SimulationStepLog[] = [
      { step: 1, title: 'Management creates a task for Bhavika', actor: reviewerName, detail: `Created ${simTaskId}: "Inspect poolside lighting & safety signage at Edgewater Bungalows".`, timestamp: stepIso(-10), taskStatus: 'NEW' },
      { step: 2, title: "Task appears in employee's task list", actor: 'MORII System', detail: `${simTaskId} persisted in SQLite and routed to ${assigneeName}.`, timestamp: stepIso(-9), taskStatus: 'NEW' },
      { step: 3, title: 'Employee accepts the task', actor: assigneeName, detail: `${assigneeName} confirmed receipt (accepted_at stamped).`, timestamp: stepIso(-8), taskStatus: 'ACCEPTED' },
      { step: 4, title: 'Employee updates task to IN_PROGRESS', actor: assigneeName, detail: `${assigneeName} started on-site inspection.`, timestamp: stepIso(-6), taskStatus: 'IN_PROGRESS' },
      { step: 5, title: 'System simulates a deadline reminder', actor: 'MORII Reminder Scheduler', detail: `Reminder logged in Notifications & Simulated WhatsApp Log for ${simTaskId}.`, timestamp: stepIso(-4), taskStatus: 'IN_PROGRESS' },
      { step: 6, title: 'Employee submits task as DONE', actor: assigneeName, detail: `${assigneeName} submitted completion notes.`, timestamp: stepIso(-3), taskStatus: 'SUBMITTED' },
      { step: 7, title: 'Completion evidence attached', actor: assigneeName, detail: 'Attached demo placeholder evidence: edgewater-pool-lights-sim.mp4.', timestamp: stepIso(-3), taskStatus: 'SUBMITTED' },
      { step: 8, title: "Task appears in supervisor's verification queue", actor: 'MORII Verification Queue', detail: `${simTaskId} queued for independent supervisor review.`, timestamp: stepIso(-2), taskStatus: 'SUBMITTED' },
      { step: 9, title: 'Supervisor approves the task', actor: reviewerName, detail: `${reviewerName} approved ${simTaskId} with verification note.`, timestamp: stepIso(-1), taskStatus: 'VERIFIED' },
      { step: 10, title: 'Task becomes VERIFIED', actor: 'MORII System', detail: `${simTaskId} locked as VERIFIED with UTC submission & verification timestamps.`, timestamp: stepIso(-1), taskStatus: 'VERIFIED' },
      { step: 11, title: 'Dashboard updates automatically', actor: 'MORII Dashboard', detail: 'Summary counts, audit log, and verification history updated.', timestamp: stepIso(0), taskStatus: 'VERIFIED' },
    ];

    db.prepare(
      `INSERT INTO tasks (
        id, title, description, assignee_id, created_by_id, department_id, property_id,
        priority, status, original_due_at, reviewer_id, evidence_required, is_evidence_mandatory,
        completion_notes, verification_status, verification_comments, source_channel, is_demo_record,
        created_at, accepted_at, submitted_at, verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'prop-edgewater', 'HIGH', 'VERIFIED', ?, ?, 'Video / Photo walkthrough', 1, ?, 'APPROVED', ?, 'DEMO_SIM', 1, ?, ?, ?, ?)`
    ).run(
      simTaskId,
      'Inspect poolside lighting & safety signage (Demo Simulation)',
      'Simulated end-to-end SQLite accountability task: inspect deck LEDs and pool depth signage.',
      assigneeId,
      reviewerId,
      deptId,
      dueUtc,
      reviewerId,
      'Replaced two flickering deck lamps, tested timer switch, and verified pool depth markers.',
      'Simulated supervisor approval: walkthrough evidence verified.',
      stepIso(-10),
      stepIso(-8),
      stepIso(-3),
      stepIso(-1)
    );

    db.prepare(
      `INSERT INTO task_evidence (
        id, task_id, file_name, mime_type, file_size_bytes, storage_path, file_type, summary, uploaded_by_id, uploaded_at
      ) VALUES (?, ?, 'edgewater-pool-lights-sim.mp4', 'video/mp4', 0, NULL, 'demo-placeholder', ?, ?, ?)`
    ).run(
      `ev-${simTaskId}`,
      simTaskId,
      'Demo video placeholder: 18-second walkthrough showing working pool lights at Edgewater Bungalows.',
      assigneeId,
      stepIso(-3)
    );

    db.prepare(
      `INSERT INTO verification_records (
        id, entity_type, entity_id, reviewer_id, decision, comments, verified_at
      ) VALUES (?, 'TASK', ?, ?, 'APPROVED', 'Simulated supervisor approval: walkthrough evidence verified.', ?)`
    ).run(`ver-${simTaskId}`, simTaskId, reviewerId, stepIso(-1));

    // Ensure at least one overdue, blocked, awaiting-verification task, and missing daily report exist
    const overdueCount = (
      db
        .prepare("SELECT COUNT(*) as cnt FROM tasks WHERE status NOT IN ('VERIFIED','CANCELLED') AND COALESCE(revised_due_at, original_due_at) < ?")
        .get(nowUtcIso()) as { cnt: number }
    ).cnt;
    if (overdueCount === 0) {
      const ovId = generateNextTaskId(db);
      db.prepare(
        `INSERT INTO tasks (
          id, title, description, assignee_id, created_by_id, department_id, property_id,
          priority, status, original_due_at, evidence_required, verification_status, source_channel, is_demo_record, created_at
        ) VALUES (?, 'Inspect monsoon waterproofing (Simulated Overdue)', 'Simulated overdue task.', 'emp-sanjeev', ?, 'dept-prop', 'prop-morii-sea', 'HIGH', 'IN_PROGRESS', ?, 'Photo', 'NOT_SUBMITTED', 'DEMO_SIM', 1, ?)`
      ).run(ovId, reviewerId, istDateTimeUtcIso(-1, 16, 0), istDateTimeUtcIso(-3, 9, 0));
    }

    const blockedCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM tasks WHERE status = 'BLOCKED'").get() as { cnt: number }
    ).cnt;
    if (blockedCount === 0) {
      const blId = generateNextTaskId(db);
      db.prepare(
        `INSERT INTO tasks (
          id, title, description, assignee_id, created_by_id, department_id, property_id,
          priority, status, original_due_at, blocker_reason, evidence_required, verification_status, source_channel, is_demo_record, created_at
        ) VALUES (?, 'Confirm linen supplier quote (Simulated Blocked)', 'Simulated blocked task.', 'emp-natasha', ?, 'dept-proc', 'prop-river-view', 'MEDIUM', 'BLOCKED', ?, 'Supplier GST quote pending.', 'Quote PDF', 'NOT_SUBMITTED', 'DEMO_SIM', 1, ?)`
      ).run(blId, reviewerId, istDateTimeUtcIso(1, 17, 0), istDateTimeUtcIso(-2, 10, 0));
    }

    const submittedCount = (
      db.prepare("SELECT COUNT(*) as cnt FROM tasks WHERE status = 'SUBMITTED'").get() as { cnt: number }
    ).cnt;
    if (submittedCount === 0) {
      const subId = generateNextTaskId(db);
      db.prepare(
        `INSERT INTO tasks (
          id, title, description, assignee_id, created_by_id, department_id, property_id,
          priority, status, original_due_at, reviewer_id, evidence_required, completion_notes,
          verification_status, source_channel, is_demo_record, created_at, submitted_at
        ) VALUES (?, 'Sanitize reception lounge (Simulated Awaiting Verification)', 'Submitted for verification.', ?, ?, ?, 'prop-edgewater', 'HIGH', 'SUBMITTED', ?, ?, 'Photo', 'Reception desk cleaned and stocked.', 'PENDING', 'DEMO_SIM', 1, ?, ?)`
      ).run(subId, assigneeId, reviewerId, deptId, dueUtc, reviewerId, stepIso(-5), stepIso(-2));
    }

    // Ensure Alicia doesn't have today's daily report so missing report exception shows
    db.prepare("DELETE FROM daily_work_reports WHERE employee_id = 'emp-alicia' AND report_date = ?").run(
      getIstDateString(0)
    );

    writeAuditLog(db, {
      actorId: reviewerId,
      action: 'RUN_DEMO_SIMULATION',
      entityType: 'SIMULATION',
      entityId: simTaskId,
      details: { stepsCount: steps.length },
    });

    db.prepare(
      `INSERT OR IGNORE INTO notifications (
        id, dedupe_key, recipient_id, category, title, message, related_entity_type, related_entity_id,
        channel, delivery_status, is_read, created_at
      ) VALUES (?, ?, ?, 'SIMULATION', ?, ?, 'TASK', ?, 'WHATSAPP_SIMULATED', 'SIMULATED_SENT', 0, ?)`
    ).run(
      `notif-sim-${crypto.randomUUID().slice(0, 8)}`,
      `SIM_REMINDER:${simTaskId}`,
      assigneeId,
      `Simulated Reminder: ${simTaskId}`,
      `[SIMULATED OUTBOUND — NOT SENT] Reminder for ${simTaskId}: Evidence required before 6:00 PM IST.`,
      simTaskId,
      stepIso(-4)
    );

    return { createdTaskId: simTaskId, steps };
  });

  return tx();
}
