import Database from 'better-sqlite3';
import { AppConfig } from '../config';
import { getIstDateString, istDateTimeUtcIso, nowUtcIso } from '../utils/time';

export function isDatabaseEmpty(db: Database.Database): boolean {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  return row.cnt === 0;
}

export function seedDemoData(db: Database.Database, config?: Partial<AppConfig>): void {
  const now = nowUtcIso();
  const todayIst = getIstDateString(0);
  const yesterdayIst = getIstDateString(-1);

  const tx = db.transaction(() => {
    // 1. Roles
    const insertRole = db.prepare(
      'INSERT OR IGNORE INTO roles (id, code, name, description) VALUES (?, ?, ?, ?)'
    );
    insertRole.run('role-mgmt', 'MANAGEMENT', 'Management', 'Full oversight, task assignment, CSV export, and verification');
    insertRole.run('role-sup', 'SUPERVISOR', 'Supervisor', 'Team oversight, task verification, and exception review');
    insertRole.run('role-emp', 'EMPLOYEE', 'Employee', 'Task execution, evidence upload, attendance, and daily reports');

    // 2. Departments
    const departments = [
      ['dept-mgmt', 'Management', 'Executive oversight & approvals'],
      ['dept-res', 'Reservations & Revenue', 'Guest inquiries, OTA parity & RR01 callbacks'],
      ['dept-fo', 'Front Office & Operations', 'Guest reception, housekeeping coordination & property ops'],
      ['dept-mkt', 'Marketing & PR', 'Brand communications & campaigns'],
      ['dept-fin', 'Accounts & Finance', 'Billing reconciliation & finance records'],
      ['dept-prop', 'Property Operations', 'Engineering, maintenance & property readiness'],
      ['dept-proc', 'Procurement & Interiors', 'Vendors, linens & interior supplies'],
      ['dept-comp', 'Accounts & Compliance', 'Tax & statutory filings'],
      ['dept-admin', 'Accounts & Administration', 'Daily attendance & OA01 report review'],
    ];
    const insertDept = db.prepare(
      'INSERT OR IGNORE INTO departments (id, name, description) VALUES (?, ?, ?)'
    );
    for (const d of departments) insertDept.run(...d);

    // 3. Properties
    const properties = [
      ['prop-morii-sea', 'Morii by the Sea', 'MBS', 'Coastal Property', 0],
      ['prop-edgewater', 'Edgewater Bungalows', 'EWB', 'Waterfront Villas', 0],
      ['prop-river-view', 'River View', 'RVW', 'Riverside Retreat', 0],
      ['prop-himalayan', 'Himalayan View', 'HMV', 'Hillside Property', 0],
      ['prop-office', 'Office-Wide', 'HQ', 'Central Operations', 1],
    ];
    const insertProp = db.prepare(
      'INSERT OR IGNORE INTO properties (id, name, code, location_label, is_office_wide) VALUES (?, ?, ?, ?, ?)'
    );
    for (const p of properties) insertProp.run(...p);

    // 4. Users (Editable historical demo role mappings — NO default passwords)
    const users = [
      ['emp-arpan', 'Arpan', 'arpan', 'arpan@morii.local', 'role-mgmt', 'dept-mgmt', 'Business Head', 0, 'Historical mapping (DEMO DATA) — Reviewer & Approver'],
      ['emp-neha', 'Neha', 'neha', 'neha@morii.local', 'role-emp', 'dept-res', 'Reservations & Revenue', 0, 'Historical mapping (DEMO DATA) — Handles RR01 callbacks'],
      ['emp-bhavika', 'Bhavika', 'bhavika', 'bhavika@morii.local', 'role-emp', 'dept-fo', 'Front Office & Operations', 0, 'Historical mapping (DEMO DATA)'],
      ['emp-alicia', 'Alicia', 'alicia', 'alicia@morii.local', 'role-emp', 'dept-mkt', 'Marketing & PR', 0, 'Historical mapping (DEMO DATA)'],
      ['emp-gunja', 'Gunja', 'gunja', 'gunja@morii.local', 'role-emp', 'dept-fin', 'Accounts & Finance', 0, 'Historical mapping (DEMO DATA)'],
      ['emp-sanjeev', 'Sanjeev', 'sanjeev', 'sanjeev@morii.local', 'role-sup', 'dept-prop', 'Property Manager', 0, 'Historical mapping (DEMO DATA) — Property Supervisor & Reviewer'],
      ['emp-natasha', 'Natasha', 'natasha', 'natasha@morii.local', 'role-emp', 'dept-proc', 'Procurement & Interiors', 0, 'Historical mapping (DEMO DATA)'],
      ['emp-surendra', 'Surendra', 'surendra', 'surendra@morii.local', 'role-emp', 'dept-comp', 'External Accounts & Compliance', 0, 'Historical mapping (DEMO DATA)'],
      ['emp-admin-mgr', 'Admin Lead (Editable Demo)', 'admin-mgr', 'admin-mgr@morii.local', 'role-sup', 'dept-admin', 'Senior Accounts & Administration Manager', 1, 'Editable demo placeholder — Handles OA01 administration review'],
    ];
    const insertUser = db.prepare(
      'INSERT OR IGNORE INTO users (id, name, username, email, role_id, department_id, role_title, is_demo_placeholder, is_active, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)'
    );
    for (const u of users) insertUser.run(u[0], u[1], u[2], u[3], u[4], u[5], u[6], u[7], u[8], now);

    // 5. Tasks
    const insertTask = db.prepare(`
      INSERT OR IGNORE INTO tasks (
        id, title, description, assignee_id, created_by_id, department_id, property_id,
        priority, status, original_due_at, revised_due_at, revision_reason, revised_by_id, revised_at,
        reviewer_id, evidence_required, is_evidence_mandatory, blocker_reason, completion_notes,
        verification_status, verification_comments, source_channel, is_demo_record,
        created_at, accepted_at, submitted_at, verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `);

    insertTask.run(
      'MOR-101',
      'Inspect monsoon waterproofing on sea-facing decks',
      'Check timber deck sealant, drainage scuppers, and outdoor lighting junction boxes across cottages 1-6.',
      'emp-sanjeev',
      'emp-arpan',
      'dept-prop',
      'prop-morii-sea',
      'HIGH',
      'IN_PROGRESS',
      istDateTimeUtcIso(-1, 17, 0),
      null,
      null,
      null,
      null,
      null,
      'Photo set of drainage outlets',
      1,
      null,
      null,
      'NOT_SUBMITTED',
      null,
      'WEB',
      istDateTimeUtcIso(-3, 10, 0),
      istDateTimeUtcIso(-3, 10, 30),
      null,
      null
    );

    insertTask.run(
      'MOR-102',
      'Replace linen inventory count & verify vendor quote',
      'Reconcile damaged bath towels at River View and confirm replacement batch pricing with approved vendor.',
      'emp-natasha',
      'emp-arpan',
      'dept-proc',
      'prop-river-view',
      'MEDIUM',
      'BLOCKED',
      istDateTimeUtcIso(1, 18, 0),
      null,
      null,
      null,
      null,
      null,
      'Signed vendor quote PDF',
      1,
      'Awaiting revised GST quotation from supplier before purchase order sign-off.',
      null,
      'NOT_SUBMITTED',
      null,
      'WEB',
      istDateTimeUtcIso(-2, 11, 30),
      istDateTimeUtcIso(-2, 12, 0),
      null,
      null
    );

    insertTask.run(
      'MOR-103',
      'Deep clean reception lounge & update welcome desk checklist',
      'Complete deep sanitization of reception glass, refresh welcome tea station, and upload front-desk readiness check.',
      'emp-bhavika',
      'emp-sanjeev',
      'dept-fo',
      'prop-edgewater',
      'HIGH',
      'SUBMITTED',
      istDateTimeUtcIso(0, 18, 0),
      null,
      null,
      null,
      null,
      'emp-sanjeev',
      'Photo of reception desk',
      1,
      null,
      'Reception glass cleaned, welcome desk checklist updated, and tea counter restocked for weekend arrivals.',
      'PENDING',
      null,
      'WEB',
      istDateTimeUtcIso(-1, 9, 15),
      istDateTimeUtcIso(-1, 9, 30),
      istDateTimeUtcIso(0, 10, 40),
      null
    );

    insertTask.run(
      'MOR-104',
      'Publish weekend monsoon getaway reel & stories',
      'Schedule Instagram reel featuring Himalayan View misty deck and cross-check property booking link.',
      'emp-alicia',
      'emp-arpan',
      'dept-mkt',
      'prop-himalayan',
      'MEDIUM',
      'ACCEPTED',
      istDateTimeUtcIso(0, 19, 0),
      null,
      null,
      null,
      null,
      null,
      'Post URL / screenshot',
      0,
      null,
      null,
      'NOT_SUBMITTED',
      null,
      'WEB',
      istDateTimeUtcIso(-2, 14, 0),
      istDateTimeUtcIso(-2, 14, 45),
      null,
      null
    );

    insertTask.run(
      'MOR-105',
      'Reconcile monthly utility bills across all 4 properties',
      'Match electricity and water invoices for Morii by the Sea, Edgewater, River View, and Himalayan View.',
      'emp-gunja',
      'emp-arpan',
      'dept-fin',
      'prop-office',
      'HIGH',
      'VERIFIED',
      istDateTimeUtcIso(-1, 18, 0),
      null,
      null,
      null,
      null,
      'emp-arpan',
      'Reconciliation sheet',
      1,
      null,
      'All 4 property utility statements tallied against bank debit entries and filed.',
      'APPROVED',
      'Figures match property meters. Approved.',
      'WEB',
      istDateTimeUtcIso(-4, 10, 0),
      istDateTimeUtcIso(-4, 10, 20),
      istDateTimeUtcIso(-1, 16, 15),
      istDateTimeUtcIso(-1, 17, 5)
    );

    insertTask.run(
      'MOR-106',
      'Prepare TDS & statutory compliance summary for Q2',
      'Compile vendor TDS deduction register and share exception flags with Accounts & Administration.',
      'emp-surendra',
      'emp-admin-mgr',
      'dept-comp',
      'prop-office',
      'MEDIUM',
      'NEW',
      istDateTimeUtcIso(2, 17, 0),
      null,
      null,
      null,
      null,
      null,
      'Compliance summary PDF',
      1,
      null,
      null,
      'NOT_SUBMITTED',
      null,
      'WEB',
      istDateTimeUtcIso(-1, 12, 0),
      null,
      null,
      null
    );

    insertTask.run(
      'MOR-107',
      'Audit OTAs weekend rate parity & close blocked room inventory',
      'Verify weekend tariff parity for Edgewater Bungalows and release maintenance hold on Villa 3.',
      'emp-neha',
      'emp-arpan',
      'dept-res',
      'prop-edgewater',
      'HIGH',
      'IN_PROGRESS',
      istDateTimeUtcIso(1, 13, 0),
      null,
      null,
      null,
      null,
      null,
      'Channel manager screenshot',
      0,
      null,
      null,
      'NOT_SUBMITTED',
      null,
      'WEB',
      istDateTimeUtcIso(-1, 15, 0),
      istDateTimeUtcIso(-1, 15, 10),
      null,
      null
    );

    insertTask.run(
      'MOR-108',
      'Check hillside generator fuel reserve & servicing log',
      'Inspect diesel tank gauge at Himalayan View and confirm preventive maintenance log entry.',
      'emp-sanjeev',
      'emp-arpan',
      'dept-prop',
      'prop-himalayan',
      'LOW',
      'REOPENED',
      istDateTimeUtcIso(1, 16, 0),
      null,
      null,
      null,
      null,
      'emp-arpan',
      'Photo of fuel gauge & logbook',
      1,
      null,
      'Checked fuel gauge at 65%.',
      'REOPENED',
      'Please attach photo of the servicing logbook page before final approval.',
      'WEB',
      istDateTimeUtcIso(-2, 9, 0),
      istDateTimeUtcIso(-2, 9, 25),
      istDateTimeUtcIso(-1, 14, 0),
      istDateTimeUtcIso(-1, 15, 20)
    );

    // Evidence placeholders
    const insertEv = db.prepare(`
      INSERT OR IGNORE INTO task_evidence (
        id, task_id, file_name, mime_type, file_size_bytes, storage_path, file_type, summary, uploaded_by_id, uploaded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertEv.run(
      'ev-demo-103',
      'MOR-103',
      'edgewater-reception-ready-demo.jpg',
      'image/jpeg',
      0,
      null,
      'demo-placeholder',
      'Demo photo placeholder: Edgewater reception desk & welcome station cleaned and staged.',
      'emp-bhavika',
      istDateTimeUtcIso(0, 10, 40)
    );
    insertEv.run(
      'ev-demo-105',
      'MOR-105',
      'utility-reconciliation-demo.pdf',
      'application/pdf',
      0,
      null,
      'demo-placeholder',
      'Demo document placeholder: Monthly utility summary sheet verified.',
      'emp-gunja',
      istDateTimeUtcIso(-1, 16, 15)
    );

    // Verification history
    const insertVer = db.prepare(`
      INSERT OR IGNORE INTO verification_records (
        id, entity_type, entity_id, reviewer_id, decision, comments, verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertVer.run('ver-105', 'TASK', 'MOR-105', 'emp-arpan', 'APPROVED', 'Figures match property meters. Approved.', istDateTimeUtcIso(-1, 17, 5));
    insertVer.run('ver-108', 'TASK', 'MOR-108', 'emp-arpan', 'REOPENED', 'Please attach photo of the servicing logbook page before final approval.', istDateTimeUtcIso(-1, 15, 20));

    // Task status history seed
    const insertHist = db.prepare(`
      INSERT OR IGNORE INTO task_status_history (id, task_id, from_status, to_status, changed_by_id, reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertHist.run('hist-103-1', 'MOR-103', null, 'NEW', 'emp-sanjeev', 'Task created', istDateTimeUtcIso(-1, 9, 15));
    insertHist.run('hist-103-2', 'MOR-103', 'IN_PROGRESS', 'SUBMITTED', 'emp-bhavika', 'Submitted with reception readiness evidence', istDateTimeUtcIso(0, 10, 40));
    insertHist.run('hist-105-1', 'MOR-105', 'SUBMITTED', 'VERIFIED', 'emp-arpan', 'Approved utility reconciliation', istDateTimeUtcIso(-1, 17, 5));

    // 6. Attendance & Daily Work Reports
    const insertAtt = db.prepare(`
      INSERT OR IGNORE INTO attendance_records (
        id, employee_id, attendance_date, property_id, check_in_at, check_out_at,
        is_late_check_in, corrections_json, reviewed_by_admin, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
    `);
    insertAtt.run('att-bhavika-today', 'emp-bhavika', todayIst, 'prop-edgewater', istDateTimeUtcIso(0, 9, 5), null, 0, 0, istDateTimeUtcIso(0, 9, 5));
    insertAtt.run('att-neha-today', 'emp-neha', todayIst, 'prop-office', istDateTimeUtcIso(0, 9, 48), null, 1, 0, istDateTimeUtcIso(0, 9, 48));
    insertAtt.run('att-sanjeev-today', 'emp-sanjeev', todayIst, 'prop-morii-sea', istDateTimeUtcIso(0, 8, 55), null, 0, 0, istDateTimeUtcIso(0, 8, 55));
    insertAtt.run('att-gunja-yest', 'emp-gunja', yesterdayIst, 'prop-office', istDateTimeUtcIso(-1, 9, 12), istDateTimeUtcIso(-1, 18, 15), 0, 1, istDateTimeUtcIso(-1, 9, 12));
    insertAtt.run('att-alicia-yest', 'emp-alicia', yesterdayIst, 'prop-office', istDateTimeUtcIso(-1, 9, 30), null, 0, 0, istDateTimeUtcIso(-1, 9, 30));

    const insertRep = db.prepare(`
      INSERT OR IGNORE INTO daily_work_reports (
        id, employee_id, report_date, submitted_at, completed_task_ids_json, pending_task_ids_json,
        blockers, work_summary, reviewed_by_admin
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertRep.run(
      'rep-gunja-yest',
      'emp-gunja',
      yesterdayIst,
      istDateTimeUtcIso(-1, 18, 10),
      JSON.stringify(['MOR-105']),
      JSON.stringify([]),
      'None',
      'Completed monthly utility reconciliation for all 4 properties and submitted for review.',
      1
    );
    insertRep.run(
      'rep-bhavika-today',
      'emp-bhavika',
      todayIst,
      istDateTimeUtcIso(0, 10, 45),
      JSON.stringify(['MOR-103']),
      JSON.stringify([]),
      'None reported so far.',
      'Supervised morning housekeeping handover and submitted reception readiness check.',
      0
    );

    // 7. Recurring Templates (RR01 & OA01 approved; optional unapproved proposal marked clearly)
    const insertTpl = db.prepare(`
      INSERT OR IGNORE INTO recurring_task_templates (
        id, code, title, description, department_id, default_assignee_id, cadence,
        is_approved, approval_status, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'DAILY', ?, ?, 1, ?)
    `);
    insertTpl.run(
      'tpl-rr01',
      'RR01',
      'Reservations & Revenue — After-Hours MyOperator Callbacks',
      'Check the MyOperator app for calls received after working hours and call back/connect with those callers.',
      'dept-res',
      'emp-neha',
      1,
      'APPROVED',
      now
    );
    insertTpl.run(
      'tpl-oa01',
      'OA01',
      'Office Administration — Daily Attendance & Previous-Day Report Review',
      'Check staff reporting-in times, review previous day work-done reports, and review reporting-out times.',
      'dept-admin',
      'emp-admin-mgr',
      1,
      'APPROVED',
      now
    );
    insertTpl.run(
      'tpl-hk-proposed',
      'HK-PROP-01',
      'Front Office / Housekeeping Room Turnaround Check (PROPOSED — UNAPPROVED)',
      'Configurable department checklist placeholder. Not an official recurring duty until management confirms.',
      'dept-fo',
      'emp-bhavika',
      0,
      'PROPOSED_UNAPPROVED',
      now
    );

    const insertInst = db.prepare(`
      INSERT OR IGNORE INTO recurring_task_instances (
        id, template_id, template_code, instance_date, assignee_id, status,
        call_count, callback_count, pending_callback_count, after_hours_calls_checked,
        callback_summary, unresolved_callers, attendance_checked, previous_day_reports_reviewed,
        reporting_out_times_checked, reviewed_record_count, exceptions_recorded,
        submitted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertInst.run(
      `rr01-${todayIst}`,
      'tpl-rr01',
      'RR01',
      todayIst,
      'emp-neha',
      'SUBMITTED',
      7,
      5,
      2,
      1,
      'Checked MyOperator after-hours log (7 missed inquiries). Returned 5 calls; 2 scheduled for 2:00 PM IST callback.',
      '2 callers (+91-XXXX-DEMO-1, +91-XXXX-DEMO-2) requested afternoon follow-up for River View.',
      0,
      0,
      0,
      0,
      null,
      istDateTimeUtcIso(0, 10, 15),
      istDateTimeUtcIso(0, 8, 30)
    );
    insertInst.run(
      `oa01-${todayIst}`,
      'tpl-oa01',
      'OA01',
      todayIst,
      'emp-admin-mgr',
      'PENDING',
      0,
      0,
      0,
      0,
      null,
      null,
      1,
      1,
      0,
      2,
      'Alicia missing check-out timestamp from yesterday; Neha checked in late today (09:48 IST).',
      null,
      istDateTimeUtcIso(0, 9, 0)
    );

    // 8. Integration Connections
    const hasWaCreds = Boolean(config?.whatsappCloudApiToken && config?.whatsappPhoneNumberId);
    const hasMoCreds = Boolean(config?.myOperatorApiKey);
    const hasEhCreds = Boolean(config?.easyHotelApiUrl && config?.easyHotelApiKey);

    const insertConn = db.prepare(`
      INSERT OR IGNORE INTO integration_connections (
        id, provider, display_name, mode, connection_status, configuration_status,
        last_attempted_sync, last_successful_sync, imported_record_count, error_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertConn.run(
      'conn-whatsapp',
      'WHATSAPP',
      'WhatsApp Business Cloud API',
      hasWaCreds ? 'LIVE_API' : 'SIMULATED',
      hasWaCreds ? 'CONNECTED' : 'DEMO_READY',
      hasWaCreds ? 'Credentials configured' : 'Simulated mode (no live WhatsApp group or Cloud API credentials)',
      null,
      null,
      0,
      0,
      now
    );
    insertConn.run(
      'conn-myoperator',
      'MYOPERATOR',
      'MyOperator Call Logs',
      hasMoCreds ? 'LIVE_API' : 'CSV_IMPORT',
      hasMoCreds ? 'CONNECTED' : 'DEMO_READY',
      hasMoCreds ? 'API key configured' : 'CSV import ready (awaiting official vendor API documentation & key)',
      null,
      null,
      0,
      0,
      now
    );
    insertConn.run(
      'conn-easyhotel',
      'EASY_HOTEL',
      'Easy Hotel Software (PMS)',
      hasEhCreds ? 'LIVE_API' : 'CSV_IMPORT',
      hasEhCreds ? 'CONNECTED' : 'DEMO_READY',
      hasEhCreds ? 'API configured' : 'CSV import ready (configurable mapping; no guest payment data stored)',
      null,
      null,
      0,
      0,
      now
    );
    insertConn.run(
      'conn-accounts',
      'ACCOUNTS',
      'Accounts & Finance Tool (CSV Placeholder)',
      'CSV_IMPORT',
      'DEMO_READY',
      'Structured CSV import only (payments and approvals never automated)',
      null,
      null,
      0,
      0,
      now
    );

    // 9. WhatsApp initial simulated log
    db.prepare(`
      INSERT OR IGNORE INTO whatsapp_messages (
        id, direction, sender_role, sender_name, related_task_id, body, is_simulated, delivery_status, created_at
      ) VALUES (?, 'SYSTEM_BOT', 'SYSTEM', 'MORII Bot (Simulated)', NULL, ?, 1, 'SIMULATED', ?)
    `).run(
      'wa-seed-1',
      'WhatsApp Simulator ready (local demo mode). Live WhatsApp groups are NOT connected. Send a management instruction to extract task fields or test ACCEPT / UPDATE / DONE / BLOCKED / HELP.',
      istDateTimeUtcIso(0, 9, 0)
    );

    // 10. Notifications (seeded initial exceptions)
    const insertNotif = db.prepare(`
      INSERT OR IGNORE INTO notifications (
        id, dedupe_key, recipient_id, category, title, message, related_entity_type, related_entity_id,
        channel, delivery_status, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `);
    insertNotif.run(
      'notif-seed-overdue-101',
      'OVERDUE:MOR-101',
      'emp-arpan',
      'OVERDUE',
      'Overdue Task: MOR-101',
      'MOR-101 (Morii by the Sea) assigned to Sanjeev is past its original deadline.',
      'TASK',
      'MOR-101',
      'IN_APP',
      'CREATED',
      now
    );
    insertNotif.run(
      'notif-seed-verify-103',
      'PENDING_VERIFICATION:MOR-103',
      'emp-sanjeev',
      'PENDING_VERIFICATION',
      'Awaiting Verification: MOR-103',
      'Bhavika submitted MOR-103 with reception readiness evidence for review.',
      'TASK',
      'MOR-103',
      'IN_APP',
      'CREATED',
      now
    );
    insertNotif.run(
      'notif-seed-wa-sim-103',
      'WA_SIM:PENDING_VERIFICATION:MOR-103',
      'emp-sanjeev',
      'PENDING_VERIFICATION',
      'Simulated WhatsApp Alert: MOR-103',
      '[SIMULATED OUTBOUND — NOT SENT] Supervisor alert: MOR-103 submitted by Bhavika awaits verification.',
      'TASK',
      'MOR-103',
      'WHATSAPP_SIMULATED',
      'SIMULATED_SENT',
      now
    );

    // 11. Audit logs & Application Settings
    const insertAudit = db.prepare(`
      INSERT OR IGNORE INTO audit_logs (id, actor_id, action, entity_type, entity_id, details_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    insertAudit.run(
      'aud-seed-1',
      'emp-arpan',
      'SEED_DEMO_DATA',
      'SYSTEM',
      null,
      JSON.stringify({ note: 'Initial MORII Operations SQLite demo seed initialized' }),
      now
    );

    const insertSetting = db.prepare(
      'INSERT OR IGNORE INTO application_settings (key, value, updated_at) VALUES (?, ?, ?)'
    );
    insertSetting.run('next_task_number', '109', now);
    insertSetting.run('timezone', 'Asia/Kolkata', now);
    insertSetting.run('demo_mode', 'true', now);
  });

  tx();
}

export function resetDemoData(db: Database.Database, config?: Partial<AppConfig>): void {
  const tx = db.transaction(() => {
    // Clear operational & demo tables in FK-safe order.
    // Note: physical files in uploads/ are preserved and never deleted by reset.
    db.exec(`
      DELETE FROM whatsapp_messages;
      DELETE FROM myoperator_call_logs;
      DELETE FROM easy_hotel_bookings;
      DELETE FROM accounts_csv_entries;
      DELETE FROM integration_imports;
      DELETE FROM integration_sync_logs;
      DELETE FROM integration_connections;
      DELETE FROM notifications;
      DELETE FROM task_intake_records;
      DELETE FROM verification_records;
      DELETE FROM task_evidence;
      DELETE FROM task_comments;
      DELETE FROM task_status_history;
      DELETE FROM tasks;
      DELETE FROM daily_work_reports;
      DELETE FROM attendance_records;
      DELETE FROM recurring_task_instances;
      DELETE FROM recurring_task_templates;
      DELETE FROM audit_logs;
      DELETE FROM users;
      DELETE FROM properties;
      DELETE FROM departments;
      DELETE FROM roles;
      DELETE FROM application_settings;
    `);
  });
  tx();
  seedDemoData(db, config);
}
