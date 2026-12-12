import crypto from 'crypto';
import Database from 'better-sqlite3';
import { AppConfig } from '../config';
import { getIstDateString, isAfterHoursIst, nowUtcIso } from '../utils/time';
import { writeAuditLog } from '../services/auditService';
import { ensureDailyRecurringInstances } from '../services/recurringService';
import { createNotificationIdempotent } from '../services/notificationService';
import {
  ImportExecutionResult,
  IntegrationAdapter,
  IntegrationSyncStatus,
  NormalizedImportValidation,
} from './types';

export interface NormalizedMyOperatorRow {
  externalCallId: string;
  callerNumber: string;
  callTimeIso: string;
  callStatus: 'MISSED' | 'ANSWERED' | 'VOICEMAIL' | 'UNANSWERED';
  durationSec: number;
  isAfterHours: boolean;
  propertyHint: string;
  notes: string;
}

export const MYOPERATOR_DEFAULT_MAPPING: Record<string, string> = {
  externalCallId: 'external_call_id',
  callerNumber: 'caller_number',
  callTime: 'call_time',
  callStatus: 'call_status',
  durationSec: 'duration_sec',
  propertyHint: 'property_hint',
  notes: 'notes',
};

export class MyOperatorAdapter implements IntegrationAdapter<NormalizedMyOperatorRow> {
  provider = 'MYOPERATOR' as const;

  async connect(db: Database.Database, config: AppConfig) {
    const now = nowUtcIso();
    const hasKey = Boolean(config.myOperatorApiKey);
    db.prepare(
      `UPDATE integration_connections SET
        mode = ?, connection_status = ?, configuration_status = ?, last_attempted_sync = ?, updated_at = ?
       WHERE provider = 'MYOPERATOR'`
    ).run(
      hasKey ? 'LIVE_API' : 'CSV_IMPORT',
      hasKey ? 'CONNECTED' : 'DEMO_READY',
      hasKey
        ? 'API key configured (adapter ready)'
        : 'CSV import active (live MyOperator API disabled until vendor API docs & key are provided)',
      now,
      now
    );
    return {
      ok: true,
      message: hasKey
        ? 'MyOperator live adapter configured.'
        : 'MyOperator CSV import adapter ready. Live API requires vendor credentials.',
    };
  }

  async testConnection(db: Database.Database, config: AppConfig) {
    const hasKey = Boolean(config.myOperatorApiKey);
    const now = nowUtcIso();
    db.prepare(
      `INSERT INTO integration_sync_logs (id, provider, action, status, records_processed, message, created_at)
       VALUES (?, 'MYOPERATOR', 'TEST_CONNECTION', ?, 0, ?, ?)`
    ).run(
      `slog-${crypto.randomUUID().slice(0, 10)}`,
      hasKey ? 'SUCCESS' : 'WARNING',
      hasKey
        ? 'MyOperator API key detected.'
        : 'CSV import ready. Live MyOperator API not connected.',
      now
    );
    return {
      ok: true,
      mode: hasKey ? 'LIVE_API' : 'CSV_IMPORT',
      message: hasKey ? 'API key configured.' : 'CSV import mode active (not connected to live MyOperator API).',
    };
  }

  async fetchRecords(db: Database.Database) {
    return db
      .prepare('SELECT * FROM myoperator_call_logs ORDER BY call_time DESC LIMIT 100')
      .all() as Record<string, string>[];
  }

