import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';
import { seedDemoData } from '../server/db/seed';
import { createExpressApp } from '../server/app';
import { ensureDailyRecurringInstances } from '../server/services/recurringService';
import { getIstDateString } from '../server/utils/time';
import { createNotificationIdempotent } from '../server/services/notificationService';

describe('MORII Operations — Security Hardening Regression Suite', () => {
  let tmpDir: string;
  let uploadsDir: string;
  let server: http.Server;
  let baseUrl: string;
  let config: AppConfig;
  let db: ReturnType<typeof openSqliteConnection>;

  async function apiReq(
    method: string,
    route: string,
    userId?: string,
    body?: unknown,
    extraHeaders?: Record<string, string>
  ): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
    const headers: Record<string, string> = { ...(extraHeaders || {}) };
    if (userId) {
      headers['x-demo-user-id'] = userId;
    }
    let rawBody: BodyInit | undefined;
    if (body instanceof FormData) {
      rawBody = body;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      rawBody = JSON.stringify(body);
    }

    const res = await fetch(`${baseUrl}${route}`, { method, headers, body: rawBody });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // plain text or csv
    }
    return { status: res.status, json, text };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morii-sec-'));
    uploadsDir = path.join(tmpDir, 'uploads');
    config = {
      port: 0,
      nodeEnv: 'test',
      demoAuthEnabled: true,
      databasePath: path.join(tmpDir, 'morii-sec.sqlite'),
      uploadsDir,
      maxUploadBytes: 2 * 1024 * 1024,
      timezone: 'Asia/Kolkata',
      whatsappCloudApiToken: '',
      whatsappPhoneNumberId: '',
      whatsappWebhookVerifyToken: '',
      myOperatorApiKey: '',
      easyHotelApiUrl: '',
      easyHotelApiKey: '',
      aiProvider: 'local-rules',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaModel: 'qwen3.5:4b',
      aiExtractionTimeoutMs: 5000,
      aiSequentialInference: true,
      ollamaKeepAlive: '0',
      sttProvider: 'faster-whisper',
      sttServiceUrl: 'http://127.0.0.1:8765',
      sttModel: 'small',
      sttDevice: 'cpu',
      sttTimeoutMs: 5000,
    };

    db = openSqliteConnection(config.databasePath);
    runMigrations(db);
    seedDemoData(db, config);
    ensureDailyRecurringInstances(db, getIstDateString(0));

    const app = createExpressApp(db, config);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Authentication boundary: never defaults user, limits x-demo-user-id to demo mode, prepares session boundary', async () => {
    // Missing header -> 401 (never falls back to default user)
    expect((await apiReq('GET', '/api/bootstrap')).status).toBe(401);
    expect((await apiReq('POST', '/api/tasks', undefined, { title: 'Unauth' })).status).toBe(401);

    // Unknown user -> 401
    expect((await apiReq('GET', '/api/bootstrap', 'emp-nonexistent')).status).toBe(401);

    // Bearer token seam -> 501 Not Implemented (not spoofed or silently falling back to demo header)
    const bearerRes = await apiReq('GET', '/api/bootstrap', 'emp-arpan', undefined, {
      Authorization: 'Bearer fake.jwt.token',
    });
    expect(bearerRes.status).toBe(501);

    // Disabling demo auth rejects x-demo-user-id even for a valid user ID
    config.demoAuthEnabled = false;
    try {
      const blockedHeader = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
      expect(blockedHeader.status).toBe(403);
      const blockedQuery = await fetch(`${baseUrl}/api/bootstrap?userId=emp-arpan`);
      expect(blockedQuery.status).toBe(403);
      const missingAuth = await apiReq('GET', '/api/bootstrap');
      expect(missingAuth.status).toBe(401);
    } finally {
      config.demoAuthEnabled = true;
    }
  });

  it('2. WhatsApp commands: rejects unauthenticated calls, ignores body employeeId spoofing, enforces task ownership', async () => {
    // Create task assigned to Bhavika
    const createRes = await apiReq('POST', '/api/tasks', 'emp-arpan', {
      title: 'Inspect Edgewater veranda drainage',
      description: 'Before monsoon rainfall.',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-edgewater',
      priority: 'HIGH',
      dueAt: '2026-12-22T15:00:00+05:30',
    });
    expect(createRes.status).toBe(201);
    const bhavikaTaskId = String(createRes.json.taskId);

    // Unauthenticated call -> 401 even if body includes employeeId
    const unauth = await apiReq('POST', '/api/whatsapp/command', undefined, {
      employeeId: 'emp-bhavika',
      taskId: bhavikaTaskId,
      commandText: `ACCEPT ${bhavikaTaskId}`,
    });
    expect(unauth.status).toBe(401);

    // Alicia tries to impersonate Bhavika by passing employeeId: 'emp-bhavika' in body -> 403!
    const spoofed = await apiReq('POST', '/api/whatsapp/command', 'emp-alicia', {
      employeeId: 'emp-bhavika',
      taskId: bhavikaTaskId,
      commandText: `ACCEPT ${bhavikaTaskId}`,
    });
    expect(spoofed.status).toBe(403);

    // Verify task is still NEW (Alicia did not transition it)
    const rowAfterSpoof = db.prepare('SELECT status FROM tasks WHERE id = ?').get(bhavikaTaskId) as { status: string };
    expect(rowAfterSpoof.status).toBe('NEW');

    // Genuine authenticated owner (Bhavika) succeeds even without passing employeeId
    const genuine = await apiReq('POST', '/api/whatsapp/command', 'emp-bhavika', {
      taskId: bhavikaTaskId,
      commandText: `ACCEPT ${bhavikaTaskId}`,
    });
    expect(genuine.status).toBe(200);
    expect(genuine.json.nextStatus).toBe('ACCEPTED');
  });

  it('3 & 6. Bootstrap data filtering and user-scoped notifications', async () => {
    const dedupeArpan = `SEC_NOTIF_ARPAN:${Date.now()}`;
    const dedupeBhavika = `SEC_NOTIF_BHAVIKA:${Date.now()}`;
    createNotificationIdempotent(db, {
      dedupeKey: dedupeArpan,
      recipientId: 'emp-arpan',
      category: 'OVERDUE',
      title: 'Management Confidential Escalation',
      message: 'Private escalation for Arpan only.',
      alsoSimulateWhatsApp: false,
    });
    createNotificationIdempotent(db, {
      dedupeKey: dedupeBhavika,
      recipientId: 'emp-bhavika',
      category: 'UPCOMING_DEADLINE',
      title: 'Bhavika Reminder',
      message: 'Reminder for Bhavika only.',
      alsoSimulateWhatsApp: false,
    });
    const arpanNotifId = (
      db.prepare('SELECT id FROM notifications WHERE dedupe_key = ?').get(dedupeArpan) as { id: string }
    ).id;
    const bhavikaNotifId = (
      db.prepare('SELECT id FROM notifications WHERE dedupe_key = ?').get(dedupeBhavika) as { id: string }
    ).id;

    // Ensure CSV imports/bookings exist for org check
    const mgmtBoot = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    expect(mgmtBoot.status).toBe(200);
    const mgmtTasks = mgmtBoot.json.tasks as Array<Record<string, unknown>>;
    expect(mgmtTasks.length).toBeGreaterThan(2);

    // Supervisor (Sanjeev) accesses org operational data, but notifications remain scoped to him
    const supBoot = await apiReq('GET', '/api/bootstrap', 'emp-sanjeev');
    expect(supBoot.status).toBe(200);
    expect((supBoot.json.tasks as Array<Record<string, unknown>>).length).toBe(mgmtTasks.length);
    const supNotifs = supBoot.json.notifications as Array<Record<string, unknown>>;
    expect(supNotifs.every((n) => n.recipientId === 'emp-sanjeev')).toBe(true);

    // Employee (Bhavika) MUST ONLY receive tasks, attendance, reports, recurring instances, and notifications she owns
    const empBoot = await apiReq('GET', '/api/bootstrap', 'emp-bhavika');
    expect(empBoot.status).toBe(200);
    const empTasks = empBoot.json.tasks as Array<Record<string, unknown>>;
    expect(empTasks.length).toBeGreaterThan(0);
    expect(empTasks.length).toBeLessThan(mgmtTasks.length);
    expect(
      empTasks.every(
        (t) =>
          t.assigneeId === 'emp-bhavika' ||
          t.createdById === 'emp-bhavika' ||
          t.reviewerId === 'emp-bhavika'
      )
    ).toBe(true);

    const empAttendance = empBoot.json.attendance as Array<Record<string, unknown>>;
    expect(empAttendance.every((a) => a.employeeId === 'emp-bhavika')).toBe(true);

    const empReports = empBoot.json.dailyReports as Array<Record<string, unknown>>;
    expect(empReports.every((r) => r.employeeId === 'emp-bhavika')).toBe(true);

    const empNotifs = empBoot.json.notifications as Array<Record<string, unknown>>;
    expect(empNotifs.every((n) => n.recipientId === 'emp-bhavika')).toBe(true);
    expect(empNotifs.some((n) => n.id === arpanNotifId)).toBe(false);

    const empRec = empBoot.json.recurringInstances as Array<Record<string, unknown>>;
    expect(empRec.every((r) => r.employeeId === 'emp-bhavika')).toBe(true);

    // Bhavika should NOT receive Easy Hotel bookings, integration imports, or accounts entries
    expect((empBoot.json.easyHotelBookings as unknown[]).length).toBe(0);
    expect((empBoot.json.integrationImports as unknown[]).length).toBe(0);
    expect((empBoot.json.accountsEntries as unknown[]).length).toBe(0);

    // Requirement 6: Bhavika CANNOT mark Arpan's notification as read -> 403
    expect(
      (await apiReq('POST', `/api/notifications/${arpanNotifId}/read`, 'emp-bhavika', {})).status
    ).toBe(403);
    // Bhavika CAN mark her own notification as read -> 200
    expect(
      (await apiReq('POST', `/api/notifications/${bhavikaNotifId}/read`, 'emp-bhavika', {})).status
    ).toBe(200);
  });

  it('4. Recurring checklists: enforces assignment/ownership and does not overwrite assigned employee', async () => {
    const mgmtBoot = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    const instances = mgmtBoot.json.recurringInstances as Array<Record<string, unknown>>;
    const rr01 = instances.find((i) => i.templateCode === 'RR01')!;
    const oa01 = instances.find((i) => i.templateCode === 'OA01')!;
    const originalRr01Assignee = String(rr01.employeeId);
    const originalOa01Assignee = String(oa01.employeeId);

    // Unassigned employee (Bhavika) CANNOT submit Neha's RR01 or Admin's OA01 -> 403
    expect(
      (
        await apiReq('POST', `/api/recurring/rr01/${rr01.id}/submit`, 'emp-bhavika', {
          afterHoursCallsChecked: true,
          callCount: 1,
          callbackCount: 1,
          pendingCallbackCount: 0,
          callbackSummary: 'Unauthorized attempt.',
        })
      ).status
    ).toBe(403);

    expect(
      (
        await apiReq('POST', `/api/recurring/oa01/${oa01.id}/submit`, 'emp-bhavika', {
          attendanceChecked: true,
          previousDayReportsReviewed: true,
          reportingOutTimesChecked: true,
          exceptionsRecorded: 'Unauthorized attempt.',
        })
      ).status
    ).toBe(403);

    // Management (Arpan) submitting/updating on behalf must NOT silently replace original assignee_id
    expect(
      (
        await apiReq('POST', `/api/recurring/rr01/${rr01.id}/submit`, 'emp-arpan', {
          afterHoursCallsChecked: true,
          callCount: 2,
          callbackCount: 2,
          pendingCallbackCount: 0,
          callbackSummary: 'Management verified callbacks recorded.',
        })
      ).status
    ).toBe(200);

    const rrRow = db
      .prepare('SELECT assignee_id FROM recurring_task_instances WHERE id = ?')
      .get(String(rr01.id)) as { assignee_id: string };
    expect(rrRow.assignee_id).toBe(originalRr01Assignee);

    // Assigned OA01 owner (emp-admin-mgr) succeeds and assignee remains unchanged
    expect(
      (
        await apiReq('POST', `/api/recurring/oa01/${oa01.id}/submit`, originalOa01Assignee, {
          attendanceChecked: true,
          previousDayReportsReviewed: true,
          reportingOutTimesChecked: true,
          exceptionsRecorded: 'Reviewed by admin manager.',
        })
      ).status
    ).toBe(200);
  });

  it('5. Task comments: blocks employees from commenting on unrelated tasks', async () => {
    const createRes = await apiReq('POST', '/api/tasks', 'emp-arpan', {
      title: 'Check villa gate locks at River View',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-river-view',
      priority: 'MEDIUM',
      dueAt: '2026-12-23T12:00:00+05:30',
    });
    const taskId = String(createRes.json.taskId);

    // Alicia (not assignee, creator, or reviewer) -> 403
    expect(
      (
        await apiReq('POST', `/api/tasks/${taskId}/comments`, 'emp-alicia', {
          comment: 'Trying to comment on another employee task.',
        })
      ).status
    ).toBe(403);

    // Assignee (Bhavika) -> 201
    expect(
      (
        await apiReq('POST', `/api/tasks/${taskId}/comments`, 'emp-bhavika', {
          comment: 'Inspected main gate latch.',
        })
      ).status
    ).toBe(201);

    // Supervisor (Sanjeev) -> 201
    expect(
      (
        await apiReq('POST', `/api/tasks/${taskId}/comments`, 'emp-sanjeev', {
          comment: 'Supervisor follow-up logged.',
        })
      ).status
    ).toBe(201);
  });

  it('7. Scheduler and callbacks: restricts execution and callback updates to authorized roles', async () => {
    // Employees cannot run scheduler -> 403
    expect((await apiReq('POST', '/api/scheduler/run', 'emp-bhavika', {})).status).toBe(403);
    expect((await apiReq('POST', '/api/scheduler/run', 'emp-alicia', {})).status).toBe(403);

    // Management/Supervisor can run scheduler -> 200
    expect((await apiReq('POST', '/api/scheduler/run', 'emp-sanjeev', {})).status).toBe(200);

    // Import a MyOperator call linked to RR01 (assigned to emp-neha)
    const extCallId = `MO-SEC-${Date.now()}`;
    const csvText =
      'external_call_id,caller_number,call_time,call_status,duration_sec,property_hint,notes\n' +
      `${extCallId},+91-98111-00001,2026-12-10T22:15:00+05:30,MISSED,0,Edgewater Bungalows,After hours test`;
    const imp = await apiReq('POST', '/api/integrations/MYOPERATOR/import-csv', 'emp-arpan', {
      fileName: 'sec-test.csv',
      csvText,
    });
    expect(imp.status).toBe(201);
    expect((imp.json.result as { importedCount: number }).importedCount).toBe(1);
    const callRow = db
      .prepare('SELECT id, linked_rr01_id FROM myoperator_call_logs WHERE external_call_id = ?')
      .get(extCallId) as { id: string; linked_rr01_id: string | null };
    expect(callRow).toBeTruthy();

    // Unassigned employee (Bhavika) CANNOT toggle RR01 callback -> 403
    expect(
      (await apiReq('POST', `/api/recurring/calls/${callRow.id}/toggle-callback`, 'emp-bhavika', {})).status
    ).toBe(403);

    // Assigned RR01 owner (Neha) CAN toggle callback -> 200
    expect(
      (await apiReq('POST', `/api/recurring/calls/${callRow.id}/toggle-callback`, 'emp-neha', {})).status
    ).toBe(200);

    // Non-RR01 / unlinked call CANNOT be toggled by an employee (even Neha) -> 403, only Supervisor/Mgmt -> 200
    const unlinkedId = `call-unlinked-${Date.now()}`;
    db.prepare(
      `INSERT INTO myoperator_call_logs (
        id, external_call_id, caller_number, call_time, call_status, duration_sec,
        is_after_hours, property_hint, callback_completed, linked_rr01_id, created_at
      ) VALUES (?, ?, '+91-98000-99999', '2026-12-10T14:00:00+05:30', 'ANSWERED', 45, 0, 'Office-Wide', 0, NULL, datetime('now'))`
    ).run(unlinkedId, `EXT-UNLINKED-${Date.now()}`);
    expect(
      (await apiReq('POST', `/api/recurring/calls/${unlinkedId}/toggle-callback`, 'emp-neha', {})).status
    ).toBe(403);
    expect(
      (await apiReq('POST', `/api/recurring/calls/${unlinkedId}/toggle-callback`, 'emp-arpan', {})).status
    ).toBe(200);
  });

  it('8. Audit logs: records previous/next values for every editable task field and never overwrites history', async () => {
    const createRes = await apiReq('POST', '/api/tasks', 'emp-arpan', {
      title: 'Audit baseline inspection task',
      description: 'Original baseline description',
      assigneeId: 'emp-bhavika',
      departmentId: 'dept-fo',
      propertyId: 'prop-morii-sea',
      priority: 'LOW',
      dueAt: '2026-12-24T10:00:00+05:30',
      evidenceRequired: 'Baseline photo',
      isEvidenceMandatory: false,
      reviewerId: 'emp-arpan',
    });
    expect(createRes.status).toBe(201);
    const taskId = String(createRes.json.taskId);

    // Employee tries to tamper with priority/department via PATCH + revisedDueAt -> 403!
    expect(
      (
        await apiReq('PATCH', `/api/tasks/${taskId}`, 'emp-bhavika', {
          priority: 'URGENT',
          departmentId: 'dept-mkt',
          revisedDueAt: '2026-12-25T10:00:00+05:30',
          revisionReason: 'Tamper test',
        })
      ).status
    ).toBe(403);

    const auditCountBefore = (
      db.prepare("SELECT COUNT(*) as cnt FROM audit_logs WHERE entity_id = ?").get(taskId) as { cnt: number }
    ).cnt;

    // Supervisor/Management updates every editable field
    const patchRes = await apiReq('PATCH', `/api/tasks/${taskId}`, 'emp-arpan', {
      title: 'Audit updated inspection task',
      description: 'Updated comprehensive description',
      assigneeId: 'emp-alicia',
      departmentId: 'dept-mkt',
      propertyId: 'prop-edgewater',
      priority: 'URGENT',
      evidenceRequired: 'Signed PDF checklist',
      isEvidenceMandatory: true,
      reviewerId: 'emp-sanjeev',
      dependencies: 'Property manager key handover',
      additionalInstructions: 'Upload before 4 PM',
      revisedDueAt: '2026-12-26T16:00:00+05:30',
      revisionReason: 'Extended for guest departure',
    });
    expect(patchRes.status).toBe(200);

    const logs = db
      .prepare("SELECT action, details_json FROM audit_logs WHERE entity_id = ? ORDER BY created_at ASC")
      .all(taskId) as Array<{ action: string; details_json: string }>;
    // History grew monotonically (CREATE + REVISE_DEADLINE + REASSIGN_TASK), nothing overwritten
    expect(logs.length).toBeGreaterThanOrEqual(auditCountBefore + 2);

    const updateEntry = logs.find((l) => l.action === 'REASSIGN_TASK' || l.action === 'UPDATE_TASK');
    expect(updateEntry).toBeTruthy();
    const changes = (JSON.parse(updateEntry!.details_json) as { changes: Record<string, { previous: unknown; next: unknown }> }).changes;
    expect(changes.title).toEqual({ previous: 'Audit baseline inspection task', next: 'Audit updated inspection task' });
    expect(changes.departmentId).toEqual({ previous: 'dept-fo', next: 'dept-mkt' });
    expect(changes.evidenceRequired).toEqual({ previous: 'Baseline photo', next: 'Signed PDF checklist' });
    expect(changes.isEvidenceMandatory).toEqual({ previous: false, next: true });
    expect(changes.reviewerId).toEqual({ previous: 'emp-arpan', next: 'emp-sanjeev' });
    expect(changes.assigneeId).toEqual({ previous: 'emp-bhavika', next: 'emp-alicia' });
    expect(changes.propertyId).toEqual({ previous: 'prop-morii-sea', next: 'prop-edgewater' });
    expect(changes.priority).toEqual({ previous: 'LOW', next: 'URGENT' });
    expect(changes.dependencies).toEqual({ previous: null, next: 'Property manager key handover' });
    expect(changes.additionalInstructions).toEqual({ previous: null, next: 'Upload before 4 PM' });
  });

  it('9. File uploads: validates magic bytes / actual contents and blocks disguised executables cleanly', async () => {
    const createRes = await apiReq('POST', '/api/tasks', 'emp-arpan', {
      title: 'Evidence upload security verification',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-himalayan',
      priority: 'MEDIUM',
      dueAt: '2026-12-25T15:00:00+05:30',
    });
    const taskId = String(createRes.json.taskId);

    const initialUploadFiles = fs.readdirSync(uploadsDir).length;

    // 1. Disguised Windows PE/MZ executable named evil.jpg with image/jpeg MIME -> 400 + no leftover file
    const mzPayload = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const fdExe = new FormData();
    fdExe.append('file', new Blob([mzPayload], { type: 'image/jpeg' }), 'evil.jpg');
    expect((await apiReq('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fdExe)).status).toBe(400);

    // 2. Shell script (#!) disguised as proof.txt -> 400
    const fdScript = new FormData();
    fdScript.append('file', new Blob(['#!/bin/sh\nrm -rf /\n'], { type: 'text/plain' }), 'proof.txt');
    expect((await apiReq('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fdScript)).status).toBe(400);

    // 3. Disguised HTML/XSS payload saved as note.txt -> 400
    const fdHtml = new FormData();
    fdHtml.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/plain' }), 'note.txt');
    expect((await apiReq('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fdHtml)).status).toBe(400);

    // 4. Mismatched PNG bytes claiming .pdf extension -> 400
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const fdMismatch = new FormData();
    fdMismatch.append('file', new Blob([pngBytes], { type: 'application/pdf' }), 'fake.pdf');
    expect((await apiReq('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fdMismatch)).status).toBe(400);

    // Verify rejected files were cleaned up from uploadsDir!
    expect(fs.readdirSync(uploadsDir).length).toBe(initialUploadFiles);

    // 5. Genuine PNG with valid header + MIME succeeds -> 201
    const fdValidPng = new FormData();
    fdValidPng.append('file', new Blob([pngBytes], { type: 'image/png' }), 'room-ok.png');
    expect((await apiReq('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fdValidPng)).status).toBe(201);

    // 6. Genuine PDF with %PDF- header succeeds -> 201
    const fdValidPdf = new FormData();
    fdValidPdf.append('file', new Blob(['%PDF-1.4\n1 0 obj\n<<>>\nendobj\n'], { type: 'application/pdf' }), 'report.pdf');
    expect((await apiReq('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fdValidPdf)).status).toBe(201);
  });
});
