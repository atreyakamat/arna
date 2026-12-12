import crypto from 'crypto';
import Database from 'better-sqlite3';
import { AppConfig } from '../config';
import { nowUtcIso } from '../utils/time';
import { writeAuditLog } from '../services/auditService';
import {
  ImportExecutionResult,
  IntegrationAdapter,
  IntegrationSyncStatus,
  NormalizedImportValidation,
} from './types';

export interface NormalizedAccountsRow {
  voucherRef: string;
  entryDate: string;
  propertyName: string;
  category: string;
  amountInr: number;
  status: string;
  notes: string;
}

export const ACCOUNTS_DEFAULT_MAPPING: Record<string, string> = {
  voucherRef: 'voucher_ref',
  entryDate: 'entry_date',
  propertyName: 'property_name',
  category: 'category',
  amountInr: 'amount_inr',
  status: 'status',
  notes: 'notes',
};

export class AccountsAdapter implements IntegrationAdapter<NormalizedAccountsRow> {
  provider = 'ACCOUNTS' as const;

  async connect(db: Database.Database, _config: AppConfig) {
    const now = nowUtcIso();
    db.prepare(
      `UPDATE integration_connections SET last_attempted_sync = ?, updated_at = ? WHERE provider = 'ACCOUNTS'`
    ).run(now, now);
    return {
      ok: true,
      message: 'Structured CSV import placeholder active. Payment automation is permanently disabled.',
    };
  }

  async testConnection(db: Database.Database) {
    const now = nowUtcIso();
    db.prepare(
      `INSERT INTO integration_sync_logs (id, provider, action, status, records_processed, message, created_at)
       VALUES (?, 'ACCOUNTS', 'TEST_CONNECTION', 'WARNING', 0, 'Structured CSV import placeholder only; no live accounting API or payment execution.', ?)`
    ).run(`slog-${crypto.randomUUID().slice(0, 10)}`, now);
    return {
      ok: true,
      mode: 'CSV_IMPORT',
      message: 'Structured CSV import only (payments and approvals never automated).',
    };
  }

  async fetchRecords(db: Database.Database) {
    return db
      .prepare('SELECT * FROM accounts_csv_entries ORDER BY entry_date DESC LIMIT 100')
      .all() as Record<string, string>[];
  }

  normalizeRecords(
    _db: Database.Database,
    rawRows: Record<string, string>[],
    columnMapping: Record<string, string> = ACCOUNTS_DEFAULT_MAPPING
  ): NormalizedImportValidation<NormalizedAccountsRow> {
    const validRows: { rowNumber: number; record: NormalizedAccountsRow }[] = [];
    const errors: NormalizedImportValidation<NormalizedAccountsRow>['errors'] = [];
    const warnings: NormalizedImportValidation<NormalizedAccountsRow>['warnings'] = [];
    const m = { ...ACCOUNTS_DEFAULT_MAPPING, ...columnMapping };

    rawRows.forEach((raw, idx) => {
      const rowNum = idx + 2;
      const voucherRef = (raw[m.voucherRef] || '').trim();
      const entryDate = (raw[m.entryDate] || '').trim();
      const propertyName = (raw[m.propertyName] || 'Office-Wide').trim();
      const category = (raw[m.category] || '').trim();
      const amountRaw = (raw[m.amountInr] || '0').trim();
      const status = (raw[m.status] || 'RECORDED').trim().toUpperCase();
      const notes = (raw[m.notes] || '').trim();

      if (!voucherRef) {
        errors.push({ rowNumber: rowNum, field: m.voucherRef, message: 'Missing voucher_ref', rawRow: raw });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
        errors.push({ rowNumber: rowNum, field: m.entryDate, message: `Invalid entry_date "${entryDate}"`, rawRow: raw });
        return;
      }
      if (!category) {
        errors.push({ rowNumber: rowNum, field: m.category, message: 'Missing category', rawRow: raw });
        return;
      }
      const amountInr = Number(amountRaw);
      if (!Number.isFinite(amountInr) || amountInr < 0) {
        errors.push({ rowNumber: rowNum, field: m.amountInr, message: `Invalid amount "${amountRaw}"`, rawRow: raw });
        return;
      }

      validRows.push({
        rowNumber: rowNum,
        record: { voucherRef, entryDate, propertyName, category, amountInr, status, notes },
      });
    });

    return { validRows, errors, warnings };
  }

  importRecords(
    db: Database.Database,
    actorId: string,
    fileName: string,
    rawRows: Record<string, string>[],
    columnMapping: Record<string, string> = ACCOUNTS_DEFAULT_MAPPING
  ): ImportExecutionResult {
    const validation = this.normalizeRecords(db, rawRows, columnMapping);
    const now = nowUtcIso();
    const importId = `imp-acc-${crypto.randomUUID().slice(0, 8)}`;
    let importedCount = 0;
    let duplicateCount = 0;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO integration_imports (
          id, provider, file_name, total_rows, imported_count, duplicate_count, rejected_count,
          column_mapping_json, errors_json, imported_by_id, created_at
        ) VALUES (?, 'ACCOUNTS', ?, ?, 0, 0, ?, ?, ?, ?, ?)`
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

      const ins = db.prepare(
        `INSERT OR IGNORE INTO accounts_csv_entries (
          id, voucher_ref, entry_date, property_name, category, amount_inr, status, notes, import_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of validation.validRows) {
        const r = item.record;
        const res = ins.run(
          `acc-${crypto.randomUUID().slice(0, 10)}`,
          r.voucherRef,
          r.entryDate,
          r.propertyName,
          r.category,
          r.amountInr,
          r.status,
          r.notes || null,
          importId,
          now
        );
        if (res.changes > 0) importedCount++;
        else duplicateCount++;
      }

      db.prepare(`UPDATE integration_imports SET imported_count = ?, duplicate_count = ? WHERE id = ?`).run(
        importedCount,
        duplicateCount,
        importId
      );

      db.prepare(
        `UPDATE integration_connections SET
          last_attempted_sync = ?,
          last_successful_sync = ?,
          imported_record_count = imported_record_count + ?,
          error_count = error_count + ?,
          updated_at = ?
         WHERE provider = 'ACCOUNTS'`
      ).run(now, now, importedCount, validation.errors.length, now);

      db.prepare(
        `INSERT INTO integration_sync_logs (id, provider, action, status, records_processed, message, created_at)
         VALUES (?, 'ACCOUNTS', 'CSV_IMPORT', ?, ?, ?, ?)`
      ).run(
        `slog-${crypto.randomUUID().slice(0, 10)}`,
        validation.errors.length > 0 ? 'WARNING' : 'SUCCESS',
        importedCount,
        `Imported ${importedCount} accounting CSV record(s), skipped ${duplicateCount} duplicate(s).`,
        now
      );

      writeAuditLog(db, {
        actorId,
        action: 'IMPORT_ACCOUNTS_CSV',
        entityType: 'INTEGRATION',
        entityId: importId,
        details: { fileName, importedCount, duplicateCount, rejectedCount: validation.errors.length },
      });
    });

    tx();

    return {
      importId,
      provider: 'ACCOUNTS',
      fileName,
      totalRows: rawRows.length,
      importedCount,
      duplicateCount,
      rejectedCount: validation.errors.length,
      errors: validation.errors,
      warnings: validation.warnings,
    };
  }

  getSyncStatus(db: Database.Database): IntegrationSyncStatus {
    const row = db
      .prepare('SELECT * FROM integration_connections WHERE provider = ?')
      .get('ACCOUNTS') as Record<string, unknown>;
    return {
      provider: 'ACCOUNTS',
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
