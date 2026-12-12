import crypto from 'crypto';
import Database from 'better-sqlite3';
import { nowUtcIso } from '../utils/time';
import { writeAuditLog } from './auditService';
import { createNotificationIdempotent } from './notificationService';

export type TaskStatus =
  | 'NEW'
  | 'ACCEPTED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'VERIFIED'
  | 'BLOCKED'
  | 'REOPENED'
  | 'CANCELLED';

export type RoleCode = 'MANAGEMENT' | 'SUPERVISOR' | 'EMPLOYEE';

export interface ActorContext {
  id: string;
  name: string;
  roleCode: RoleCode;
}

const VALID_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  NEW: ['ACCEPTED', 'BLOCKED', 'CANCELLED'],
  ACCEPTED: ['IN_PROGRESS', 'SUBMITTED', 'BLOCKED', 'CANCELLED'],
  IN_PROGRESS: ['SUBMITTED', 'BLOCKED', 'CANCELLED'],
  REOPENED: ['ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'BLOCKED', 'CANCELLED'],
  BLOCKED: ['IN_PROGRESS', 'ACCEPTED', 'CANCELLED'],
  SUBMITTED: ['VERIFIED', 'REOPENED'],
  VERIFIED: [],
  CANCELLED: [],
};

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function getActorContext(db: Database.Database, userId: string): ActorContext {
  const row = db
    .prepare(
      `SELECT u.id, u.name, r.code as roleCode
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = ? AND u.is_active = 1`
    )
    .get(userId) as { id: string; name: string; roleCode: RoleCode } | undefined;

  if (!row) {
    throw new HttpError(401, `Unknown or inactive demo user: ${userId}`);
  }
  return row;
}

export function generateNextTaskId(db: Database.Database): string {
  const setting = db
    .prepare("SELECT value FROM application_settings WHERE key = 'next_task_number'")
    .get() as { value: string } | undefined;

  let nextNum = setting ? Number(setting.value) : 109;
  if (!Number.isFinite(nextNum) || nextNum < 101) nextNum = 109;

  // Ensure uniqueness even if manual IDs exist
  while (db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(`MOR-${nextNum}`)) {
    nextNum++;
  }

  db.prepare(
    `INSERT INTO application_settings (key, value, updated_at) VALUES ('next_task_number', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(String(nextNum + 1), nowUtcIso());

  return `MOR-${nextNum}`;
}

export function createTask(
  db: Database.Database,
  actor: ActorContext,
  input: {
    title: string;
    description: string;
    assigneeId: string;
    departmentId: string;
    propertyId: string;
    priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    dueAt: string;
    evidenceRequired: string;
    isEvidenceMandatory?: boolean;
    reviewerId?: string | null;
    dependencies?: string | null;
    additionalInstructions?: string | null;
    inputMode?: 'MANUAL' | 'TEXT_INSTRUCTION' | 'VOICE_INSTRUCTION';
    originalInstruction?: string | null;
    originalDeadlineExpression?: string | null;
    sourceChannel?: string;
    isDemoRecord?: boolean;
  }
): string {
  if (input.reviewerId && input.reviewerId === input.assigneeId) {
    throw new HttpError(400, 'Reviewer cannot be the same employee as the assignee.');
  }
  const normalizedTitle = input.title.trim().toLowerCase();
  const dup = db
    .prepare(
      `SELECT id FROM tasks
       WHERE lower(trim(title)) = ? AND assignee_id = ?
       AND status NOT IN ('VERIFIED', 'CANCELLED')`
    )
    .get(normalizedTitle, input.assigneeId) as { id: string } | undefined;

  if (dup) {
    throw new HttpError(
      409,
      `Duplicate task prevented: ${dup.id} already assigns this active task to the employee.`
    );
  }

  const now = nowUtcIso();
  const tx = db.transaction(() => {
    const taskId = generateNextTaskId(db);
    db.prepare(
      `INSERT INTO tasks (
        id, title, description, assignee_id, created_by_id, department_id, property_id,
        priority, status, original_due_at, reviewer_id, evidence_required, is_evidence_mandatory,
        dependencies, additional_instructions, input_mode, original_instruction, original_deadline_expression,
        verification_status, source_channel, is_demo_record, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NOT_SUBMITTED', ?, ?, ?)`
    ).run(
      taskId,
      input.title.trim(),
      input.description.trim() || 'No additional description provided.',
      input.assigneeId,
      actor.id,
      input.departmentId,
      input.propertyId,
      input.priority,
      new Date(input.dueAt).toISOString(),
      input.reviewerId || null,
      input.evidenceRequired.trim() || 'Completion note',
      input.isEvidenceMandatory ? 1 : 0,
      input.dependencies?.trim() || null,
      input.additionalInstructions?.trim() || null,
      input.inputMode || 'MANUAL',
      input.originalInstruction?.trim() || null,
      input.originalDeadlineExpression?.trim() || null,
      input.sourceChannel || 'WEB',
      input.isDemoRecord ? 1 : 0,
      now
    );

    db.prepare(
      `INSERT INTO task_status_history (id, task_id, from_status, to_status, changed_by_id, reason, created_at)
       VALUES (?, ?, NULL, 'NEW', ?, 'Task created', ?)`
    ).run(`hist-${crypto.randomUUID().slice(0, 10)}`, taskId, actor.id, now);

    writeAuditLog(db, {
      actorId: actor.id,
      action: 'CREATE_TASK',
      entityType: 'TASK',
      entityId: taskId,
      details: { title: input.title.trim(), assigneeId: input.assigneeId, originalDueAt: input.dueAt },
    });

    createNotificationIdempotent(db, {
      dedupeKey: `ASSIGNED:${taskId}:${input.assigneeId}`,
      recipientId: input.assigneeId,
      category: 'ASSIGNMENT',
      title: `New Task Assigned: ${taskId}`,
      message: `${actor.name} assigned "${input.title.trim()}" (${taskId}).`,
      relatedEntityType: 'TASK',
      relatedEntityId: taskId,
      alsoSimulateWhatsApp: true,
    });

    return taskId;
  });

  return tx();
}

