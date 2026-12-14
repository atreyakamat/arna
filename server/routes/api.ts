import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { Request, Response, NextFunction } from 'express';
import Database from 'better-sqlite3';
import multer from 'multer';
import { z } from 'zod';
import { AppConfig } from '../config';
import { resetDemoData } from '../db/seed';
import { parseCsvText, toCsvString } from '../utils/csv';
import {
  ALLOWED_EVIDENCE_EXTENSIONS,
  ALLOWED_EVIDENCE_MIME_TYPES,
  validateEvidenceFileContent,
} from '../utils/fileValidation';
import { getIstDateString, nowUtcIso } from '../utils/time';
import { writeAuditLog } from '../services/auditService';
import {
  AuthResolutionResult,
  assertCsrfForSession,
  assertSameOriginIfPresent,
  authenticateWithPassword,
  changeUserPassword,
  clearSessionCookie,
  completePasswordReset,
  createSessionForUser,
  hashPassword,
  isDemoAuthEnabled,
  isManagementBootstrapRequired,
  issuePasswordResetToken,
  resolveAuthenticatedActor,
  revokeAllSessionsForUser,
  revokeSessionById,
  setSessionCookie,
} from '../services/authService';
import {
  checkIn,
  checkOut,
  correctAttendanceTimestamp,
  submitDailyWorkReport,
} from '../services/attendanceService';
import {
  createProposedTemplate,
  ensureDailyRecurringInstances,
  submitOA01Instance,
  submitRR01Instance,
  verifyRecurringInstance,
} from '../services/recurringService';
import { runSchedulerSweep } from '../services/schedulerService';
import { runSqlDemoSimulation } from '../services/simulationService';
import {
  ActorContext,
  HttpError,
  createTask,
  transitionTaskStatus,
  updateTaskDetails,
  verifyTask,
} from '../services/taskService';
import {
  createTaskFromDraft,
  extractTaskFromText,
} from '../services/taskExtractionService';
import { transcribeAudio } from '../services/sttAdapter';
import { getAiSystemStatus } from '../services/aiStatusService';
import {
  accountsAdapter,
  adapters,
  easyHotelAdapter,
  getDefaultMapping,
  myOperatorAdapter,
  whatsappAdapter,
} from '../integrations/registry';
import { ProviderCode } from '../integrations/types';

function resolveAuth(req: Request, db: Database.Database, config: AppConfig): AuthResolutionResult {
  const auth = resolveAuthenticatedActor(req, db, config);
  assertCsrfForSession(req, auth, config);
  return auth;
}

function resolveActor(req: Request, db: Database.Database, config: AppConfig): ActorContext {
  return resolveAuth(req, db, config).actor;
}

