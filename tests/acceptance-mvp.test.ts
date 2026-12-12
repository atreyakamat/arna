import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';
import { seedDemoData } from '../server/db/seed';
import { createExpressApp } from '../server/app';
import { resolveAssignee, resolveDeadline } from '../server/services/taskExtractionService';
import { getIstDateString } from '../server/utils/time';

let tmpDir: string;
let dbPath: string;
let uploadsDir: string;
let appDb: ReturnType<typeof openSqliteConnection>;
let server: http.Server;
let baseUrl: string;
let config: AppConfig;

async function req(method: string, route: string, userId?: string, body?: unknown) {
  const headers: Record<string, string> = {};
  if (userId) headers['x-demo-user-id'] = userId;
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
    // non-json
  }
  return { status: res.status, json, text };
}

describe('MORII Local MVP Acceptance & Hardening Suite', () => {
  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morii-mvp-'));
    dbPath = path.join(tmpDir, 'morii-mvp.sqlite');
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
    runMigrations(appDb);
    seedDemoData(appDb, config);

    const app = createExpressApp(appDb, config);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    appDb.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('handles 20+ varied extraction instructions including poor grammar and mixed Hindi/English (Hinglish)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-11T09:00:00+05:30'));
    try {
    const cases: {
      text: string;
      expectedAssignee?: string | null;
      expectedProp?: string | null;
      expectDue?: boolean;
      expectClarification?: boolean;
      expectMandatoryEv?: boolean;
    }[] = [
      { text: 'Bhavika inspect all rooms Edgewater tomorrow 11 AM upload photos', expectedAssignee: 'emp-bhavika', expectedProp: 'prop-edgewater', expectDue: true, expectMandatoryEv: true },
      { text: 'Bhavika ko bolo Edgewater ke rooms kal subah 10 baje check kare aur photo bheje', expectedAssignee: 'emp-bhavika', expectedProp: 'prop-edgewater', expectDue: true, expectMandatoryEv: true },
      { text: 'Neha aaj shaam 5:30 baje tak missed calls check karo Office-Wide', expectedAssignee: 'emp-neha', expectedProp: 'prop-office', expectDue: true },
      { text: 'Alicia parso Instagram reel upload karna Himalayan View', expectedAssignee: 'emp-alicia', expectedProp: 'prop-himalayan', expectClarification: true },
      { text: 'sanjeev check water pump morii by the sea today by 6 PM', expectedAssignee: 'emp-sanjeev', expectedProp: 'prop-morii-sea', expectDue: true },
      { text: 'natasha linen vendor quote follow up River View tomorrow 3 PM send pdf', expectedAssignee: 'emp-natasha', expectedProp: 'prop-river-view', expectDue: true, expectMandatoryEv: true },
      { text: 'Gunja tally electricity bills at Office-Wide tomorrow at 11:30 AM', expectedAssignee: 'emp-gunja', expectedProp: 'prop-office', expectDue: true },
      { text: 'Surendra Q2 TDS compliance check at HQ by Friday 4 PM', expectedAssignee: 'emp-surendra', expectedProp: 'prop-office', expectDue: true },
      { text: "Bhaviak's room audit at Edgewater's bungalows tomorrow at 9:30 AM", expectedAssignee: 'emp-bhavika', expectedProp: 'prop-edgewater', expectDue: true },
      { text: 'Neha callback log verify before lunch Friday at Office-Wide', expectedAssignee: 'emp-neha', expectedProp: 'prop-office', expectClarification: true },
      { text: 'Alicia dopahar me post schedule kare Himalayan View', expectedAssignee: 'emp-alicia', expectedProp: 'prop-himalayan', expectClarification: true },
      { text: 'Sanjeev inspect rooftop tank at Morii by the Sea', expectedAssignee: 'emp-sanjeev', expectedProp: 'prop-morii-sea', expectClarification: true },
      { text: 'Assign Vikram to repair AC at River View tomorrow at 2 PM', expectedAssignee: null, expectedProp: 'prop-river-view', expectClarification: true },
      { text: 'Bhavika inspect Sunset Villa tomorrow at 4 PM', expectedAssignee: 'emp-bhavika', expectedProp: null, expectClarification: true },
      { text: 'Assign Accounts to audit petty cash today at 4 PM at Office-Wide', expectedAssignee: null, expectedProp: 'prop-office', expectClarification: true },
      { text: 'Ask Neha to confirm weekend villa pricing at Edgewater next Monday at 11 AM', expectedAssignee: 'emp-neha', expectedProp: 'prop-edgewater', expectDue: true },
      { text: 'Natasha urgent mattress replacement check River View today 5 PM video bhejo', expectedAssignee: 'emp-natasha', expectedProp: 'prop-river-view', expectDue: true, expectMandatoryEv: true },
      { text: 'Gunja check bank reconciliation at HQ tomorrow 12:15 PM', expectedAssignee: 'emp-gunja', expectedProp: 'prop-office', expectDue: true },
      { text: 'Sanjeev generator diesel check Himalayan View yesterday 4 PM', expectedAssignee: 'emp-sanjeev', expectedProp: 'prop-himalayan', expectClarification: true },
      { text: 'Bhavika pool deck chairs clean karo Morii by the Sea kal 8 baje subah', expectedAssignee: 'emp-bhavika', expectedProp: 'prop-morii-sea', expectDue: true },
    ];

    for (const c of cases) {
      const res = await req('POST', '/api/tasks/extract', 'emp-arpan', {
        text: c.text,
        inputMode: 'TEXT_INSTRUCTION',
      });
      expect(res.status).toBe(200);
      const ext = res.json.extraction as Record<string, unknown>;
      const draft = ext.draft as Record<string, unknown>;
      const val = ext.validation as Record<string, unknown>;

      if (c.expectedAssignee !== undefined) {
        expect(draft.assigneeId, `Case failed assignee: ${c.text}`).toBe(c.expectedAssignee);
      }
      if (c.expectedProp !== undefined) {
        expect(draft.propertyId, `Case failed property: ${c.text}`).toBe(c.expectedProp);
      }
      if (c.expectDue) {
        expect(draft.dueAt, `Case expected dueAt: ${c.text}`).toBeTruthy();
      }
      if (c.expectClarification) {
        expect(val.isReadyToConfirm, `Case expected clarification: ${c.text}`).toBe(false);
      }
      if (c.expectMandatoryEv) {
        expect(draft.isEvidenceMandatory, `Case expected mandatory evidence: ${c.text}`).toBe(true);
      }
    }
    } finally {
      vi.useRealTimers();
    }
  });

  it('handles duplicate employee names cleanly as AMBIGUOUS', () => {
    // Insert two employees sharing first name "Priya"
    appDb
      .prepare(
        `INSERT INTO users (id, name, role_id, department_id, role_title, is_active, created_at)
         VALUES ('emp-priya-1', 'Priya Sharma', 'role-emp', 'dept-fo', 'Front Desk', 1, '2026-12-10T00:00:00Z'),
                ('emp-priya-2', 'Priya Patel', 'role-emp', 'dept-res', 'Reservations', 1, '2026-12-10T00:00:00Z')`
      )
      .run();

    const res = resolveAssignee(appDb, 'Assign Priya to inspect Edgewater tomorrow at 11 AM');
    expect(res.status).toBe('AMBIGUOUS');
    expect(res.candidates.map((c) => c.name)).toContain('Priya Sharma');
    expect(res.candidates.map((c) => c.name)).toContain('Priya Patel');

    appDb.prepare("DELETE FROM users WHERE id IN ('emp-priya-1', 'emp-priya-2')").run();
  });

  it('handles month boundaries, leap years, past dates, and Asia/Kolkata IST conversion deterministically', () => {
    // Month & Year boundary: Dec 31, 2026 22:00 IST (16:30 UTC) -> tomorrow = Jan 1, 2027
    const dec31Night = new Date('2026-12-31T22:00:00+05:30');
    expect(getIstDateString(0, dec31Night)).toBe('2026-12-31');
    expect(getIstDateString(1, dec31Night)).toBe('2027-01-01');

    const decRes = resolveDeadline('tomorrow at 10 AM', null, dec31Night);
    expect(decRes.status).toBe('RESOLVED');
    expect(decRes.dueAt).toBe(new Date('2027-01-01T10:00:00+05:30').toISOString());

    // Leap year boundary: Feb 28, 2028 -> tomorrow = Feb 29, 2028
    const feb28Leap = new Date('2028-02-28T11:00:00+05:30');
    const leapRes = resolveDeadline('tomorrow at 9 AM', null, feb28Leap);
    expect(leapRes.status).toBe('RESOLVED');
    expect(leapRes.dueAt).toBe(new Date('2028-02-29T09:00:00+05:30').toISOString());

    // Weekend crossing: Saturday -> next Monday at 11 AM
    const sat = new Date('2026-12-12T10:00:00+05:30');
    const monRes = resolveDeadline('Next Monday at 11 AM', null, sat);
    expect(monRes.status).toBe('RESOLVED');
    expect(monRes.dueAt).toBe(new Date('2026-12-14T11:00:00+05:30').toISOString());

    // Past date rejection/clarification
    const nowRef = new Date('2026-12-11T10:00:00+05:30');
    const past1 = resolveDeadline('yesterday at 4 PM', null, nowRef);
    expect(past1.status).toBe('AMBIGUOUS');
    expect(past1.dueAt).toBeNull();
    expect(past1.reason).toContain('past');

    const past2 = resolveDeadline('2025-01-15 at 10 AM', null, nowRef);
    expect(past2.status).toBe('AMBIGUOUS');
    expect(past2.dueAt).toBeNull();
  });

  it('enforces security boundaries: unauthenticated requests, task ownership, restricted evidence access, and atomic rollback', async () => {
    // 1. Missing x-demo-user-id -> 401 (never defaults to Management!)
    expect((await req('GET', '/api/bootstrap')).status).toBe(401);
    expect((await req('POST', '/api/tasks', undefined, { title: 'Test' })).status).toBe(401);

    // 2. Create task assigned to Bhavika (MOR-xxx) and upload evidence
    const created = await req('POST', '/api/tasks', 'emp-arpan', {
      title: 'Security & evidence boundary check',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-edgewater',
      priority: 'MEDIUM',
      dueAt: '2026-12-20T12:00:00+05:30',
    });
    expect(created.status).toBe(201);
    const taskId = String(created.json.taskId);

    // Another employee (Alicia) CANNOT transition or upload evidence on Bhavika's task
    expect(
      (await req('POST', `/api/tasks/${taskId}/transition`, 'emp-alicia', { nextStatus: 'ACCEPTED' })).status
    ).toBe(403);

    const fdBad = new FormData();
    fdBad.append('file', new Blob(['hijack'], { type: 'text/plain' }), 'hijack.txt');
    expect((await req('POST', `/api/tasks/${taskId}/evidence`, 'emp-alicia', fdBad)).status).toBe(403);

    // Bhavika uploads evidence cleanly
    const fdOk = new FormData();
    fdOk.append('file', new Blob(['valid-proof'], { type: 'text/plain' }), 'valid.txt');
    const evRes = await req('POST', `/api/tasks/${taskId}/evidence`, 'emp-bhavika', fdOk);
    expect(evRes.status).toBe(201);
    const evId = String(evRes.json.evidenceId);

    // Alicia (unrelated employee) CANNOT download Bhavika's evidence file -> 403!
    expect((await req('GET', `/api/evidence/${evId}/file`, 'emp-alicia')).status).toBe(403);
    // Bhavika (assignee) & Arpan (Management/Creator) CAN download it -> 200!
    expect((await req('GET', `/api/evidence/${evId}/file`, 'emp-bhavika')).status).toBe(200);
    expect((await req('GET', `/api/evidence/${evId}/file`, 'emp-arpan')).status).toBe(200);

    // Employee cannot reset demo data, run simulation, import CSV, or correct attendance
    expect((await req('POST', '/api/demo/reset', 'emp-bhavika', {})).status).toBe(403);
    expect((await req('POST', '/api/simulation/run', 'emp-bhavika', {})).status).toBe(403);

    // Atomic rollback on invalid confirm-draft: zero orphan rows created
    const beforeTasks = (appDb.prepare('SELECT COUNT(*) as c FROM tasks').get() as { c: number }).c;
    const beforeIntakes = (appDb.prepare('SELECT COUNT(*) as c FROM task_intake_records').get() as { c: number }).c;
    const badConfirm = await req('POST', '/api/tasks/confirm-draft', 'emp-arpan', {
      title: 'Should rollback cleanly',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-does-not-exist',
      dueAt: '2026-12-20T12:00:00+05:30',
      inputMode: 'TEXT_INSTRUCTION',
      originalText: 'Rollback test',
    });
    expect(badConfirm.status).toBe(400);
    expect((appDb.prepare('SELECT COUNT(*) as c FROM tasks').get() as { c: number }).c).toBe(beforeTasks);
    expect((appDb.prepare('SELECT COUNT(*) as c FROM task_intake_records').get() as { c: number }).c).toBe(beforeIntakes);
  });

  it('preserves immutable audit & history on task reassignment and field edits', async () => {
    const created = await req('POST', '/api/tasks', 'emp-arpan', {
      title: 'Original Audit Title',
      assigneeId: 'emp-bhavika',
      propertyId: 'prop-edgewater',
      priority: 'LOW',
      dueAt: '2026-12-21T10:00:00+05:30',
    });
    const taskId = String(created.json.taskId);

    // Reassign to Sanjeev and edit title & priority
    const editRes = await req('PATCH', `/api/tasks/${taskId}`, 'emp-arpan', {
      title: 'Updated Audit Title',
      assigneeId: 'emp-sanjeev',
      priority: 'HIGH',
    });
    expect(editRes.status).toBe(200);

    const boot = await req('GET', '/api/bootstrap', 'emp-arpan');
    const task = (boot.json.tasks as Record<string, unknown>[]).find((t) => t.id === taskId)!;
    const history = task.history as { reason: string }[];
    expect(history.some((h) => h.reason.includes('Reassigned from emp-bhavika to emp-sanjeev'))).toBe(true);

    const auditLogs = boot.json.auditLogs as { action: string; entityId: string; details: Record<string, unknown> }[];
    const reassignAudit = auditLogs.find((a) => a.entityId === taskId && a.action === 'REASSIGN_TASK');
    expect(reassignAudit).toBeTruthy();
    const changes = reassignAudit!.details.changes as Record<string, { previous: unknown; next: unknown }>;
    expect(changes.assigneeId).toEqual({ previous: 'emp-bhavika', next: 'emp-sanjeev' });
    expect(changes.title).toEqual({ previous: 'Original Audit Title', next: 'Updated Audit Title' });
  });
});