export function updateTaskDetails(
  db: Database.Database,
  actor: ActorContext,
  taskId: string,
  updates: {
    title?: string;
    description?: string;
    assigneeId?: string;
    departmentId?: string;
    propertyId?: string;
    priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    evidenceRequired?: string;
    isEvidenceMandatory?: boolean;
    reviewerId?: string | null;
    dependencies?: string | null;
    additionalInstructions?: string | null;
    revisedDueAt?: string;
    revisionReason?: string;
  }
): void {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new HttpError(404, `Task ${taskId} not found.`);

  if (existing.status === 'VERIFIED' || existing.status === 'CANCELLED') {
    throw new HttpError(400, `Cannot edit ${taskId} because it is ${String(existing.status)}.`);
  }

  if (actor.roleCode === 'EMPLOYEE') {
    // Employees may ONLY request a deadline change on their own task, never edit other fields.
    const hasRestrictedField =
      updates.title !== undefined ||
      updates.description !== undefined ||
      updates.assigneeId !== undefined ||
      updates.departmentId !== undefined ||
      updates.propertyId !== undefined ||
      updates.priority !== undefined ||
      updates.evidenceRequired !== undefined ||
      updates.isEvidenceMandatory !== undefined ||
      updates.reviewerId !== undefined ||
      updates.dependencies !== undefined ||
      updates.additionalInstructions !== undefined;
    if (hasRestrictedField || updates.revisedDueAt === undefined || existing.assignee_id !== actor.id) {
      throw new HttpError(403, 'Only Supervisors or Management can edit task details or reassign.');
    }
  }

  const nextAssigneeId = updates.assigneeId ?? String(existing.assignee_id);
  const nextReviewerId =
    updates.reviewerId !== undefined ? updates.reviewerId : ((existing.reviewer_id as string | null) ?? null);
  if (nextReviewerId && nextReviewerId === nextAssigneeId) {
    throw new HttpError(400, 'Reviewer cannot be the same employee as the assignee.');
  }
  if (updates.assigneeId && !db.prepare('SELECT 1 FROM users WHERE id = ? AND is_active = 1').get(updates.assigneeId)) {
    throw new HttpError(400, 'Invalid assignee.');
  }
  if (updates.departmentId && !db.prepare('SELECT 1 FROM departments WHERE id = ?').get(updates.departmentId)) {
    throw new HttpError(400, 'Invalid department.');
  }
  if (updates.propertyId && !db.prepare('SELECT 1 FROM properties WHERE id = ?').get(updates.propertyId)) {
    throw new HttpError(400, 'Invalid property.');
  }
  if (updates.reviewerId) {
    const rev = db
      .prepare('SELECT r.code as roleCode FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.is_active = 1')
      .get(updates.reviewerId) as { roleCode: string } | undefined;
    if (!rev || rev.roleCode === 'EMPLOYEE') {
      throw new HttpError(400, 'Reviewer must be an active Supervisor or Management user.');
    }
  }

  const currentEffectiveDue = (existing.revised_due_at as string | null) || (existing.original_due_at as string);
  const deadlineChanged =
    updates.revisedDueAt !== undefined &&
    new Date(updates.revisedDueAt).toISOString() !== new Date(currentEffectiveDue).toISOString();

  if (deadlineChanged && (!updates.revisionReason || updates.revisionReason.trim().length < 4)) {
    throw new HttpError(400, 'Changing a task deadline requires a clear revision reason.');
  }

  const now = nowUtcIso();
  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE tasks SET
        title = COALESCE(?, title),
        description = COALESCE(?, description),
        assignee_id = COALESCE(?, assignee_id),
        department_id = COALESCE(?, department_id),
        property_id = COALESCE(?, property_id),
        priority = COALESCE(?, priority),
        evidence_required = COALESCE(?, evidence_required),
        is_evidence_mandatory = COALESCE(?, is_evidence_mandatory),
        reviewer_id = CASE WHEN ? THEN ? ELSE reviewer_id END,
        dependencies = CASE WHEN ? THEN ? ELSE dependencies END,
        additional_instructions = CASE WHEN ? THEN ? ELSE additional_instructions END,
        revised_due_at = CASE WHEN ? THEN ? ELSE revised_due_at END,
        revision_reason = CASE WHEN ? THEN ? ELSE revision_reason END,
        revised_by_id = CASE WHEN ? THEN ? ELSE revised_by_id END,
        revised_at = CASE WHEN ? THEN ? ELSE revised_at END
      WHERE id = ?`
    ).run(
      updates.title?.trim() ?? null,
      updates.description?.trim() ?? null,
      updates.assigneeId ?? null,
      updates.departmentId ?? null,
      updates.propertyId ?? null,
      updates.priority ?? null,
      updates.evidenceRequired?.trim() ?? null,
      updates.isEvidenceMandatory === undefined ? null : updates.isEvidenceMandatory ? 1 : 0,
      updates.reviewerId !== undefined ? 1 : 0,
      updates.reviewerId ?? null,
      updates.dependencies !== undefined ? 1 : 0,
      updates.dependencies?.trim() || null,
      updates.additionalInstructions !== undefined ? 1 : 0,
      updates.additionalInstructions?.trim() || null,
      deadlineChanged ? 1 : 0,
      deadlineChanged ? new Date(updates.revisedDueAt!).toISOString() : null,
      deadlineChanged ? 1 : 0,
      deadlineChanged ? updates.revisionReason!.trim() : null,
      deadlineChanged ? 1 : 0,
      deadlineChanged ? actor.id : null,
      deadlineChanged ? 1 : 0,
      deadlineChanged ? now : null,
      taskId
    );

    if (deadlineChanged) {
      const nextRevisedIso = new Date(updates.revisedDueAt!).toISOString();
      writeAuditLog(db, {
        actorId: actor.id,
        action: 'REVISE_DEADLINE',
        entityType: 'TASK',
        entityId: taskId,
        details: {
          originalDueAt: existing.original_due_at,
          previousDueAt: currentEffectiveDue,
          revisedDueAt: nextRevisedIso,
          reason: updates.revisionReason!.trim(),
          changes: {
            revisedDueAt: {
              previous: (existing.revised_due_at as string | null) ?? null,
              next: nextRevisedIso,
            },
            revisionReason: {
              previous: (existing.revision_reason as string | null) ?? null,
              next: updates.revisionReason!.trim(),
            },
          },
        },
      });
      db.prepare(
        `INSERT INTO task_status_history (id, task_id, from_status, to_status, changed_by_id, reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `hist-${crypto.randomUUID().slice(0, 10)}`,
        taskId,
        existing.status,
        existing.status,
        actor.id,
        `Deadline revised: ${updates.revisionReason!.trim()}`,
        now
      );
    }

    const assigneeChanged =
      updates.assigneeId !== undefined && updates.assigneeId !== existing.assignee_id;
    const otherChanges: Record<string, { previous: unknown; next: unknown }> = {};
    if (updates.title !== undefined && updates.title.trim() !== existing.title) {
      otherChanges.title = { previous: existing.title, next: updates.title.trim() };
    }
    if (updates.description !== undefined && updates.description.trim() !== existing.description) {
      otherChanges.description = { previous: existing.description, next: updates.description.trim() };
    }
    if (assigneeChanged) {
      otherChanges.assigneeId = { previous: existing.assignee_id, next: updates.assigneeId };
    }
    if (updates.departmentId !== undefined && updates.departmentId !== existing.department_id) {
      otherChanges.departmentId = { previous: existing.department_id, next: updates.departmentId };
    }
    if (updates.propertyId !== undefined && updates.propertyId !== existing.property_id) {
      otherChanges.propertyId = { previous: existing.property_id, next: updates.propertyId };
    }
    if (updates.priority !== undefined && updates.priority !== existing.priority) {
      otherChanges.priority = { previous: existing.priority, next: updates.priority };
    }
    if (updates.evidenceRequired !== undefined && updates.evidenceRequired.trim() !== existing.evidence_required) {
      otherChanges.evidenceRequired = {
        previous: existing.evidence_required,
        next: updates.evidenceRequired.trim(),
      };
    }
    if (
      updates.isEvidenceMandatory !== undefined &&
      updates.isEvidenceMandatory !== Boolean(existing.is_evidence_mandatory)
    ) {
      otherChanges.isEvidenceMandatory = {
        previous: Boolean(existing.is_evidence_mandatory),
        next: updates.isEvidenceMandatory,
      };
    }
    if (updates.reviewerId !== undefined && updates.reviewerId !== (existing.reviewer_id ?? null)) {
      otherChanges.reviewerId = {
        previous: (existing.reviewer_id as string | null) ?? null,
        next: updates.reviewerId,
      };
    }
    if (
      updates.dependencies !== undefined &&
      (updates.dependencies?.trim() || null) !== ((existing.dependencies as string | null) ?? null)
    ) {
      otherChanges.dependencies = {
        previous: (existing.dependencies as string | null) ?? null,
        next: updates.dependencies?.trim() || null,
      };
    }
    if (
      updates.additionalInstructions !== undefined &&
      (updates.additionalInstructions?.trim() || null) !==
        ((existing.additional_instructions as string | null) ?? null)
    ) {
      otherChanges.additionalInstructions = {
        previous: (existing.additional_instructions as string | null) ?? null,
        next: updates.additionalInstructions?.trim() || null,
      };
    }

    if (Object.keys(otherChanges).length > 0) {
      writeAuditLog(db, {
        actorId: actor.id,
        action: assigneeChanged ? 'REASSIGN_TASK' : 'UPDATE_TASK',
        entityType: 'TASK',
        entityId: taskId,
        details: { changes: otherChanges },
      });
      if (Object.keys(otherChanges).length > 0) {
        const summary = assigneeChanged
          ? `Reassigned from ${String(existing.assignee_id)} to ${String(updates.assigneeId)}`
          : `Edited fields: ${Object.keys(otherChanges).join(', ')}`;
        db.prepare(
          `INSERT INTO task_status_history (id, task_id, from_status, to_status, changed_by_id, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          `hist-${crypto.randomUUID().slice(0, 10)}`,
          taskId,
          existing.status,
          existing.status,
          actor.id,
          summary,
          now
        );
      }
    }
  });

  tx();
}

export function transitionTaskStatus(
  db: Database.Database,
  actor: ActorContext,
  taskId: string,
  nextStatus: TaskStatus,
  options?: {
    reason?: string;
    completionNotes?: string;
  }
): void {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new HttpError(404, `Task ${taskId} not found.`);

  const currentStatus = existing.status as TaskStatus;
  if (actor.roleCode === 'EMPLOYEE' && existing.assignee_id !== actor.id) {
    throw new HttpError(403, 'Employees can only update status on tasks assigned to them.');
  }
  if (nextStatus === 'VERIFIED' || (currentStatus === 'SUBMITTED' && nextStatus === 'REOPENED')) {
    throw new HttpError(400, 'Use the Verification endpoint to approve, reject, or reopen submitted tasks.');
  }

  const allowed = VALID_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(nextStatus)) {
    throw new HttpError(400, `Invalid status transition from ${currentStatus} to ${nextStatus}.`);
  }

  if (nextStatus === 'CANCELLED') {
    if (actor.roleCode === 'EMPLOYEE') {
      throw new HttpError(403, 'Only Supervisors or Management can cancel a task.');
    }
    if (!options?.reason || options.reason.trim().length < 4) {
      throw new HttpError(400, 'Cancelling a task requires a reason (minimum 4 characters).');
    }
  }

  if (nextStatus === 'BLOCKED' && (!options?.reason || options.reason.trim().length < 4)) {
    throw new HttpError(400, 'Reporting a blocker requires a reason.');
  }

  if (nextStatus === 'SUBMITTED') {
    if (!options?.completionNotes || options.completionNotes.trim().length < 4) {
      throw new HttpError(400, 'Submitting completion requires completion notes.');
    }
    const isEvidenceMandatory = Boolean(existing.is_evidence_mandatory);
    if (isEvidenceMandatory) {
      const evCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM task_evidence WHERE task_id = ?').get(taskId) as {
          cnt: number;
        }
      ).cnt;
      if (evCount === 0) {
        throw new HttpError(
          400,
          'This task requires evidence upload or demo evidence attachment before submission.'
        );
      }
    }
  }

  const now = nowUtcIso();
  const tx = db.transaction(() => {
    if (nextStatus === 'ACCEPTED') {
      db.prepare(
        `UPDATE tasks SET status = 'ACCEPTED', accepted_at = COALESCE(accepted_at, ?) WHERE id = ?`
      ).run(now, taskId);
    } else if (nextStatus === 'IN_PROGRESS') {
      db.prepare(
        `UPDATE tasks SET status = 'IN_PROGRESS', accepted_at = COALESCE(accepted_at, ?), blocker_reason = NULL WHERE id = ?`
      ).run(now, taskId);
    } else if (nextStatus === 'BLOCKED') {
      db.prepare(`UPDATE tasks SET status = 'BLOCKED', blocker_reason = ? WHERE id = ?`).run(
        options!.reason!.trim(),
        taskId
      );
      createNotificationIdempotent(db, {
        dedupeKey: `BLOCKED:${taskId}:${now.slice(0, 13)}`,
        recipientId: existing.created_by_id as string,
        category: 'BLOCKED',
        title: `Task Blocked: ${taskId}`,
        message: `${actor.name} flagged ${taskId} as BLOCKED: ${options!.reason!.trim()}`,
        relatedEntityType: 'TASK',
        relatedEntityId: taskId,
        alsoSimulateWhatsApp: true,
      });
    } else if (nextStatus === 'CANCELLED') {
      db.prepare(`UPDATE tasks SET status = 'CANCELLED', cancellation_reason = ? WHERE id = ?`).run(
        options!.reason!.trim(),
        taskId
      );
    } else if (nextStatus === 'SUBMITTED') {
      db.prepare(
        `UPDATE tasks SET
          status = 'SUBMITTED',
          completion_notes = ?,
          submitted_at = ?,
          verification_status = 'PENDING'
        WHERE id = ?`
      ).run(options!.completionNotes!.trim(), now, taskId);

      createNotificationIdempotent(db, {
        dedupeKey: `PENDING_VERIFICATION:${taskId}:${now.slice(0, 16)}`,
        recipientId: (existing.created_by_id as string) || 'emp-arpan',
        category: 'PENDING_VERIFICATION',
        title: `Awaiting Verification: ${taskId}`,
        message: `${actor.name} submitted ${taskId} for supervisor verification.`,
        relatedEntityType: 'TASK',
        relatedEntityId: taskId,
        alsoSimulateWhatsApp: true,
      });
    }

    db.prepare(
      `INSERT INTO task_status_history (id, task_id, from_status, to_status, changed_by_id, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `hist-${crypto.randomUUID().slice(0, 10)}`,
      taskId,
      currentStatus,
      nextStatus,
      actor.id,
      options?.reason?.trim() || options?.completionNotes?.trim() || `Transitioned to ${nextStatus}`,
      now
    );

    writeAuditLog(db, {
      actorId: actor.id,
      action: `TASK_${nextStatus}`,
      entityType: 'TASK',
      entityId: taskId,
      details: { fromStatus: currentStatus, toStatus: nextStatus, reason: options?.reason },
    });
  });

  tx();
}