  normalizeRecords(
    _db: Database.Database,
    rawRows: Record<string, string>[],
    columnMapping: Record<string, string> = MYOPERATOR_DEFAULT_MAPPING
  ): NormalizedImportValidation<NormalizedMyOperatorRow> {
    const validRows: { rowNumber: number; record: NormalizedMyOperatorRow }[] = [];
    const errors: NormalizedImportValidation<NormalizedMyOperatorRow>['errors'] = [];
    const warnings: NormalizedImportValidation<NormalizedMyOperatorRow>['warnings'] = [];

    const m = { ...MYOPERATOR_DEFAULT_MAPPING, ...columnMapping };

    rawRows.forEach((raw, idx) => {
      const rowNum = idx + 2; // 1-based + header row
      const externalCallId = (raw[m.externalCallId] || '').trim();
      const callerNumber = (raw[m.callerNumber] || '').trim();
      const callTimeRaw = (raw[m.callTime] || '').trim();
      const statusRaw = (raw[m.callStatus] || '').trim().toUpperCase();
      const durationRaw = (raw[m.durationSec] || '0').trim();
      const propertyHint = (raw[m.propertyHint] || '').trim();
      const notes = (raw[m.notes] || '').trim();

      if (!externalCallId) {
        errors.push({ rowNumber: rowNum, field: m.externalCallId, message: 'Missing external call ID', rawRow: raw });
        return;
      }
      if (!callerNumber || callerNumber.length < 6) {
        errors.push({ rowNumber: rowNum, field: m.callerNumber, message: 'Invalid or missing caller number', rawRow: raw });
        return;
      }
      const parsedDate = new Date(callTimeRaw);
      if (!callTimeRaw || Number.isNaN(parsedDate.getTime())) {
        errors.push({ rowNumber: rowNum, field: m.callTime, message: `Invalid call_time "${callTimeRaw}"`, rawRow: raw });
        return;
      }
      const allowedStatus = ['MISSED', 'ANSWERED', 'VOICEMAIL', 'UNANSWERED'];
      if (!allowedStatus.includes(statusRaw)) {
        errors.push({
          rowNumber: rowNum,
          field: m.callStatus,
          message: `Invalid call_status "${statusRaw}" (expected MISSED, ANSWERED, VOICEMAIL, or UNANSWERED)`,
          rawRow: raw,
        });
        return;
      }
      const durationSec = Number(durationRaw);
      if (!Number.isFinite(durationSec) || durationSec < 0) {
        errors.push({ rowNumber: rowNum, field: m.durationSec, message: `Invalid duration "${durationRaw}"`, rawRow: raw });
        return;
      }

      const callTimeIso = parsedDate.toISOString();
      const afterHours = isAfterHoursIst(callTimeIso);
      if (statusRaw === 'MISSED' && afterHours) {
        warnings.push({
          rowNumber: rowNum,
          message: `${externalCallId} flagged as missed after-hours call for RR01 callback checklist.`,
        });
      }

      validRows.push({
        rowNumber: rowNum,
        record: {
          externalCallId,
          callerNumber,
          callTimeIso,
          callStatus: statusRaw as NormalizedMyOperatorRow['callStatus'],
          durationSec: Math.round(durationSec),
          isAfterHours: afterHours,
          propertyHint,
          notes,
        },
      });
    });

    return { validRows, errors, warnings };
  }

