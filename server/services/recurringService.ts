import crypto from 'crypto';
import Database from 'better-sqlite3';
import { getIstDateString, nowUtcIso } from '../utils/time';
import { writeAuditLog } from './auditService';
import { ActorContext, HttpError } from './taskService';

export function ensureDailyRecurringInstances(
  db: Database.Database,
  dateIst = getIstDateString(0)
): { createdIds: string[] } {
  const templates = db
    .prepare(
      `SELECT * FROM recurring_task_templates
       WHERE is_active = 1 AND is_approved = 1 AND approval_status = 'APPROVED'`
    )
    .all() as Record<string, unknown>[];

  const createdIds: string[] = [];
  const now = nowUtcIso();

  const tx = db.transaction(() => {
    for (const tpl of templates) {
      const code = String(tpl.code);
      const id = `${code.toLowerCase()}-${dateIst}`;
      const existing = db
        .prepare('SELECT id FROM recurring_task_instances WHERE template_id = ? AND instance_date = ?')
        .get(tpl.id, dateIst);

      if (existing) continue;

      const assigneeId = (tpl.default_assignee_id as string) || 'emp-neha';
      db.prepare(
        `INSERT INTO recurring_task_instances (
          id, template_id, template_code, instance_date, assignee_id, status, created_at
        ) VALUES (?, ?, ?, ?, ?, 'PENDING', ?)`
      ).run(id, tpl.id, code, dateIst, assigneeId, now);

      createdIds.push(id);
    }
  });

  tx();
  return { createdIds };
}

export function submitRR01Instance(
  db: Database.Database,
  actor: ActorContext,
  instanceId: string,
  payload: {
    afterHoursCallsChecked: boolean;
    callCount: number;
    callbackCount: number;
    pendingCallbackCount: number;
    callbackSummary: string;
    unresolvedCallers: string;
    notes?: string;
    evidenceNote?: string;
  }
): void {
  const inst = db.prepare('SELECT * FROM recurring_task_instances WHERE id = ?').get(instanceId) as
    | Record<string, unknown>
    | undefined;
  if (!inst || inst.template_code !== 'RR01') {
    throw new HttpError(404, 'RR01 checklist instance not found.');
  }
  if (actor.roleCode === 'EMPLOYEE' && inst.assignee_id !== actor.id) {
    throw new HttpError(
      403,
      'You are not assigned to this RR01 checklist. Only the assigned employee, a Supervisor, or Management can submit it.'
    );
  }
  if (!payload.afterHoursCallsChecked) {
    throw new HttpError(400, 'Confirm that after-hours MyOperator calls were checked.');
  }
  if (payload.callbackSummary.trim().length < 4) {
    throw new HttpError(400, 'Please enter a callback summary.');
  }

  const now = nowUtcIso();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE recurring_task_instances SET
        status = 'SUBMITTED',
        after_hours_calls_checked = 1,
        call_count = ?,
        callback_count = ?,
        pending_callback_count = ?,
        callback_summary = ?,
        unresolved_callers = ?,
        notes = ?,
        evidence_note = ?,
        submitted_at = ?
      WHERE id = ?`
    ).run(
      payload.callCount,
      payload.callbackCount,
      payload.pendingCallbackCount,
      payload.callbackSummary.trim(),
      payload.unresolvedCallers.trim(),
      payload.notes?.trim() || null,
      payload.evidenceNote?.trim() || null,
      now,
      instanceId
    );

    writeAuditLog(db, {
      actorId: actor.id,
      action: 'SUBMIT_RR01',
      entityType: 'RECURRING',
      entityId: instanceId,
      details: {
        assignedEmployeeId: inst.assignee_id,
        submittedById: actor.id,
        callCount: payload.callCount,
        callbackCount: payload.callbackCount,
        pendingCallbackCount: payload.pendingCallbackCount,
      },
    });
  });

  tx();
}

export function submitOA01Instance(
  db: Database.Database,
  actor: ActorContext,
  instanceId: string,
  payload: {
    attendanceChecked: boolean;
    previousDayReportsReviewed: boolean;
    reportingOutTimesChecked: boolean;
    exceptionsRecorded: string;
    notes?: string;
  }
): void {
  const inst = db.prepare('SELECT * FROM recurring_task_instances WHERE id = ?').get(instanceId) as
    | Record<string, unknown>
    | undefined;
  if (!inst || inst.template_code !== 'OA01') {
    throw new HttpError(404, 'OA01 checklist instance not found.');
  }
  if (actor.roleCode === 'EMPLOYEE' && inst.assignee_id !== actor.id) {
    throw new HttpError(
      403,
      'You are not assigned to this OA01 checklist. Only the assigned employee, a Supervisor, or Management can submit it.'
    );
  }

  const reviewedCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM attendance_records WHERE reviewed_by_admin = 1').get() as {
      cnt: number;
    }
  ).cnt;

  const now = nowUtcIso();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE recurring_task_instances SET
        status = 'SUBMITTED',
        attendance_checked = ?,
        previous_day_reports_reviewed = ?,
        reporting_out_times_checked = ?,
        reviewed_record_count = ?,
        exceptions_recorded = ?,
        notes = ?,
        submitted_at = ?
      WHERE id = ?`
    ).run(
      payload.attendanceChecked ? 1 : 0,
      payload.previousDayReportsReviewed ? 1 : 0,
      payload.reportingOutTimesChecked ? 1 : 0,
      reviewedCount,
      payload.exceptionsRecorded.trim() || 'No exceptions recorded.',
      payload.notes?.trim() || null,
      now,
      instanceId
    );

    writeAuditLog(db, {
      actorId: actor.id,
      action: 'SUBMIT_OA01',
      entityType: 'RECURRING',
      entityId: instanceId,
      details: {
        assignedEmployeeId: inst.assignee_id,
        submittedById: actor.id,
        attendanceChecked: payload.attendanceChecked,
        previousDayReportsReviewed: payload.previousDayReportsReviewed,
        reportingOutTimesChecked: payload.reportingOutTimesChecked,
      },
    });
  });

  tx();
}