function removeUploadedFileIfPresent(filePath?: string): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup failure
  }
}

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function createApiRouter(db: Database.Database, config: AppConfig): express.Router {
  const router = express.Router();
  fs.mkdirSync(config.uploadsDir, { recursive: true });

  const uploadEvidence = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, config.uploadsDir),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const safeBase = path
          .basename(file.originalname, ext)
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 40);
        cb(null, `${Date.now()}-${crypto.randomUUID().slice(0, 6)}-${safeBase}${ext}`);
      },
    }),
    limits: { fileSize: config.maxUploadBytes },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const baseMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_EVIDENCE_EXTENSIONS.has(ext) || !ALLOWED_EVIDENCE_MIME_TYPES.has(baseMime)) {
        cb(
          new HttpError(
            400,
            `Unsupported evidence file type (${file.originalname}). Allowed: JPG, PNG, WEBP, PDF, MP4, MOV, WEBM, TXT.`
          )
        );
        return;
      }
      cb(null, true);
    },
  });

  const uploadAudio = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes },
  });

  // Authentication & Session endpoints
  router.get(
    '/auth/status',
    asyncHandler((req, res) => {
      const demoEnabled = isDemoAuthEnabled(config);
      const bootstrapRequired = !demoEnabled && isManagementBootstrapRequired(db);
      try {
        const auth = resolveAuthenticatedActor(req, db, config);
        const userRow = db
          .prepare(
            `SELECT u.id, u.name, u.username, u.email, u.must_change_password as mustChangePassword,
                    u.last_login_at as lastLoginAt, r.code as roleCode, u.role_title as roleTitle
             FROM users u JOIN roles r ON r.id = u.role_id
             WHERE u.id = ?`
          )
          .get(auth.actor.id) as Record<string, unknown> | undefined;
        res.json({
          ok: true,
          demoAuthEnabled: demoEnabled,
          bootstrapRequired,
          authenticated: true,
          authMethod: auth.authMethod,
          csrfToken: auth.csrfToken || null,
          user: userRow
            ? { ...userRow, mustChangePassword: Boolean(userRow.mustChangePassword) }
            : auth.actor,
        });
      } catch {
        res.json({
          ok: true,
          demoAuthEnabled: demoEnabled,
          bootstrapRequired,
          authenticated: false,
          csrfToken: null,
          user: null,
        });
      }
    })
  );

  router.post(
    '/auth/bootstrap-management',
    asyncHandler((req, res) => {
      assertSameOriginIfPresent(req, config);
      if (!isManagementBootstrapRequired(db)) {
        throw new HttpError(403, 'Initial management setup has already been completed.');
      }
      const schema = z.object({
        userId: z.string().min(1).optional().default('emp-arpan'),
        username: z.string().min(2).max(60).optional(),
        email: z.string().email().optional(),
        password: z.string().min(8).max(128),
      });
      const parsed = schema.parse(req.body);
      const target = db
        .prepare(
          `SELECT u.id, u.name, u.username, u.email, r.code as roleCode
           FROM users u JOIN roles r ON r.id = u.role_id
           WHERE u.id = ? AND u.is_active = 1 AND r.code = 'MANAGEMENT'`
        )
        .get(parsed.userId) as
        | { id: string; name: string; username: string | null; email: string | null; roleCode: string }
        | undefined;
      if (!target) {
        throw new HttpError(404, 'Active management account not found.');
      }
      const pwHash = hashPassword(parsed.password);
      const now = nowUtcIso();
      db.prepare(
        `UPDATE users
         SET username = COALESCE(?, username),
             email = COALESCE(?, email),
             password_hash = ?,
             must_change_password = 0,
             password_updated_at = ?,
             last_login_at = ?
         WHERE id = ?`
      ).run(
        parsed.username?.trim().toLowerCase() || null,
        parsed.email?.trim().toLowerCase() || null,
        pwHash,
        now,
        now,
        target.id
      );

      const session = createSessionForUser(db, config, target.id, req);
      setSessionCookie(res, req, config, session.rawToken, session.maxAgeMs);
      writeAuditLog(db, {
        actorId: target.id,
        action: 'BOOTSTRAP_MANAGEMENT_ACCOUNT',
        entityType: 'AUTH',
        entityId: target.id,
      });

      res.status(201).json({
        ok: true,
        csrfToken: session.csrfToken,
        mustChangePassword: false,
        user: {
          id: target.id,
          name: target.name,
          username: parsed.username?.trim().toLowerCase() || target.username,
          email: parsed.email?.trim().toLowerCase() || target.email,
          roleCode: target.roleCode,
        },
      });
    })
  );

  router.post(
    '/auth/login',
    asyncHandler((req, res) => {
      assertSameOriginIfPresent(req, config);
      const schema = z.object({
        identifier: z.string().min(1).max(120),
        password: z.string().min(1).max(128),
      });
      const parsed = schema.parse(req.body);
      const { user, session } = authenticateWithPassword(
        db,
        config,
        parsed.identifier,
        parsed.password,
        req
      );
      setSessionCookie(res, req, config, session.rawToken, session.maxAgeMs);
      res.json({
        ok: true,
        user,
        csrfToken: session.csrfToken,
        mustChangePassword: user.mustChangePassword,
      });
    })
  );

  router.post(
    '/auth/logout',
    asyncHandler((req, res) => {
      const auth = resolveAuth(req, db, config);
      if (auth.sessionId) {
        revokeSessionById(db, auth.sessionId);
      }
      clearSessionCookie(res, req, config);
      writeAuditLog(db, {
        actorId: auth.actor.id,
        action: 'LOGOUT',
        entityType: 'AUTH',
        entityId: auth.actor.id,
      });
      res.json({ ok: true });
    })
  );

  router.post(
    '/auth/change-password',
    asyncHandler((req, res) => {
      const auth = resolveAuth(req, db, config);
      const schema = z.object({
        currentPassword: z.string().min(1).max(128),
        newPassword: z.string().min(8).max(128),
      });
      const parsed = schema.parse(req.body);
      changeUserPassword(db, auth.actor.id, parsed.currentPassword, parsed.newPassword, auth.sessionId);
      res.json({ ok: true });
    })
  );

  router.post(
    '/auth/complete-reset',
    asyncHandler((req, res) => {
      assertSameOriginIfPresent(req, config);
      const schema = z.object({
        token: z.string().min(8).max(200),
        newPassword: z.string().min(8).max(128),
      });
      const parsed = schema.parse(req.body);
      completePasswordReset(db, config, parsed.token, parsed.newPassword);
      res.json({ ok: true });
    })
  );

  // Management-only User Account Administration
  router.get(
    '/admin/users',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode !== 'MANAGEMENT') {
        throw new HttpError(403, 'Only Management can view user account administration.');
      }
      const now = nowUtcIso();
      const users = db
        .prepare(
          `SELECT u.id, u.name, u.username, u.email, u.role_id as roleId, r.code as privilege,
                  u.department_id as departmentId, d.name as department, u.role_title as role,
                  u.is_active as isActive, u.must_change_password as mustChangePassword,
                  u.last_login_at as lastLoginAt, u.password_updated_at as passwordUpdatedAt,
                  (u.password_hash IS NOT NULL) as hasPassword,
                  (SELECT COUNT(*) FROM user_sessions s
                   WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > ?) as activeSessionCount
           FROM users u
           JOIN roles r ON r.id = u.role_id
           JOIN departments d ON d.id = u.department_id
           ORDER BY u.created_at ASC`
        )
        .all(now)
        .map((u: unknown) => {
          const rec = u as Record<string, unknown>;
          return {
            ...rec,
            isActive: Boolean(rec.isActive),
            mustChangePassword: Boolean(rec.mustChangePassword),
            hasPassword: Boolean(rec.hasPassword),
            activeSessionCount: Number(rec.activeSessionCount || 0),
          };
        });
      res.json({ ok: true, users });
    })
  );

  router.post(
    '/admin/users',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode !== 'MANAGEMENT') {
        throw new HttpError(403, 'Only Management can create or provision user accounts.');
      }
      const schema = z.object({
        name: z.string().min(2).max(100),
        username: z.string().min(2).max(60),
        email: z.string().email().optional(),
        roleId: z.string().min(1),
        departmentId: z.string().min(1),
        roleTitle: z.string().min(2).max(100),
        password: z.string().min(8).max(128).optional(),
      });
      const parsed = schema.parse(req.body);
      const username = parsed.username.trim().toLowerCase();
      const email = parsed.email?.trim().toLowerCase() || null;

      const existing = db
        .prepare('SELECT id FROM users WHERE lower(username) = ? OR (? IS NOT NULL AND lower(email) = ?)')
        .get(username, email, email) as { id: string } | undefined;
      if (existing) {
        throw new HttpError(409, 'An account with this username or email already exists.');
      }

      const id = `emp-${crypto.randomUUID().slice(0, 8)}`;
      const pwHash = parsed.password ? hashPassword(parsed.password) : null;
      const now = nowUtcIso();
      db.prepare(
        `INSERT INTO users (id, name, username, email, role_id, department_id, role_title, is_demo_placeholder, is_active, password_hash, must_change_password, password_updated_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?)`
      ).run(
        id,
        parsed.name.trim(),
        username,
        email,
        parsed.roleId,
        parsed.departmentId,
        parsed.roleTitle.trim(),
        pwHash,
        pwHash ? 1 : 0,
        pwHash ? now : null,
        now
      );

      writeAuditLog(db, {
        actorId: actor.id,
        action: 'CREATE_USER_ACCOUNT',
        entityType: 'USER',
        entityId: id,
        details: { username, roleId: parsed.roleId },
      });
      res.status(201).json({ ok: true, userId: id });
    })
  );

  router.patch(
    '/admin/users/:id/status',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode !== 'MANAGEMENT') {
        throw new HttpError(403, 'Only Management can activate or deactivate accounts.');
      }
      const targetId = String(req.params.id);
      const schema = z.object({ isActive: z.boolean() });
      const { isActive } = schema.parse(req.body);

      if (!isActive && targetId === actor.id) {
        throw new HttpError(400, 'You cannot deactivate your own active management account.');
      }
      const target = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId);
      if (!target) {
        throw new HttpError(404, `Employee ${targetId} not found.`);
      }

      db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, targetId);
      let revokedCount = 0;
      if (!isActive) {
        revokedCount = revokeAllSessionsForUser(db, targetId);
      }

      writeAuditLog(db, {
        actorId: actor.id,
        action: isActive ? 'ACTIVATE_USER_ACCOUNT' : 'DEACTIVATE_USER_ACCOUNT',
        entityType: 'USER',
        entityId: targetId,
        details: { isActive, revokedSessions: revokedCount },
      });
      res.json({ ok: true, isActive, revokedSessions: revokedCount });
    })
  );

  router.post(
    '/admin/users/:id/reset-password',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode !== 'MANAGEMENT') {
        throw new HttpError(403, 'Only Management can initiate password resets.');
      }
      const targetId = String(req.params.id);
      const result = issuePasswordResetToken(db, config, targetId, actor.id);
      res.json({ ok: true, ...result });
    })
  );

  router.post(
    '/admin/users/:id/revoke-sessions',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode !== 'MANAGEMENT') {
        throw new HttpError(403, 'Only Management can revoke user sessions.');
      }
      const targetId = String(req.params.id);
      const revoked = revokeAllSessionsForUser(db, targetId);
      writeAuditLog(db, {
        actorId: actor.id,
        action: 'REVOKE_USER_SESSIONS',
        entityType: 'USER',
        entityId: targetId,
        details: { revokedCount: revoked },
      });
      res.json({ ok: true, revokedCount: revoked });
    })
  );

  // Health
  router.get('/health', (_req, res) => {
    let dbOk = false;
    let migrationCount = 0;
    try {
      db.prepare('SELECT 1').get();
      const row = db.prepare('SELECT COUNT(*) as cnt FROM schema_migrations').get() as { cnt: number };
      migrationCount = Number(row.cnt || 0);
      dbOk = true;
    } catch {
      dbOk = false;
    }

    let uploadsWritable = false;
    try {
      fs.accessSync(config.uploadsDir, fs.constants.R_OK | fs.constants.W_OK);
      uploadsWritable = true;
    } catch {
      uploadsWritable = false;
    }

    const ok = dbOk && uploadsWritable;
    res.status(ok ? 200 : 503).json({
      ok,
      database: dbOk ? 'connected' : 'error',
      migrationCount,
      uploadsWritable,
      authMode: config.demoAuthEnabled ? 'demo-header' : 'session-token-required',
      timezone: config.timezone,
      timestampUtc: nowUtcIso(),
    });
  });

  router.get(
    '/ai/status',
    asyncHandler(async (req, res) => {
      resolveActor(req, db, config);
      const status = await getAiSystemStatus(config, db);
      res.json({ ok: true, ...status });
    })
  );

  // Bootstrap full state for frontend (server-side role-based filtering enforced)
  router.get(
    '/bootstrap',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      ensureDailyRecurringInstances(db, getIstDateString(0));
      const isEmployee = actor.roleCode === 'EMPLOYEE';

      const roles = db.prepare('SELECT * FROM roles').all();
      const departments = db.prepare('SELECT * FROM departments ORDER BY name').all();
      const properties = db.prepare('SELECT * FROM properties ORDER BY is_office_wide ASC, name ASC').all();
      const employees = db
        .prepare(
          `SELECT u.id, u.name, u.role_id as roleId, r.code as privilege, u.department_id as departmentId,
                  d.name as department, u.role_title as role, u.is_demo_placeholder as isDemoPlaceholder,
                  u.is_active as isActive, u.notes
           FROM users u
           JOIN roles r ON r.id = u.role_id
           JOIN departments d ON d.id = u.department_id
           WHERE u.is_active = 1
           ORDER BY u.created_at ASC`
        )
        .all()
        .map((u: unknown) => {
          const rec = u as Record<string, unknown>;
          return { ...rec, isDemoPlaceholder: Boolean(rec.isDemoPlaceholder), isActive: Boolean(rec.isActive) };
        });

      const allTasksRaw = db
        .prepare(
          `SELECT t.*, d.name as departmentName
           FROM tasks t
           JOIN departments d ON d.id = t.department_id
           ORDER BY t.created_at DESC`
        )
        .all() as Record<string, unknown>[];

      const tasksRaw = isEmployee
        ? allTasksRaw.filter(
            (t) => t.assignee_id === actor.id || t.created_by_id === actor.id || t.reviewer_id === actor.id
          )
        : allTasksRaw;
      const allowedTaskIds = new Set(tasksRaw.map((t) => String(t.id)));

      const evidenceRows = db
        .prepare('SELECT * FROM task_evidence ORDER BY uploaded_at DESC')
        .all() as Record<string, unknown>[];
      const evidenceByTask = new Map<string, Record<string, unknown>[]>();
      for (const ev of evidenceRows) {
        const tid = String(ev.task_id);
        const list = evidenceByTask.get(tid) || [];
        list.push({
          id: ev.id,
          taskId: ev.task_id,
          fileName: ev.file_name,
          mimeType: ev.mime_type,
          fileSizeBytes: ev.file_size_bytes,
          fileType: ev.file_type,
          summary: ev.summary,
          uploadedAt: ev.uploaded_at,
          uploadedById: ev.uploaded_by_id,
          hasStoredFile: Boolean(ev.storage_path),
        });
        evidenceByTask.set(tid, list);
      }

      const commentsRows = db
        .prepare('SELECT * FROM task_comments ORDER BY created_at ASC')
        .all() as Record<string, unknown>[];
      const commentsByTask = new Map<string, unknown[]>();
      for (const c of commentsRows) {
        const tid = String(c.task_id);
        const list = commentsByTask.get(tid) || [];
        list.push({ id: c.id, authorId: c.author_id, comment: c.comment, createdAt: c.created_at });
        commentsByTask.set(tid, list);
      }

      const historyRows = db
        .prepare('SELECT * FROM task_status_history ORDER BY created_at ASC')
        .all() as Record<string, unknown>[];
      const historyByTask = new Map<string, unknown[]>();
      for (const h of historyRows) {
        const tid = String(h.task_id);
        const list = historyByTask.get(tid) || [];
        list.push({
          id: h.id,
          fromStatus: h.from_status,
          toStatus: h.to_status,
          changedById: h.changed_by_id,
          reason: h.reason,
          createdAt: h.created_at,
        });
        historyByTask.set(tid, list);
      }

      const intakeRows = db
        .prepare('SELECT * FROM task_intake_records ORDER BY created_at DESC')
        .all() as Record<string, unknown>[];
      const intakeByTask = new Map<string, Record<string, unknown>>();
      for (const ir of intakeRows) {
        if (!ir.task_id) continue;
        const tid = String(ir.task_id);
        if (!intakeByTask.has(tid)) {
          intakeByTask.set(tid, {
            id: ir.id,
            inputMode: ir.input_mode,
            originalText: ir.original_text,
            rawTranscript: ir.raw_transcript,
            audioDurationSec: ir.audio_duration_sec,
            extractedJson: JSON.parse((ir.extracted_json as string) || '{}'),
            finalConfirmedJson: JSON.parse((ir.final_confirmed_json as string) || '{}'),
            aiProvider: ir.ai_provider,
            aiModel: ir.ai_model,
            originalDeadlineExpression: ir.original_deadline_expression,
            evidenceType: ir.evidence_type,
            clarificationQuestions: JSON.parse((ir.clarification_questions_json as string) || '[]'),
            fallbackUsed: Boolean(ir.fallback_used),
            fallbackReason: ir.fallback_reason,
            inferenceDurationMs: ir.inference_duration_ms,
            sttProvider: ir.stt_provider,
            sttModel: ir.stt_model,
            detectedLanguage: ir.detected_language,
            createdById: ir.created_by_id,
            confirmedAt: ir.confirmed_at,
          });
        }
      }

      const tasks = tasksRaw.map((t) => {
        const tid = String(t.id);
        const evList = evidenceByTask.get(tid) || [];
        const effectiveDue = (t.revised_due_at as string | null) || (t.original_due_at as string);
        return {
          id: tid,
          title: t.title,
          description: t.description,
          assigneeId: t.assignee_id,
          createdById: t.created_by_id,
          departmentId: t.department_id,
          department: t.departmentName,
          propertyId: t.property_id,
          priority: t.priority,
          status: t.status,
          originalDueAt: t.original_due_at,
          revisedDueAt: t.revised_due_at,
          dueAt: effectiveDue,
          revisionReason: t.revision_reason,
          revisedById: t.revised_by_id,
          revisedAt: t.revised_at,
          reviewerId: t.reviewer_id,
          evidenceRequired: t.evidence_required,
          isEvidenceMandatory: Boolean(t.is_evidence_mandatory),
          dependencies: t.dependencies,
          additionalInstructions: t.additional_instructions,
          inputMode: t.input_mode || 'MANUAL',
          originalInstruction: t.original_instruction,
          originalDeadlineExpression: t.original_deadline_expression,
          intakeRecord: intakeByTask.get(tid) || null,
          blockerReason: t.blocker_reason,
          cancellationReason: t.cancellation_reason,
          completionNotes: t.completion_notes,
          verificationStatus: t.verification_status,
          verificationComments: t.verification_comments,
          sourceChannel: t.source_channel,
          createdAt: t.created_at,
          acceptedAt: t.accepted_at,
          submittedAt: t.submitted_at,
          verifiedAt: t.verified_at,
          evidence: evList[0] || null,
          evidenceList: evList,
          comments: commentsByTask.get(tid) || [],
          history: historyByTask.get(tid) || [],
        };
      });

      const attendance = (
        (isEmployee
          ? db
              .prepare(
                'SELECT * FROM attendance_records WHERE employee_id = ? ORDER BY attendance_date DESC, created_at DESC'
              )
              .all(actor.id)
          : db.prepare('SELECT * FROM attendance_records ORDER BY attendance_date DESC, created_at DESC').all()) as Record<
          string,
          unknown
        >[]
      ).map((a) => ({
        id: a.id,
        employeeId: a.employee_id,
        date: a.attendance_date,
        propertyId: a.property_id,
        checkInAt: a.check_in_at,
        checkOutAt: a.check_out_at,
        isLateCheckIn: Boolean(a.is_late_check_in),
        corrections: JSON.parse((a.corrections_json as string) || '[]'),
        reviewedByAdmin: Boolean(a.reviewed_by_admin),
        adminReviewNotes: a.admin_review_notes,
      }));

      const dailyReports = (
        (isEmployee
          ? db
              .prepare('SELECT * FROM daily_work_reports WHERE employee_id = ? ORDER BY report_date DESC, submitted_at DESC')
              .all(actor.id)
          : db.prepare('SELECT * FROM daily_work_reports ORDER BY report_date DESC, submitted_at DESC').all()) as Record<
          string,
          unknown
        >[]
      ).map((r) => ({
        id: r.id,
        employeeId: r.employee_id,
        date: r.report_date,
        submittedAt: r.submitted_at,
        completedTaskIds: JSON.parse((r.completed_task_ids_json as string) || '[]'),
        pendingTaskIds: JSON.parse((r.pending_task_ids_json as string) || '[]'),
        blockers: r.blockers,
        workSummary: r.work_summary,
        reviewedByAdmin: Boolean(r.reviewed_by_admin),
        adminExceptionNote: r.admin_exception_note,
      }));

      const recurringTemplates = db
        .prepare(
          `SELECT t.*, d.name as departmentName
           FROM recurring_task_templates t
           JOIN departments d ON d.id = t.department_id
           ORDER BY t.is_approved DESC, t.code ASC`
        )
        .all()
        .map((t: unknown) => {
          const r = t as Record<string, unknown>;
          return {
            id: r.id,
            code: r.code,
            title: r.title,
            description: r.description,
            departmentId: r.department_id,
            departmentName: r.departmentName,
            defaultAssigneeId: r.default_assignee_id,
            cadence: r.cadence,
            isApproved: Boolean(r.is_approved),
            approvalStatus: r.approval_status,
          };
        });

      const allRecurringInstances = db
        .prepare('SELECT * FROM recurring_task_instances ORDER BY instance_date DESC, template_code ASC')
        .all() as Record<string, unknown>[];

      const filteredRecurringInstances = isEmployee
        ? allRecurringInstances.filter((inst) => inst.assignee_id === actor.id)
        : allRecurringInstances;
      const allowedRecurringIds = new Set(filteredRecurringInstances.map((inst) => String(inst.id)));

      const recurringInstances = filteredRecurringInstances.map((r) => ({
        id: r.id,
        templateId: r.template_id,
        templateCode: r.template_code,
        date: r.instance_date,
        employeeId: r.assignee_id,
        status: r.status,
        callCount: Number(r.call_count || 0),
        callbackCount: Number(r.callback_count || 0),
        pendingCallbackCount: Number(r.pending_callback_count || 0),
        afterHoursCallsChecked: Boolean(r.after_hours_calls_checked),
        callbackSummary: r.callback_summary || '',
        unresolvedCallers: r.unresolved_callers || '',
        attendanceChecked: Boolean(r.attendance_checked),
        previousDayReportsReviewed: Boolean(r.previous_day_reports_reviewed),
        reportingOutTimesChecked: Boolean(r.reporting_out_times_checked),
        reviewedRecordCount: Number(r.reviewed_record_count || 0),
        exceptionsRecorded: r.exceptions_recorded || '',
        notes: r.notes || '',
        evidenceNote: r.evidence_note || '',
        submittedAt: r.submitted_at,
        reviewerId: r.reviewer_id,
        verifiedAt: r.verified_at,
        verificationNotes: r.verification_notes,
      }));

      const verificationHistory = (
        db.prepare('SELECT * FROM verification_records ORDER BY verified_at DESC').all() as Record<
          string,
          unknown
        >[]
      )
        .filter((r) => {
          if (!isEmployee) return true;
          if (r.reviewer_id === actor.id) return true;
          if (r.entity_type === 'TASK') return allowedTaskIds.has(String(r.entity_id));
          if (r.entity_type === 'RECURRING') return allowedRecurringIds.has(String(r.entity_id));
          return false;
        })
        .map((r) => ({
          id: r.id,
          entityType: r.entity_type,
          taskId: r.entity_id,
          reviewerId: r.reviewer_id,
          decision: r.decision,
          comments: r.comments,
          verifiedAt: r.verified_at,
        }));

      // Users must only access their own notifications.
      const notifications = db
        .prepare('SELECT * FROM notifications WHERE recipient_id = ? ORDER BY created_at DESC LIMIT 60')
        .all(actor.id)
        .map((n: unknown) => {
          const r = n as Record<string, unknown>;
          return {
            id: r.id,
            recipientId: r.recipient_id,
            category: r.category,
            title: r.title,
            message: r.message,
            relatedEntityType: r.related_entity_type,
            relatedEntityId: r.related_entity_id,
            channel: r.channel,
            deliveryStatus: r.delivery_status,
            isRead: Boolean(r.is_read),
            createdAt: r.created_at,
          };
        });

      const integrations = (Object.keys(adapters) as ProviderCode[]).map((p) =>
        adapters[p].getSyncStatus(db)
      );

      const integrationImports = isEmployee
        ? []
        : db
            .prepare('SELECT * FROM integration_imports ORDER BY created_at DESC LIMIT 25')
            .all()
            .map((imp: unknown) => {
              const r = imp as Record<string, unknown>;
              return {
                id: r.id,
                provider: r.provider,
                fileName: r.file_name,
                totalRows: r.total_rows,
                importedCount: r.imported_count,
                duplicateCount: r.duplicate_count,
                rejectedCount: r.rejected_count,
                errors: JSON.parse((r.errors_json as string) || '[]'),
                importedById: r.imported_by_id,
                createdAt: r.created_at,
              };
            });

      const myOperatorCalls = isEmployee
        ? allowedRecurringIds.size > 0
          ? (
              db.prepare('SELECT * FROM myoperator_call_logs ORDER BY call_time DESC LIMIT 100').all() as Record<
                string,
                unknown
              >[]
            ).filter((c) => c.linked_rr01_id && allowedRecurringIds.has(String(c.linked_rr01_id)))
          : []
        : db.prepare('SELECT * FROM myoperator_call_logs ORDER BY call_time DESC LIMIT 100').all();

      const easyHotelBookings = isEmployee
        ? []
        : db.prepare('SELECT * FROM easy_hotel_bookings ORDER BY arrival_date ASC LIMIT 100').all();

      const accountsEntries = isEmployee
        ? []
        : db.prepare('SELECT * FROM accounts_csv_entries ORDER BY entry_date DESC LIMIT 100').all();

      const whatsappMessages = (
        db.prepare('SELECT * FROM whatsapp_messages ORDER BY created_at ASC LIMIT 80').all() as Record<
          string,
          unknown
        >[]
      )
        .filter((r) => {
          if (!isEmployee) return true;
          if (r.related_task_id && allowedTaskIds.has(String(r.related_task_id))) return true;
          return !r.related_task_id && r.sender_name === actor.name;
        })
        .map((r) => ({
          id: r.id,
          direction: r.direction,
          senderRole: r.sender_role,
          senderName: r.sender_name,
          relatedTaskId: r.related_task_id,
          body: r.body,
          isSimulated: Boolean(r.is_simulated),
          deliveryStatus: r.delivery_status,
          timestamp: r.created_at,
        }));

      const auditLogs = (
        (isEmployee
          ? db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 150').all()
          : db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 50').all()) as Record<
          string,
          unknown
        >[]
      )
        .filter((r) => {
          if (!isEmployee) return true;
          if (r.actor_id === actor.id) return true;
          if (r.entity_type === 'TASK' && r.entity_id && allowedTaskIds.has(String(r.entity_id))) return true;
          return false;
        })
        .slice(0, 50)
        .map((r) => ({
          id: r.id,
          actorId: r.actor_id,
          action: r.action,
          entityType: r.entity_type,
          entityId: r.entity_id,
          details: JSON.parse((r.details_json as string) || '{}'),
          timestamp: r.created_at,
        }));

      res.json({
        activeUser: actor,
        timezone: config.timezone,
        todayIst: getIstDateString(0),
        roles,
        departments,
        properties,
        employees,
        tasks,
        attendance,
        dailyReports,
        verificationHistory,
        recurringTemplates,
        recurringInstances,
        notifications,
        integrations,
        integrationImports,
        myOperatorCalls,
        easyHotelBookings,
        accountsEntries,
        whatsappMessages,
        auditLogs,
      });
    })
  );

  // Tasks & AI-Assisted Task Intake endpoints
  router.post(
    '/tasks/extract',
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can extract and assign tasks.');
      }
      const schema = z.object({
        text: z.string().min(4),
        inputMode: z.enum(['TEXT_INSTRUCTION', 'VOICE_INSTRUCTION']).default('TEXT_INSTRUCTION'),
        rawTranscript: z.string().optional(),
        audioDurationSec: z.number().optional(),
        sttProvider: z.string().optional(),
        sttModel: z.string().optional(),
        detectedLanguage: z.string().nullable().optional(),
      });
      const parsed = schema.parse(req.body);
      const extraction = await extractTaskFromText(db, parsed.text, config, {
        inputMode: parsed.inputMode,
        rawTranscript: parsed.rawTranscript,
        audioDurationSec: parsed.audioDurationSec,
        sttProvider: parsed.sttProvider,
        sttModel: parsed.sttModel,
        detectedLanguage: parsed.detectedLanguage,
      });
      res.json({ ok: true, extraction });
    })
  );

  router.post(
    '/tasks/transcribe',
    uploadAudio.single('audio'),
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can transcribe task instructions.');
      }
      const durationRaw = req.body?.durationSec;
      const durationSec = durationRaw !== undefined && durationRaw !== '' ? Number(durationRaw) : undefined;
      const browserTranscript = typeof req.body?.browserTranscript === 'string' ? req.body.browserTranscript : '';

      const result = await transcribeAudio(
        {
          audioBuffer: req.file?.buffer,
          originalName: req.file?.originalname,
          mimeType: req.file?.mimetype,
          durationSec: Number.isFinite(durationSec) ? durationSec : undefined,
          browserTranscript,
        },
        config
      );

      const statusCode =
        !result.ok && (result.fallbackReason?.includes('Unsupported audio') || result.fallbackReason?.includes('malformed') || result.fallbackReason?.includes('duration'))
          ? 400
          : 200;
      res.status(statusCode).json(result);
    })
  );

  router.post(
    '/tasks/confirm-draft',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const result = createTaskFromDraft(db, actor, req.body);
      res.status(201).json({ ok: true, ...result });
    })
  );

  router.post(
    '/tasks',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can create tasks.');
      }
      const schema = z.object({
        title: z.string().min(4),
        description: z.string().optional().default(''),
        assigneeId: z.string().min(1),
        departmentId: z.string().optional(),
        propertyId: z.string().min(1),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
        dueAt: z.string().min(1),
        evidenceRequired: z.string().optional().default('Completion note'),
        isEvidenceMandatory: z.boolean().optional().default(false),
        reviewerId: z.string().nullable().optional(),
        dependencies: z.string().optional(),
        additionalInstructions: z.string().optional(),
        sourceChannel: z.string().optional().default('WEB'),
      });
      const parsed = schema.parse(req.body);
      const assignee = db.prepare('SELECT department_id FROM users WHERE id = ?').get(parsed.assigneeId) as
        | { department_id: string }
        | undefined;
      if (!assignee) throw new HttpError(400, 'Invalid assignee.');

      const taskId = createTask(db, actor, {
        ...parsed,
        departmentId: parsed.departmentId || assignee.department_id,
        inputMode: 'MANUAL',
      });
      res.status(201).json({ ok: true, taskId });
    })
  );

  router.patch(
    '/tasks/:id',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        title: z.string().min(4).optional(),
        description: z.string().optional(),
        assigneeId: z.string().optional(),
        departmentId: z.string().optional(),
        propertyId: z.string().optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
        evidenceRequired: z.string().optional(),
        isEvidenceMandatory: z.boolean().optional(),
        reviewerId: z.string().nullable().optional(),
        dependencies: z.string().nullable().optional(),
        additionalInstructions: z.string().nullable().optional(),
        revisedDueAt: z.string().optional(),
        revisionReason: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      updateTaskDetails(db, actor, String(req.params.id), parsed);
      res.json({ ok: true });
    })
  );

  router.post(
    '/tasks/:id/transition',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        nextStatus: z.enum(['ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'BLOCKED', 'CANCELLED']),
        reason: z.string().optional(),
        completionNotes: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      transitionTaskStatus(db, actor, String(req.params.id), parsed.nextStatus, {
        reason: parsed.reason,
        completionNotes: parsed.completionNotes,
      });
      res.json({ ok: true });
    })
  );

  router.post(
    '/tasks/:id/comments',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({ comment: z.string().min(2) });
      const { comment } = schema.parse(req.body);
      const taskId = String(req.params.id);
      const taskRow = db
        .prepare('SELECT id, assignee_id, created_by_id, reviewer_id FROM tasks WHERE id = ?')
        .get(taskId) as
        | { id: string; assignee_id: string; created_by_id: string; reviewer_id: string | null }
        | undefined;
      if (!taskRow) {
        throw new HttpError(404, `Task ${taskId} not found.`);
      }
      if (
        actor.roleCode === 'EMPLOYEE' &&
        taskRow.assignee_id !== actor.id &&
        taskRow.created_by_id !== actor.id &&
        taskRow.reviewer_id !== actor.id
      ) {
        throw new HttpError(403, 'You do not have permission to comment on this task.');
      }
      db.prepare(
        'INSERT INTO task_comments (id, task_id, author_id, comment, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run(`cmt-${crypto.randomUUID().slice(0, 10)}`, taskId, actor.id, comment.trim(), nowUtcIso());
      writeAuditLog(db, { actorId: actor.id, action: 'ADD_COMMENT', entityType: 'TASK', entityId: taskId });
      res.status(201).json({ ok: true });
    })
  );

  // Evidence upload (local disk via Multer or demo placeholder)
  router.post(
    '/tasks/:id/evidence',
    uploadEvidence.single('file'),
    asyncHandler((req, res) => {
      let actor: ActorContext;
      try {
        actor = resolveActor(req, db, config);
      } catch (err) {
        removeUploadedFileIfPresent(req.file?.path);
        throw err;
      }

      const taskId = String(req.params.id);
      const taskRow = db
        .prepare('SELECT id, assignee_id FROM tasks WHERE id = ?')
        .get(taskId) as { id: string; assignee_id: string } | undefined;
      if (!taskRow) {
        removeUploadedFileIfPresent(req.file?.path);
        throw new HttpError(404, `Task ${taskId} not found.`);
      }
      if (actor.roleCode === 'EMPLOYEE' && taskRow.assignee_id !== actor.id) {
        removeUploadedFileIfPresent(req.file?.path);
        throw new HttpError(403, 'Employees can only upload evidence for tasks assigned to them.');
      }

      const isDemoPlaceholder = req.body?.isDemoPlaceholder === 'true' || !req.file;
      const now = nowUtcIso();
      const evId = `ev-${crypto.randomUUID().slice(0, 10)}`;

      if (req.file) {
        const buffer = fs.readFileSync(req.file.path);
        const contentCheck = validateEvidenceFileContent({
          buffer,
          originalName: req.file.originalname,
          declaredMime: req.file.mimetype,
          maxBytes: config.maxUploadBytes,
        });
        if (!contentCheck.ok) {
          removeUploadedFileIfPresent(req.file.path);
          throw new HttpError(400, contentCheck.message);
        }

        const mime = req.file.mimetype.split(';')[0].trim().toLowerCase();
        const fileType = mime.startsWith('image/')
          ? 'photo'
          : mime.startsWith('video/')
          ? 'video'
          : 'document';

        db.prepare(
          `INSERT INTO task_evidence (
            id, task_id, file_name, mime_type, file_size_bytes, storage_path, file_type, summary, uploaded_by_id, uploaded_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          evId,
          taskId,
          req.file.originalname,
          mime,
          req.file.size,
          req.file.filename,
          fileType,
          String(req.body?.summary || `Uploaded ${fileType} (${Math.max(1, Math.round(req.file.size / 1024))} KB)`),
          actor.id,
          now
        );
      } else if (isDemoPlaceholder) {
        const fileName = String(req.body?.fileName || `${taskId.toLowerCase()}-evidence-demo.jpg`);
        db.prepare(
          `INSERT INTO task_evidence (
            id, task_id, file_name, mime_type, file_size_bytes, storage_path, file_type, summary, uploaded_by_id, uploaded_at
          ) VALUES (?, ?, ?, 'image/jpeg', 0, NULL, 'demo-placeholder', ?, ?, ?)`
        ).run(
          evId,
          taskId,
          fileName,
          String(req.body?.summary || `Demo evidence placeholder attached by ${actor.name}.`),
          actor.id,
          now
        );
      }

      writeAuditLog(db, {
        actorId: actor.id,
        action: 'UPLOAD_EVIDENCE',
        entityType: 'TASK',
        entityId: taskId,
        details: { evidenceId: evId, hasFile: Boolean(req.file) },
      });

      res.status(201).json({ ok: true, evidenceId: evId });
    })
  );

  // Restricted evidence file retrieval (requires valid demo user & task access, no open public static dir)
  router.get(
    '/evidence/:id/file',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const ev = db.prepare('SELECT * FROM task_evidence WHERE id = ?').get(String(req.params.id)) as
        | Record<string, unknown>
        | undefined;
      if (!ev || !ev.storage_path) {
        throw new HttpError(404, 'Physical evidence file not found.');
      }
      const taskRow = db
        .prepare('SELECT assignee_id, created_by_id, reviewer_id FROM tasks WHERE id = ?')
        .get(String(ev.task_id)) as
        | { assignee_id: string; created_by_id: string; reviewer_id: string | null }
        | undefined;
      if (
        actor.roleCode === 'EMPLOYEE' &&
        taskRow &&
        taskRow.assignee_id !== actor.id &&
        taskRow.created_by_id !== actor.id &&
        taskRow.reviewer_id !== actor.id
      ) {
        throw new HttpError(403, 'You do not have permission to access evidence for this task.');
      }
      const fullPath = path.join(config.uploadsDir, path.basename(String(ev.storage_path)));
      if (!fs.existsSync(fullPath)) {
        throw new HttpError(404, 'Stored file missing on disk.');
      }
      res.setHeader('Content-Type', String(ev.mime_type || 'application/octet-stream'));
      res.sendFile(fullPath);
    })
  );

  // Verification
  router.post(
    '/tasks/:id/verify',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        decision: z.enum(['APPROVED', 'REJECTED', 'REOPENED']),
        comments: z.string().optional().default(''),
      });
      const parsed = schema.parse(req.body);
      verifyTask(db, actor, String(req.params.id), parsed.decision, parsed.comments);
      res.json({ ok: true });
    })
  );

  // Employees (Editable demo directory)
  router.post(
    '/employees',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Supervisors or Management can add employee roles.');
      }
      const schema = z.object({
        name: z.string().min(2),
        departmentName: z.string().min(2),
        roleTitle: z.string().min(2),
        privilege: z.enum(['MANAGEMENT', 'SUPERVISOR', 'EMPLOYEE']),
        notes: z.string().optional().default('Demo staffing entry (no personal contact details)'),
      });
      const parsed = schema.parse(req.body);
      const now = nowUtcIso();

      let dept = db.prepare('SELECT id FROM departments WHERE lower(name) = lower(?)').get(parsed.departmentName.trim()) as
        | { id: string }
        | undefined;
      if (!dept) {
        const deptId = `dept-${crypto.randomUUID().slice(0, 6)}`;
        db.prepare('INSERT INTO departments (id, name, description) VALUES (?, ?, ?)').run(
          deptId,
          parsed.departmentName.trim(),
          'Custom department'
        );
        dept = { id: deptId };
      }

      const roleRow = db.prepare('SELECT id FROM roles WHERE code = ?').get(parsed.privilege) as { id: string };
      const empId = `emp-${crypto.randomUUID().slice(0, 8)}`;
      db.prepare(
        `INSERT INTO users (id, name, role_id, department_id, role_title, is_demo_placeholder, is_active, notes, created_at)
         VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)`
      ).run(empId, parsed.name.trim(), roleRow.id, dept.id, parsed.roleTitle.trim(), parsed.notes, now);

      writeAuditLog(db, {
        actorId: actor.id,
        action: 'CREATE_EMPLOYEE',
        entityType: 'USER',
        entityId: empId,
        details: { name: parsed.name, roleTitle: parsed.roleTitle },
      });

      res.status(201).json({ ok: true, id: empId });
    })
  );

  router.patch(
    '/employees/:id',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Supervisors or Management can edit employee role mappings.');
      }
      const schema = z.object({
        name: z.string().min(2),
        departmentName: z.string().min(2),
        roleTitle: z.string().min(2),
        privilege: z.enum(['MANAGEMENT', 'SUPERVISOR', 'EMPLOYEE']),
        notes: z.string().optional().default(''),
      });
      const parsed = schema.parse(req.body);
      const empId = String(req.params.id);
      const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(empId) as Record<string, unknown> | undefined;
      if (!existing) throw new HttpError(404, 'Employee not found.');

      let dept = db.prepare('SELECT id FROM departments WHERE lower(name) = lower(?)').get(parsed.departmentName.trim()) as
        | { id: string }
        | undefined;
      if (!dept) {
        const deptId = `dept-${crypto.randomUUID().slice(0, 6)}`;
        db.prepare('INSERT INTO departments (id, name, description) VALUES (?, ?, ?)').run(
          deptId,
          parsed.departmentName.trim(),
          'Department'
        );
        dept = { id: deptId };
      }

      const roleRow = db.prepare('SELECT id FROM roles WHERE code = ?').get(parsed.privilege) as { id: string };
      const isPlaceholder = existing.is_demo_placeholder === 1 && parsed.name.includes('Demo') ? 1 : 0;

      db.prepare(
        `UPDATE users SET name = ?, role_id = ?, department_id = ?, role_title = ?, is_demo_placeholder = ?, notes = ?
         WHERE id = ?`
      ).run(parsed.name.trim(), roleRow.id, dept.id, parsed.roleTitle.trim(), isPlaceholder, parsed.notes, empId);

      writeAuditLog(db, {
        actorId: actor.id,
        action: 'UPDATE_EMPLOYEE',
        entityType: 'USER',
        entityId: empId,
        details: parsed,
      });

      res.json({ ok: true });
    })
  );

  // Attendance & Daily Work Reports
  router.post(
    '/attendance/check-in',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const { propertyId } = z.object({ propertyId: z.string().min(1) }).parse(req.body);
      checkIn(db, actor, propertyId);
      res.status(201).json({ ok: true });
    })
  );

  router.post(
    '/attendance/check-out',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      checkOut(db, actor);
      res.json({ ok: true });
    })
  );

  router.post(
    '/attendance/:id/correct',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Supervisors or Management can record attendance timestamp corrections.');
      }
      const schema = z.object({
        field: z.enum(['checkInAt', 'checkOutAt']),
        newTimestampIso: z.string().min(1),
        reason: z.string().min(5),
      });
      const parsed = schema.parse(req.body);
      correctAttendanceTimestamp(db, actor, String(req.params.id), parsed.field, parsed.newTimestampIso, parsed.reason);
      res.json({ ok: true });
    })
  );

  router.post(
    '/attendance/:id/toggle-review',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') throw new HttpError(403, 'Admin or Supervisor role required.');
      db.prepare(
        'UPDATE attendance_records SET reviewed_by_admin = CASE WHEN reviewed_by_admin = 1 THEN 0 ELSE 1 END WHERE id = ?'
      ).run(String(req.params.id));
      res.json({ ok: true });
    })
  );

  router.post(
    '/reports/daily',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        completedTaskIds: z.array(z.string()).default([]),
        pendingTaskIds: z.array(z.string()).default([]),
        blockers: z.string().default('None'),
        workSummary: z.string().min(6),
      });
      const parsed = schema.parse(req.body);
      submitDailyWorkReport(db, actor, parsed);
      res.status(201).json({ ok: true });
    })
  );

  router.post(
    '/reports/:id/toggle-review',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') throw new HttpError(403, 'Admin or Supervisor role required.');
      db.prepare(
        'UPDATE daily_work_reports SET reviewed_by_admin = CASE WHEN reviewed_by_admin = 1 THEN 0 ELSE 1 END WHERE id = ?'
      ).run(String(req.params.id));
      res.json({ ok: true });
    })
  );

  // Recurring Checklists (RR01 & OA01 + Proposed Unapproved Templates)
  router.post(
    '/recurring/rr01/:id/submit',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        afterHoursCallsChecked: z.boolean(),
        callCount: z.number().int().min(0).default(0),
        callbackCount: z.number().int().min(0).default(0),
        pendingCallbackCount: z.number().int().min(0).default(0),
        callbackSummary: z.string().min(4),
        unresolvedCallers: z.string().default(''),
        notes: z.string().optional(),
        evidenceNote: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      submitRR01Instance(db, actor, String(req.params.id), parsed);
      res.json({ ok: true });
    })
  );

  router.post(
    '/recurring/oa01/:id/submit',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        attendanceChecked: z.boolean(),
        previousDayReportsReviewed: z.boolean(),
        reportingOutTimesChecked: z.boolean(),
        exceptionsRecorded: z.string().default(''),
        notes: z.string().optional(),
      });
      const parsed = schema.parse(req.body);
      submitOA01Instance(db, actor, String(req.params.id), parsed);
      res.json({ ok: true });
    })
  );

  router.post(
    '/recurring/:id/verify',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        decision: z.enum(['APPROVED', 'REOPENED']),
        comments: z.string().default(''),
      });
      const parsed = schema.parse(req.body);
      verifyRecurringInstance(db, actor, String(req.params.id), parsed.decision, parsed.comments);
      res.json({ ok: true });
    })
  );

  router.post(
    '/recurring/templates/proposed',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        code: z.string().min(3),
        title: z.string().min(4),
        description: z.string().min(4),
        departmentId: z.string().min(1),
        defaultAssigneeId: z.string().min(1),
      });
      const parsed = schema.parse(req.body);
      const id = createProposedTemplate(db, actor, parsed);
      res.status(201).json({ ok: true, id });
    })
  );

  router.post(
    '/recurring/calls/:id/toggle-callback',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const callId = String(req.params.id);
      const call = db.prepare('SELECT * FROM myoperator_call_logs WHERE id = ?').get(callId) as
        | Record<string, unknown>
        | undefined;
      if (!call) throw new HttpError(404, 'Call log not found.');

      if (actor.roleCode === 'EMPLOYEE') {
        const linkedRr01Id = call.linked_rr01_id ? String(call.linked_rr01_id) : null;
        const rr01 = linkedRr01Id
          ? (db.prepare('SELECT assignee_id FROM recurring_task_instances WHERE id = ?').get(linkedRr01Id) as
              | { assignee_id: string }
              | undefined)
          : undefined;
        if (!rr01 || rr01.assignee_id !== actor.id) {
          throw new HttpError(
            403,
            'Only Supervisors, Management, or the assigned RR01 employee can update callback records.'
          );
        }
      }

      const nextDone = call.callback_completed === 1 ? 0 : 1;
      db.prepare('UPDATE myoperator_call_logs SET callback_completed = ? WHERE id = ?').run(nextDone, callId);

      if (call.linked_rr01_id) {
        const counts = db
          .prepare(
            `SELECT COUNT(*) as total, SUM(CASE WHEN callback_completed = 1 THEN 1 ELSE 0 END) as done
             FROM myoperator_call_logs WHERE linked_rr01_id = ?`
          )
          .get(call.linked_rr01_id) as { total: number; done: number | null };
        const done = counts.done || 0;
        const pending = Math.max(0, (counts.total || 0) - done);
        db.prepare(
          'UPDATE recurring_task_instances SET call_count = ?, callback_count = ?, pending_callback_count = ? WHERE id = ?'
        ).run(counts.total || 0, done, pending, call.linked_rr01_id);
      }

      writeAuditLog(db, {
        actorId: actor.id,
        action: 'TOGGLE_CALLBACK',
        entityType: 'MYOPERATOR_CALL',
        entityId: callId,
        details: { previous: Boolean(call.callback_completed), next: Boolean(nextDone) },
      });
      res.json({ ok: true });
    })
  );

  // Notifications & Scheduler
  router.post(
    '/notifications/:id/read',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const notifId = String(req.params.id);
      const notif = db.prepare('SELECT id, recipient_id FROM notifications WHERE id = ?').get(notifId) as
        | { id: string; recipient_id: string }
        | undefined;
      if (!notif) {
        throw new HttpError(404, `Notification ${notifId} not found.`);
      }
      if (notif.recipient_id !== actor.id) {
        throw new HttpError(403, 'Users can only mark their own notifications as read.');
      }
      db.prepare(
        "UPDATE notifications SET is_read = 1, delivery_status = CASE WHEN delivery_status = 'CREATED' THEN 'READ' ELSE delivery_status END WHERE id = ? AND recipient_id = ?"
      ).run(notifId, actor.id);
      res.json({ ok: true });
    })
  );

  router.post(
    '/scheduler/run',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can run the scheduler.');
      }
      const result = runSchedulerSweep(db);
      writeAuditLog(db, {
        actorId: actor.id,
        action: 'RUN_SCHEDULER',
        entityType: 'SYSTEM',
        entityId: result.dateIst,
        details: { ...result },
      });
      res.json({ ok: true, ...result });
    })
  );

  // WhatsApp Simulation
  router.post(
    '/whatsapp/create-from-extraction',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can create tasks.');
      }
      const schema = z.object({
        rawMessage: z.string().min(3),
        title: z.string().min(4),
        description: z.string().default(''),
        assigneeId: z.string().min(1),
        propertyId: z.string().min(1),
        dueAt: z.string().min(1),
        evidenceRequired: z.string().default('Completion note'),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('HIGH'),
      });
      const parsed = schema.parse(req.body);
      const assignee = db.prepare('SELECT id, name, department_id FROM users WHERE id = ?').get(parsed.assigneeId) as
        | { id: string; name: string; department_id: string }
        | undefined;
      if (!assignee) throw new HttpError(400, 'Invalid assignee.');

      const taskId = createTask(db, actor, {
        title: parsed.title,
        description: parsed.description || `Extracted from simulated WhatsApp: "${parsed.rawMessage}"`,
        assigneeId: parsed.assigneeId,
        departmentId: assignee.department_id,
        propertyId: parsed.propertyId,
        priority: parsed.priority,
        dueAt: parsed.dueAt,
        evidenceRequired: parsed.evidenceRequired,
        sourceChannel: 'WHATSAPP_SIM',
      });

      const now = nowUtcIso();
      db.prepare(
        `INSERT INTO whatsapp_messages (id, direction, sender_role, sender_name, related_task_id, body, is_simulated, delivery_status, created_at)
         VALUES (?, 'OUTBOUND_SIMULATED', 'MANAGEMENT', ?, ?, ?, 1, 'SIMULATED', ?)`
      ).run(`wa-m-${crypto.randomUUID().slice(0, 8)}`, `${actor.name} (Management Sim)`, taskId, parsed.rawMessage, now);

      db.prepare(
        `INSERT INTO whatsapp_messages (id, direction, sender_role, sender_name, related_task_id, body, is_simulated, delivery_status, created_at)
         VALUES (?, 'SYSTEM_BOT', 'SYSTEM', 'MORII Bot (Simulated)', ?, ?, 1, 'SIMULATED', ?)`
      ).run(
        `wa-b-${crypto.randomUUID().slice(0, 8)}`,
        taskId,
        `Task ${taskId} created for ${assignee.name}: "${parsed.title}". Reply ACCEPT, UPDATE, DONE, BLOCKED, or HELP.`,
        now
      );

      res.status(201).json({ ok: true, taskId });
    })
  );

  router.post(
    '/whatsapp/command',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      const schema = z.object({
        taskId: z.string().optional(),
        commandText: z.string().min(1),
      });
      const parsed = schema.parse(req.body);
      const result = whatsappAdapter.processSimulatedCommand(db, actor, {
        taskId: parsed.taskId,
        commandText: parsed.commandText,
      });
      res.json({ ok: true, ...result });
    })
  );

  // Integrations & Reusable CSV Import Engine
  router.post(
    '/integrations/:provider/test',
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can test integrations.');
      }
      const provider = String(req.params.provider).toUpperCase() as ProviderCode;
      const adapter = adapters[provider];
      if (!adapter) throw new HttpError(404, `Unknown provider ${provider}`);
      const result = await adapter.testConnection(db, config);
      res.json(result);
    })
  );

  router.get(
    '/integrations/samples/:provider',
    asyncHandler((req, res) => {
      const provider = String(req.params.provider).toUpperCase();
      const fileMap: Record<string, string> = {
        MYOPERATOR: 'samples/myoperator-sample.csv',
        EASY_HOTEL: 'samples/easy-hotel-sample.csv',
        ACCOUNTS: 'samples/accounts-sample.csv',
      };
      const rel = fileMap[provider];
      if (!rel) throw new HttpError(404, `No sample CSV for provider ${provider}`);
      const fullPath = path.resolve(process.cwd(), rel);
      if (!fs.existsSync(fullPath)) throw new HttpError(404, 'Sample CSV file missing.');
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(rel)}"`);
      res.send(fs.readFileSync(fullPath, 'utf8'));
    })
  );

  router.post(
    '/integrations/:provider/preview-csv',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can preview CSV imports.');
      }
      const provider = String(req.params.provider).toUpperCase() as ProviderCode;
      const schema = z.object({
        csvText: z.string().min(1),
        columnMapping: z.record(z.string(), z.string()).optional(),
      });
      const { csvText, columnMapping } = schema.parse(req.body);
      const parsed = parseCsvText(csvText);
      const mapping = columnMapping || getDefaultMapping(provider);

      let validation;
      if (provider === 'MYOPERATOR') {
        validation = myOperatorAdapter.normalizeRecords(db, parsed.rows, mapping);
      } else if (provider === 'EASY_HOTEL') {
        validation = easyHotelAdapter.normalizeRecords(db, parsed.rows, mapping);
      } else if (provider === 'ACCOUNTS') {
        validation = accountsAdapter.normalizeRecords(db, parsed.rows, mapping);
      } else {
        throw new HttpError(400, `${provider} does not support CSV import.`);
      }

      res.json({
        ok: true,
        headers: parsed.headers,
        defaultMapping: mapping,
        totalRows: parsed.rows.length,
        previewRows: parsed.rows.slice(0, 10),
        validCount: validation.validRows.length,
        errors: validation.errors,
        warnings: validation.warnings,
      });
    })
  );

  router.post(
    '/integrations/:provider/import-csv',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can import CSV data.');
      }
      const provider = String(req.params.provider).toUpperCase() as ProviderCode;
      const schema = z.object({
        fileName: z.string().default('upload.csv'),
        csvText: z.string().min(1),
        columnMapping: z.record(z.string(), z.string()).optional(),
      });
      const { fileName, csvText, columnMapping } = schema.parse(req.body);
      const parsed = parseCsvText(csvText);
      if (parsed.rows.length === 0) {
        throw new HttpError(400, 'CSV file contains no data rows.');
      }

      let result;
      if (provider === 'MYOPERATOR') {
        result = myOperatorAdapter.importRecords(db, actor.id, fileName, parsed.rows, columnMapping);
      } else if (provider === 'EASY_HOTEL') {
        result = easyHotelAdapter.importRecords(db, actor.id, fileName, parsed.rows, columnMapping);
      } else if (provider === 'ACCOUNTS') {
        result = accountsAdapter.importRecords(db, actor.id, fileName, parsed.rows, columnMapping);
      } else {
        throw new HttpError(400, `${provider} does not support CSV import.`);
      }

      res.status(201).json({ ok: true, result });
    })
  );

  router.get(
    '/integrations/imports/:id/errors.csv',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can download integration error reports.');
      }
      const imp = db.prepare('SELECT * FROM integration_imports WHERE id = ?').get(String(req.params.id)) as
        | Record<string, unknown>
        | undefined;
      if (!imp) throw new HttpError(404, 'Import record not found.');
      const errors = JSON.parse((imp.errors_json as string) || '[]') as {
        rowNumber: number;
        field: string;
        message: string;
        rawRow: Record<string, string>;
      }[];
      const csv = toCsvString(
        ['rowNumber', 'field', 'message', 'rawJson'],
        errors.map((e) => ({
          rowNumber: e.rowNumber,
          field: e.field,
          message: e.message,
          rawJson: JSON.stringify(e.rawRow),
        }))
      );
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="import-${imp.id}-errors.csv"`);
      res.send(csv);
    })
  );

  // Management CSV Exports
  router.get(
    '/export/tasks.csv',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'CSV export is restricted to Management and Supervisors.');
      }
      const rows = db
        .prepare(
          `SELECT t.id, t.title, u.name as assignee, d.name as department, p.name as property,
                  t.priority, t.status, t.original_due_at, t.revised_due_at, t.revision_reason,
                  t.verification_status, t.created_at, t.accepted_at, t.submitted_at, t.verified_at
           FROM tasks t
           JOIN users u ON u.id = t.assignee_id
           JOIN departments d ON d.id = t.department_id
           JOIN properties p ON p.id = t.property_id
           ORDER BY t.created_at DESC`
        )
        .all() as Record<string, unknown>[];

      const headers = [
        'id',
        'title',
        'assignee',
        'department',
        'property',
        'priority',
        'status',
        'original_due_at',
        'revised_due_at',
        'revision_reason',
        'verification_status',
        'created_at',
        'accepted_at',
        'submitted_at',
        'verified_at',
      ];
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="morii-tasks-export.csv"');
      res.send(toCsvString(headers, rows));
    })
  );

  router.get(
    '/export/attendance.csv',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'CSV export is restricted to Management and Supervisors.');
      }
      const rows = db
        .prepare(
          `SELECT a.attendance_date, u.name as employee, p.name as property,
                  a.check_in_at, a.check_out_at, a.is_late_check_in, a.reviewed_by_admin,
                  r.submitted_at as report_submitted_at, r.work_summary, r.blockers
           FROM attendance_records a
           JOIN users u ON u.id = a.employee_id
           JOIN properties p ON p.id = a.property_id
           LEFT JOIN daily_work_reports r ON r.employee_id = a.employee_id AND r.report_date = a.attendance_date
           ORDER BY a.attendance_date DESC`
        )
        .all() as Record<string, unknown>[];

      const headers = [
        'attendance_date',
        'employee',
        'property',
        'check_in_at',
        'check_out_at',
        'is_late_check_in',
        'reviewed_by_admin',
        'report_submitted_at',
        'work_summary',
        'blockers',
      ];
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="morii-attendance-export.csv"');
      res.send(toCsvString(headers, rows));
    })
  );

  // Demo Simulation & Reset
  router.post(
    '/simulation/run',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can run demo simulations.');
      }
      const result = runSqlDemoSimulation(db);
      res.json({ ok: true, ...result });
    })
  );

  router.post(
    '/demo/reset',
    asyncHandler((req, res) => {
      const actor = resolveActor(req, db, config);
      if (actor.roleCode === 'EMPLOYEE') {
        throw new HttpError(403, 'Only Management or Supervisors can reset demo data.');
      }
      resetDemoData(db, config);
      res.json({ ok: true });
    })
  );

  // Error middleware
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      const retryAfterSec = (err as HttpError & { retryAfterSec?: number }).retryAfterSec;
      if (retryAfterSec) {
        res.setHeader('Retry-After', String(retryAfterSec));
      }
      res.status(err.status).json({ ok: false, error: err.message });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({
        ok: false,
        error: err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '),
      });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({ ok: false, error: `Upload error: ${err.message}` });
      return;
    }
    console.error('Unhandled API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  });

  return router;
}