  importRecords(
    db: Database.Database,
    actorId: string,
    fileName: string,
    rawRows: Record<string, string>[],
    columnMapping: Record<string, string> = MYOPERATOR_DEFAULT_MAPPING
  ): ImportExecutionResult {
    const validation = this.normalizeRecords(db, rawRows, columnMapping);
    const now = nowUtcIso();
    const todayIst = getIstDateString(0);
    const importId = `imp-mo-${crypto.randomUUID().slice(0, 8)}`;

    let importedCount = 0;
    let duplicateCount = 0;
    let rr01GeneratedId: string | undefined;

    const tx = db.transaction(() => {
      ensureDailyRecurringInstances(db, todayIst);
      const rr01 = db
        .prepare("SELECT id FROM recurring_task_instances WHERE template_code = 'RR01' AND instance_date = ?")
        .get(todayIst) as { id: string } | undefined;
      rr01GeneratedId = rr01?.id;

      db.prepare(
        `INSERT INTO integration_imports (
          id, provider, file_name, total_rows, imported_count, duplicate_count, rejected_count,
          column_mapping_json, errors_json, imported_by_id, created_at
        ) VALUES (?, 'MYOPERATOR', ?, ?, 0, 0, ?, ?, ?, ?, ?)`
      ).run(
        importId,
        fileName,
        rawRows.length,
        validation.errors.length,
        JSON.stringify(columnMapping),
        JSON.stringify(validation.errors),
        actorId,
        now
      );

      const insertCall = db.prepare(
        `INSERT OR IGNORE INTO myoperator_call_logs (
          id, external_call_id, caller_number, call_time, call_status, duration_sec,
          is_after_hours, property_hint, notes, callback_completed, linked_rr01_id, import_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      );

      for (const item of validation.validRows) {
        const r = item.record;
        const needsCallback = r.callStatus === 'MISSED' || r.callStatus === 'UNANSWERED' || r.callStatus === 'VOICEMAIL';
        const res = insertCall.run(
          `mo-${crypto.randomUUID().slice(0, 10)}`,
          r.externalCallId,
          r.callerNumber,
          r.callTimeIso,
          r.callStatus,
          r.durationSec,
          r.isAfterHours ? 1 : 0,
          r.propertyHint || null,
          r.notes || null,
          needsCallback && r.isAfterHours && rr01GeneratedId ? rr01GeneratedId : null,
          importId,
          now
        );
        if (res.changes > 0) importedCount++;
        else duplicateCount++;
      }

      db.prepare(
        `UPDATE integration_imports SET imported_count = ?, duplicate_count = ? WHERE id = ?`
      ).run(importedCount, duplicateCount, importId);

      // Recalculate RR01 call counts from imported after-hours missed/unanswered logs linked to today's RR01
      if (rr01GeneratedId) {
        const counts = db
          .prepare(
            `SELECT
              COUNT(*) as totalCalls,
              SUM(CASE WHEN callback_completed = 1 THEN 1 ELSE 0 END) as doneCallbacks
             FROM myoperator_call_logs
             WHERE linked_rr01_id = ?`
          )
          .get(rr01GeneratedId) as { totalCalls: number; doneCallbacks: number | null };

        const totalCalls = counts.totalCalls || 0;
        const doneCallbacks = counts.doneCallbacks || 0;
        const pendingCallbacks = Math.max(0, totalCalls - doneCallbacks);

        if (totalCalls > 0) {
          const callersList = (
            db
              .prepare(
                `SELECT external_call_id, caller_number, property_hint
                 FROM myoperator_call_logs
                 WHERE linked_rr01_id = ? AND callback_completed = 0`
              )
              .all(rr01GeneratedId) as { external_call_id: string; caller_number: string; property_hint: string | null }[]
          )
            .map((c) => `${c.external_call_id} (${c.caller_number}${c.property_hint ? ` - ${c.property_hint}` : ''})`)
            .join('; ');

          db.prepare(
            `UPDATE recurring_task_instances SET
              call_count = ?,
              callback_count = ?,
              pending_callback_count = ?,
              unresolved_callers = ?,
              status = CASE WHEN status = 'VERIFIED' THEN status ELSE 'IN_PROGRESS' END
             WHERE id = ?`
          ).run(totalCalls, doneCallbacks, pendingCallbacks, callersList || 'None', rr01GeneratedId);

          createNotificationIdempotent(db, {
            dedupeKey: `RR01_IMPORT:${importId}`,
            recipientId: 'emp-neha',
            category: 'RECURRING',
            title: `RR01 Updated from MyOperator Import`,
            message: `${pendingCallbacks} missed/after-hours caller(s) queued in RR01 (${todayIst}).`,
            relatedEntityType: 'RECURRING',
            relatedEntityId: rr01GeneratedId,
            alsoSimulateWhatsApp: true,
          });
        }
      }

      db.prepare(
        `UPDATE integration_connections SET
          last_attempted_sync = ?,
          last_successful_sync = ?,
          imported_record_count = imported_record_count + ?,
          error_count = error_count + ?,
          updated_at = ?
         WHERE provider = 'MYOPERATOR'`
      ).run(now, now, importedCount, validation.errors.length, now);

      db.prepare(
        `INSERT INTO integration_sync_logs (id, provider, action, status, records_processed, message, created_at)
         VALUES (?, 'MYOPERATOR', 'CSV_IMPORT', ?, ?, ?, ?)`
      ).run(
        `slog-${crypto.randomUUID().slice(0, 10)}`,
        validation.errors.length > 0 ? 'WARNING' : 'SUCCESS',
        importedCount,
        `Imported ${importedCount} call(s), skipped ${duplicateCount} duplicate(s), rejected ${validation.errors.length} row(s).`,
        now
      );

      writeAuditLog(db, {
        actorId,
        action: 'IMPORT_MYOPERATOR_CSV',
        entityType: 'INTEGRATION',
        entityId: importId,
        details: { fileName, importedCount, duplicateCount, rejectedCount: validation.errors.length },
      });
    });

    tx();

    return {
      importId,
      provider: 'MYOPERATOR',
      fileName,
      totalRows: rawRows.length,
      importedCount,
      duplicateCount,
      rejectedCount: validation.errors.length,
      errors: validation.errors,
      warnings: validation.warnings,
      rr01GeneratedId,
    };
  }

  getSyncStatus(db: Database.Database): IntegrationSyncStatus {
    const row = db
      .prepare('SELECT * FROM integration_connections WHERE provider = ?')
      .get('MYOPERATOR') as Record<string, unknown>;
    return {
      provider: 'MYOPERATOR',
      displayName: String(row.display_name),
      mode: row.mode as IntegrationSyncStatus['mode'],
      connectionStatus: row.connection_status as IntegrationSyncStatus['connectionStatus'],
      configurationStatus: String(row.configuration_status),
      lastAttemptedSync: (row.last_attempted_sync as string | null) ?? null,
      lastSuccessfulSync: (row.last_successful_sync as string | null) ?? null,
      importedRecordCount: Number(row.imported_record_count || 0),
      errorCount: Number(row.error_count || 0),
    };
  }
}