export function verifyRecurringInstance(
  db: Database.Database,
  actor: ActorContext,
  instanceId: string,
  decision: 'APPROVED' | 'REOPENED',
  comments: string
): void {
  if (actor.roleCode === 'EMPLOYEE') {
    throw new HttpError(403, 'Only Supervisors or Management can verify recurring checklists.');
  }
  const inst = db.prepare('SELECT * FROM recurring_task_instances WHERE id = ?').get(instanceId) as
    | Record<string, unknown>
    | undefined;
  if (!inst) throw new HttpError(404, 'Recurring checklist instance not found.');
  if (inst.assignee_id === actor.id) {
    throw new HttpError(403, 'Cannot self-verify your own recurring checklist submission.');
  }

  const now = nowUtcIso();
  const nextStatus = decision === 'APPROVED' ? 'VERIFIED' : 'REOPENED';
  const cleanComments = comments.trim() || (decision === 'APPROVED' ? 'Verified.' : 'Reopened for follow-up.');

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE recurring_task_instances SET
        status = ?, reviewer_id = ?, verified_at = ?, verification_notes = ?
      WHERE id = ?`
    ).run(nextStatus, actor.id, now, cleanComments, instanceId);

    db.prepare(
      `INSERT INTO verification_records (id, entity_type, entity_id, reviewer_id, decision, comments, verified_at)
       VALUES (?, 'RECURRING', ?, ?, ?, ?, ?)`
    ).run(`ver-${crypto.randomUUID().slice(0, 10)}`, instanceId, actor.id, decision, cleanComments, now);

    writeAuditLog(db, {
      actorId: actor.id,
      action: `VERIFY_RECURRING_${decision}`,
      entityType: 'RECURRING',
      entityId: instanceId,
      details: { templateCode: inst.template_code, comments: cleanComments },
    });
  });

  tx();
}

export function createProposedTemplate(
  db: Database.Database,
  actor: ActorContext,
  input: {
    code: string;
    title: string;
    description: string;
    departmentId: string;
    defaultAssigneeId: string;
  }
): string {
  if (actor.roleCode === 'EMPLOYEE') {
    throw new HttpError(403, 'Only Management or Supervisors can configure checklist templates.');
  }
  const cleanCode = input.code.trim().toUpperCase();
  if (cleanCode === 'RR01' || cleanCode === 'OA01') {
    throw new HttpError(409, `${cleanCode} is already an approved recurring duty.`);
  }
  const id = `tpl-${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${Date.now().toString().slice(-4)}`;
  const now = nowUtcIso();

  db.prepare(
    `INSERT INTO recurring_task_templates (
      id, code, title, description, department_id, default_assignee_id, cadence,
      is_approved, approval_status, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'DAILY', 0, 'PROPOSED_UNAPPROVED', 1, ?)`
  ).run(id, cleanCode, input.title.trim(), input.description.trim(), input.departmentId, input.defaultAssigneeId, now);

  writeAuditLog(db, {
    actorId: actor.id,
    action: 'CREATE_PROPOSED_TEMPLATE',
    entityType: 'RECURRING_TEMPLATE',
    entityId: id,
    details: { code: cleanCode, approvalStatus: 'PROPOSED_UNAPPROVED' },
  });

  return id;
}