export function verifyTask(
  db: Database.Database,
  actor: ActorContext,
  taskId: string,
  decision: 'APPROVED' | 'REJECTED' | 'REOPENED',
  comments: string
): void {
  if (actor.roleCode === 'EMPLOYEE') {
    throw new HttpError(403, 'Employees cannot verify tasks. Switch to Supervisor or Management.');
  }

  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new HttpError(404, `Task ${taskId} not found.`);

  if (existing.status !== 'SUBMITTED') {
    throw new HttpError(400, `Task ${taskId} is ${String(existing.status)}, not SUBMITTED.`);
  }

  if (existing.assignee_id === actor.id) {
    throw new HttpError(403, 'Employees and supervisors cannot verify their own assigned work.');
  }

  if ((decision === 'REJECTED' || decision === 'REOPENED') && comments.trim().length < 4) {
    throw new HttpError(400, `A comment (minimum 4 characters) is required when ${decision.toLowerCase()} a task.`);
  }

  const now = nowUtcIso();
  const nextStatus: TaskStatus = decision === 'APPROVED' ? 'VERIFIED' : 'REOPENED';
  const cleanComments =
    comments.trim() || 'Approved after reviewing completion notes and submitted evidence.';

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE tasks SET
        status = ?,
        reviewer_id = ?,
        verification_status = ?,
        verified_at = ?,
        verification_comments = ?
      WHERE id = ?`
    ).run(nextStatus, actor.id, decision, now, cleanComments, taskId);

    db.prepare(
      `INSERT INTO verification_records (id, entity_type, entity_id, reviewer_id, decision, comments, verified_at)
       VALUES (?, 'TASK', ?, ?, ?, ?, ?)`
    ).run(`ver-${crypto.randomUUID().slice(0, 10)}`, taskId, actor.id, decision, cleanComments, now);

    db.prepare(
      `INSERT INTO task_status_history (id, task_id, from_status, to_status, changed_by_id, reason, created_at)
       VALUES (?, ?, 'SUBMITTED', ?, ?, ?, ?)`
    ).run(`hist-${crypto.randomUUID().slice(0, 10)}`, taskId, nextStatus, actor.id, cleanComments, now);

    writeAuditLog(db, {
      actorId: actor.id,
      action: `VERIFY_${decision}`,
      entityType: 'TASK',
      entityId: taskId,
      details: { decision, comments: cleanComments },
    });

    createNotificationIdempotent(db, {
      dedupeKey: `VERIFIED:${taskId}:${decision}:${now.slice(0, 16)}`,
      recipientId: existing.assignee_id as string,
      category: 'VERIFICATION',
      title: `${taskId} ${decision}`,
      message: `${actor.name} marked ${taskId} as ${decision}: "${cleanComments}"`,
      relatedEntityType: 'TASK',
      relatedEntityId: taskId,
      alsoSimulateWhatsApp: true,
    });
  });

  tx();
}
