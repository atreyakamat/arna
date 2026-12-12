import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';
import { isDatabaseEmpty, seedDemoData } from '../server/db/seed';
import { createExpressApp } from '../server/app';
import { ensureDailyRecurringInstances } from '../server/services/recurringService';
import { runSchedulerSweep } from '../server/services/schedulerService';

let tmpDir: string;
let dbPath: string;
let uploadsDir: string;
let server: http.Server;
let baseUrl: string;
let config: AppConfig;
let appDb: ReturnType<typeof openSqliteConnection>;

async function apiReq(
  method: string,
  route: string,
  userId: string,
  body?: unknown
): Promise<{ status: number; json: Record<string, unknown>; text: string }> {
  const headers: Record<string, string> = { 'x-demo-user-id': userId };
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
    // plain text / csv
  }
  return { status: res.status, json, text };
}

describe('MORII Operations SQLite + Express API Acceptance Tests', () => {
  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morii-test-'));
    dbPath = path.join(tmpDir, 'morii-test.sqlite');
    uploadsDir = path.join(tmpDir, 'uploads');
    config = {
      port: 0,
      nodeEnv: 'test',
      databasePath: dbPath,
      uploadsDir,
      maxUploadBytes: 5 * 1024 * 1024,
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

    appDb = openSqliteConnection(dbPath);
    const applied = runMigrations(appDb);
    expect(applied).toContain('001_initial_schema.sql');
    expect(applied).toContain('002_operational_records.sql');
    expect(isDatabaseEmpty(appDb)).toBe(true);
    seedDemoData(appDb, config);
    expect(isDatabaseEmpty(appDb)).toBe(false);

    const app = createExpressApp(appDb, config);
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
    appDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists data across DB connection reopen without overwriting existing records', () => {
    const reopened = openSqliteConnection(dbPath);
    runMigrations(reopened);
    expect(isDatabaseEmpty(reopened)).toBe(false);
    const count = (reopened.prepare('SELECT COUNT(*) as cnt FROM tasks').get() as { cnt: number }).cnt;
    expect(count).toBeGreaterThanOrEqual(8);
    reopened.close();
  });

  it('supports task creation, duplicate guard, lifecycle transitions, evidence upload, verification, self-verify block, reopen, and deadline preservation', async () => {
    const origDue = '2026-12-20T11:30:00.000Z';
    const revisedDue = '2026-12-22T11:30:00.000Z';

    // 3. Create task as Arpan (Management) for Bhavika
    const createRes = await apiReq('POST', '/api/tasks', 'emp-arpan', {
      title: 'Verify emergency lighting backup in cottages',
      description: 'Test battery runtime across cottages 1-4.',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-edgewater',
      priority: 'HIGH',
      dueAt: origDue,
      evidenceRequired: 'Photo or log',
      isEvidenceMandatory: true,
    });
    expect(createRes.status).toBe(201);
    const taskId = String(createRes.json.taskId);

    // Duplicate task guard
    const dupRes = await apiReq('POST', '/api/tasks', 'emp-arpan', {
      title: 'Verify emergency lighting backup in cottages',
      description: 'Dup',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-edgewater',
      priority: 'HIGH',
      dueAt: origDue,
    });
    expect(dupRes.status).toBe(409);

    // 11. Revise deadline and confirm original_due_at stays preserved
    const missingReasonRes = await apiReq('PATCH', `/api/tasks/${taskId}`, 'emp-arpan', {
      revisedDueAt: revisedDue,
    });
    expect(missingReasonRes.status).toBe(400);

    const reviseRes = await apiReq('PATCH', `/api/tasks/${taskId}`, 'emp-arpan', {
      revisedDueAt: revisedDue,
      revisionReason: 'Electrician scheduled for Monday morning',
    });
    expect(reviseRes.status).toBe(200);

    // 4 & 5. Employee accepts, starts, and comments
    expect((await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', { nextStatus: 'ACCEPTED' })).status).toBe(200);
    expect((await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', { nextStatus: 'IN_PROGRESS' })).status).toBe(200);
    expect((await apiReq('POST', `/api/tasks/${taskId}/comments`, 'emp-bhavika', { comment: 'Testing cottage 2 inverter.' })).status).toBe(201);

    // 6. Employee blocks task (requires reason) then resumes
    expect((await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', { nextStatus: 'BLOCKED', reason: '' })).status).toBe(400);
    expect((await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', { nextStatus: 'BLOCKED', reason: 'Waiting for spare fuse' })).status).toBe(200);
    expect((await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', { nextStatus: 'IN_PROGRESS' })).status).toBe(200);

    // Mandatory evidence enforced before submission
    const submitNoEv = await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', {
      nextStatus: 'SUBMITTED',
      completionNotes: 'Tried submitting without evidence.',
    });
    expect(submitNoEv.status).toBe(400);

    // 7. Upload real file via Multer
    const fd = new FormData();
    fd.append('file', new Blob(['demo-proof-content'], { type: 'text/plain' }), 'inverter-check.txt');
    fd.append('summary', 'Backup battery test log');
    const uploadRes = await apiReq('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fd);
    expect(uploadRes.status).toBe(201);
    const evId = String(uploadRes.json.evidenceId);

    // Restricted evidence retrieval works with demo user header
    const fileRes = await fetch(`${baseUrl}/api/evidence/${evId}/file`, {
      headers: { 'x-demo-user-id': 'emp-arpan' },
    });
    expect(fileRes.status).toBe(200);
    expect(await fileRes.text()).toBe('demo-proof-content');

    // Submit task with completion notes
    expect(
      (
        await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', {
          nextStatus: 'SUBMITTED',
          completionNotes: 'All 4 cottage emergency lights tested and passing.',
        })
      ).status
    ).toBe(200);

    // 9. Employee cannot verify their own task
    const selfVerify = await apiReq('POST', `/api/tasks/${taskId}/verify`, 'emp-bhavika', {
      decision: 'APPROVED',
      comments: 'Trying self approval',
    });
    expect(selfVerify.status).toBe(403);

    // 10. Supervisor reopens task with mandatory comments
    const reopenMissingComment = await apiReq('POST', `/api/tasks/${taskId}/verify`, 'emp-sanjeev', {
      decision: 'REOPENED',
      comments: '',
    });
    expect(reopenMissingComment.status).toBe(400);

    expect(
      (
        await apiReq('POST', `/api/tasks/${taskId}/verify`, 'emp-sanjeev', {
          decision: 'REOPENED',
          comments: 'Please include voltage reading for cottage 4.',
        })
      ).status
    ).toBe(200);

    // Resubmit & verify
    expect(
      (
        await apiReq('POST', `/api/tasks/${taskId}/transition`, 'emp-bhavika', {
          nextStatus: 'SUBMITTED',
          completionNotes: 'Cottage 4 reading 12.8V verified and attached.',
        })
      ).status
    ).toBe(200);

    // 8. Authorized supervisor verifies
    expect(
      (
        await apiReq('POST', `/api/tasks/${taskId}/verify`, 'emp-arpan', {
          decision: 'APPROVED',
          comments: 'Voltage readings verified.',
        })
      ).status
    ).toBe(200);

    const boot = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    const tasks = boot.json.tasks as Record<string, unknown>[];
    const verifiedTask = tasks.find((t) => t.id === taskId)!;
    expect(verifiedTask.status).toBe('VERIFIED');
    expect(verifiedTask.originalDueAt).toBe(origDue);
    expect(verifiedTask.revisedDueAt).toBe(revisedDue);
    expect(verifiedTask.revisionReason).toBe('Electrician scheduled for Monday morning');
    expect(verifiedTask.acceptedAt).toBeTruthy();
    expect(verifiedTask.submittedAt).toBeTruthy();
    expect(verifiedTask.verifiedAt).toBeTruthy();
  });

  it('enforces attendance timestamps, audited corrections, daily reports, and role restrictions', async () => {
    // 12. Check in, check out, and audited correction
    expect((await apiReq('POST', '/api/attendance/check-in', 'emp-surendra', { propertyId: 'prop-office' })).status).toBe(201);
    expect((await apiReq('POST', '/api/attendance/check-out', 'emp-surendra', {})).status).toBe(200);

    const boot1 = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    const att = (boot1.json.attendance as Record<string, unknown>[]).find(
      (a) => a.employeeId === 'emp-surendra'
    )!;

    // Silent correction without reason rejected
    const badCorr = await apiReq('POST', `/api/attendance/${att.id}/correct`, 'emp-arpan', {
      field: 'checkInAt',
      newTimestampIso: new Date().toISOString(),
      reason: 'ok',
    });
    expect(badCorr.status).toBe(400);

    expect(
      (
        await apiReq('POST', `/api/attendance/${att.id}/correct`, 'emp-arpan', {
          field: 'checkInAt',
          newTimestampIso: '2026-12-10T03:45:00.000Z',
          reason: 'Logged late due to site inspection at gate',
        })
      ).status
    ).toBe(200);

    // 13. Daily report submission & admin review toggle
    expect(
      (
        await apiReq('POST', '/api/reports/daily', 'emp-surendra', {
          completedTaskIds: [],
          pendingTaskIds: ['MOR-106'],
          blockers: 'None',
          workSummary: 'Compiled Q2 TDS filings for review.',
        })
      ).status
    ).toBe(201);

    // 22. Role-based access checks: employee cannot export CSV or add employees
    expect((await apiReq('GET', '/api/export/tasks.csv', 'emp-bhavika')).status).toBe(403);
    expect(
      (
        await apiReq('POST', '/api/employees', 'emp-bhavika', {
          name: 'Unauthorized',
          departmentName: 'Ops',
          roleTitle: 'Staff',
          privilege: 'EMPLOYEE',
        })
      ).status
    ).toBe(403);

    // 24. Management CSV exports succeed
    const tasksCsv = await apiReq('GET', '/api/export/tasks.csv', 'emp-arpan');
    expect(tasksCsv.status).toBe(200);
    expect(tasksCsv.text).toContain('original_due_at');

    const attCsv = await apiReq('GET', '/api/export/attendance.csv', 'emp-arpan');
    expect(attCsv.status).toBe(200);
    expect(attCsv.text).toContain('attendance_date');
  });

  it('handles RR01, OA01, duplicate recurring prevention, CSV imports, validation errors, notifications, and audit logs', async () => {
    // 16. Duplicate recurring prevention
    const db = openSqliteConnection(dbPath);
    const first = ensureDailyRecurringInstances(db, '2026-12-10');
    expect(Array.isArray(first.createdIds)).toBe(true);
    const second = ensureDailyRecurringInstances(db, '2026-12-10');
    expect(second.createdIds.length).toBe(0);

    // 21. Scheduler deduplication
    const sweep1 = runSchedulerSweep(db);
    const sweep2 = runSchedulerSweep(db);
    expect(sweep2.notificationsCreated).toBe(0);
    expect(sweep1.dateIst).toBeTruthy();
    db.close();

    // 17 & 18. MyOperator CSV import + duplicate prevention
    const moCsv = fs.readFileSync(path.resolve(process.cwd(), 'samples/myoperator-sample.csv'), 'utf8');
    const imp1 = await apiReq('POST', '/api/integrations/MYOPERATOR/import-csv', 'emp-arpan', {
      fileName: 'myoperator-sample.csv',
      csvText: moCsv,
    });
    expect(imp1.status).toBe(201);
    const r1 = imp1.json.result as Record<string, unknown>;
    expect(r1.importedCount).toBe(5);
    expect(r1.duplicateCount).toBe(0);

    const imp2 = await apiReq('POST', '/api/integrations/MYOPERATOR/import-csv', 'emp-arpan', {
      fileName: 'myoperator-sample.csv',
      csvText: moCsv,
    });
    expect((imp2.json.result as Record<string, unknown>).importedCount).toBe(0);
    expect((imp2.json.result as Record<string, unknown>).duplicateCount).toBe(5);

    // 19. Easy Hotel CSV import
    const ehCsv = fs.readFileSync(path.resolve(process.cwd(), 'samples/easy-hotel-sample.csv'), 'utf8');
    const ehImp = await apiReq('POST', '/api/integrations/EASY_HOTEL/import-csv', 'emp-arpan', {
      fileName: 'easy-hotel-sample.csv',
      csvText: ehCsv,
    });
    expect(ehImp.status).toBe(201);
    expect((ehImp.json.result as Record<string, unknown>).importedCount).toBe(5);

    // 20. Invalid CSV validation & error report download
    const badCsv = `external_call_id,caller_number,call_time,call_status,duration_sec\n,123,not-a-date,BAD,-5`;
    const badImp = await apiReq('POST', '/api/integrations/MYOPERATOR/import-csv', 'emp-arpan', {
      fileName: 'bad.csv',
      csvText: badCsv,
    });
    expect(badImp.status).toBe(201);
    const badResult = badImp.json.result as Record<string, unknown>;
    expect(badResult.rejectedCount).toBe(1);
    const errCsv = await apiReq('GET', `/api/integrations/imports/${badResult.importId}/errors.csv`, 'emp-arpan');
    expect(errCsv.status).toBe(200);
    expect(errCsv.text).toContain('rowNumber,field,message');

    // 14 & 15. RR01 & OA01 submission + verification
    const boot = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    const instances = boot.json.recurringInstances as Record<string, unknown>[];
    const rr01 = instances.find((i) => i.templateCode === 'RR01')!;
    const oa01 = instances.find((i) => i.templateCode === 'OA01')!;

    expect(
      (
        await apiReq('POST', `/api/recurring/rr01/${rr01.id}/submit`, 'emp-neha', {
          afterHoursCallsChecked: true,
          callCount: 3,
          callbackCount: 2,
          pendingCallbackCount: 1,
          callbackSummary: 'Called back 2 after-hours guests; 1 pending.',
          unresolvedCallers: 'MO-9004',
        })
      ).status
    ).toBe(200);

    expect(
      (
        await apiReq('POST', `/api/recurring/oa01/${oa01.id}/submit`, 'emp-admin-mgr', {
          attendanceChecked: true,
          previousDayReportsReviewed: true,
          reportingOutTimesChecked: true,
          exceptionsRecorded: 'Alicia missing checkout yesterday.',
        })
      ).status
    ).toBe(200);

    expect(
      (
        await apiReq('POST', `/api/recurring/${rr01.id}/verify`, 'emp-arpan', {
          decision: 'APPROVED',
          comments: 'RR01 verified.',
        })
      ).status
    ).toBe(200);

    // 23. Audit logs generated
    const finalBoot = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    expect((finalBoot.json.auditLogs as unknown[]).length).toBeGreaterThan(5);
  });

  it('supports AI-assisted task creation (text, voice, ambiguous names, unknown properties, missing deadlines, non-auto-save, and intake audit)', async () => {
    // Employee role blocked from AI extraction or task creation
    const empExtract = await apiReq('POST', '/api/tasks/extract', 'emp-bhavika', {
      text: 'Bhavika, inspect rooms at Edgewater Bungalows tomorrow before 11 AM.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(empExtract.status).toBe(403);

    const beforeBoot = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    const initialCount = (beforeBoot.json.tasks as unknown[]).length;

    // Scenario 1: Neha + 10 AM tomorrow
    const s1 = await apiReq('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Assign Neha to call all missed after-hours enquiries by 10 AM tomorrow.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(s1.status).toBe(200);
    const ext1 = s1.json.extraction as Record<string, unknown>;
    const draft1 = ext1.draft as Record<string, unknown>;
    expect(draft1.assigneeId).toBe('emp-neha');
    expect(draft1.dueAt).toBeTruthy();

    // Ensure extract does NOT save a task before explicit confirmation!
    const midBoot = await apiReq('GET', '/api/bootstrap', 'emp-arpan');
    expect((midBoot.json.tasks as unknown[]).length).toBe(initialCount);

    // Scenario 2: Bhavika + Edgewater + today (time unspecified -> ambiguous deadline)
    const s2 = await apiReq('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika should inspect the Edgewater property today.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(s2.status).toBe(200);
    const ext2 = s2.json.extraction as Record<string, unknown>;
    expect((ext2.draft as Record<string, unknown>).assigneeId).toBe('emp-bhavika');
    expect((ext2.draft as Record<string, unknown>).propertyId).toBe('prop-edgewater');
    expect(((ext2.resolutions as Record<string, unknown>).deadline as Record<string, unknown>).status).toBe('AMBIGUOUS');

    // Scenario 3: Alicia + by Friday (no time -> ambiguous deadline, reviewer unassigned)
    const s3 = await apiReq('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Ask Alicia to prepare the Instagram campaign by Friday.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(s3.status).toBe(200);
    const ext3 = s3.json.extraction as Record<string, unknown>;
    expect((ext3.draft as Record<string, unknown>).assigneeId).toBe('emp-alicia');
    expect((ext3.draft as Record<string, unknown>).reviewerId).toBeNull();
    expect(((ext3.resolutions as Record<string, unknown>).deadline as Record<string, unknown>).status).toBe('AMBIGUOUS');

    // Scenario 4 & 5: Voice transcribe + recording with NO deadline -> highlights missing deadline
    const tr = await apiReq('POST', '/api/tasks/transcribe', 'emp-arpan', {
      browserTranscript: 'Bhavika check lobby floral display at Edgewater Bungalows',
      durationSec: 4,
    });
    expect(tr.status).toBe(200);
    expect(tr.json.transcript).toBe('Bhavika check lobby floral display at Edgewater Bungalows');

    const s5 = await apiReq('POST', '/api/tasks/extract', 'emp-arpan', {
      text: String(tr.json.transcript),
      inputMode: 'VOICE_INSTRUCTION',
      rawTranscript: String(tr.json.transcript),
      audioDurationSec: 4,
    });
    expect(s5.status).toBe(200);
    const val5 = (s5.json.extraction as Record<string, unknown>).validation as Record<string, unknown>;
    expect(val5.isReadyToConfirm).toBe(false);
    expect(val5.missingFields as string[]).toContain('dueAt');

    // Scenario 6: Ambiguous employee mention ("Accounts" matches Gunja, Surendra, Admin Lead)
    const s6 = await apiReq('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Assign Accounts to audit vendor invoices tomorrow at 4 PM at Office-Wide.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(s6.status).toBe(200);
    const res6 = ((s6.json.extraction as Record<string, unknown>).resolutions as Record<string, unknown>)
      .assignee as Record<string, unknown>;
    expect(res6.status).toBe('AMBIGUOUS');
    expect((res6.candidates as unknown[]).length).toBeGreaterThan(1);

    // Scenario 7: Unknown property ("at Sunset Villa" — must NOT invent a property)
    const s7 = await apiReq('POST', '/api/tasks/extract', 'emp-arpan', {
      text: 'Bhavika, inspect pool heater at Sunset Villa tomorrow at 4 PM.',
      inputMode: 'TEXT_INSTRUCTION',
    });
    expect(s7.status).toBe(200);
    const prop7 = ((s7.json.extraction as Record<string, unknown>).resolutions as Record<string, unknown>)
      .property as Record<string, unknown>;
    expect(prop7.status).toBe('UNKNOWN');
    expect(prop7.mentionedProperty).toBe('Sunset Villa');
    expect((s7.json.extraction as Record<string, unknown>).draft).toMatchObject({ propertyId: null });

    // Confirm Bhavika room inspection draft with explicit confirmation -> persists + intake audit stored
    const fullInstr =
      'Bhavika, inspect all rooms at Edgewater Bungalows tomorrow before 11 AM and upload photographs of maintenance issues.';
    const extFull = await apiReq('POST', '/api/tasks/extract', 'emp-arpan', {
      text: fullInstr,
      inputMode: 'TEXT_INSTRUCTION',
    });
    const fullDraft = (extFull.json.extraction as Record<string, unknown>).draft as Record<string, unknown>;
    expect(fullDraft.assigneeId).toBe('emp-bhavika');
    expect(fullDraft.propertyId).toBe('prop-edgewater');
    expect(fullDraft.isEvidenceMandatory).toBe(true);

    const confirmRes = await apiReq('POST', '/api/tasks/confirm-draft', 'emp-arpan', {
      ...fullDraft,
      inputMode: 'TEXT_INSTRUCTION',
      originalText: fullInstr,
      extractedJson: fullDraft,
      aiProvider: 'local-rules',
      aiModel: 'deterministic-rules-v1',
    });
    expect(confirmRes.status).toBe(201);
    const createdId = String(confirmRes.json.taskId);

    const afterBoot = await apiReq('GET', '/api/bootstrap', 'emp-bhavika');
    const createdTask = (afterBoot.json.tasks as Record<string, unknown>[]).find(
      (t) => t.id === createdId
    )!;
    expect(createdTask).toBeTruthy();
    expect(createdTask.originalInstruction).toBe(fullInstr);
    expect(createdTask.inputMode).toBe('TEXT_INSTRUCTION');
    expect((createdTask.intakeRecord as Record<string, unknown>).originalText).toBe(fullInstr);
  });
});
