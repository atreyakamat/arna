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

export interface NormalizedEasyHotelRow {
  bookingRef: string;
  propertyId: string | null;
  propertyName: string;
  arrivalDate: string;
  departureDate: string;
  bookingStatus: string;
  roomCategory: string;
  guestCount: number;
  sourceChannel: string;
}

export const EASY_HOTEL_DEFAULT_MAPPING: Record<string, string> = {
  bookingRef: 'booking_ref',
  propertyName: 'property_name',
  arrivalDate: 'arrival_date',
  departureDate: 'departure_date',
  bookingStatus: 'booking_status',
  roomCategory: 'room_category',
  guestCount: 'guest_count',
  sourceChannel: 'source_channel',
};

export class EasyHotelAdapter implements IntegrationAdapter<NormalizedEasyHotelRow> {
  provider = 'EASY_HOTEL' as const;

  async connect(db: Database.Database, config: AppConfig) {
    const now = nowUtcIso();
    const hasApi = Boolean(config.easyHotelApiUrl && config.easyHotelApiKey);
    db.prepare(
      `UPDATE integration_connections SET
        mode = ?, connection_status = ?, configuration_status = ?, last_attempted_sync = ?, updated_at = ?
       WHERE provider = 'EASY_HOTEL'`
    ).run(
      hasApi ? 'LIVE_API' : 'CSV_IMPORT',
      hasApi ? 'CONNECTED' : 'DEMO_READY',
      hasApi
        ? 'Easy Hotel API configured'
        : 'CSV import ready (no API endpoint assumed; avoids unnecessary guest personal/payment data)',
      now,
      now
    );
    return {
      ok: true,
      message: hasApi
        ? 'Easy Hotel API configured.'
        : 'Easy Hotel CSV import adapter ready. Configure EASY_HOTEL_API_URL and EASY_HOTEL_API_KEY only when vendor docs are confirmed.',
    };
  }

  async testConnection(db: Database.Database, config: AppConfig) {
    const hasApi = Boolean(config.easyHotelApiUrl && config.easyHotelApiKey);
    const now = nowUtcIso();
    db.prepare(
      `INSERT INTO integration_sync_logs (id, provider, action, status, records_processed, message, created_at)
       VALUES (?, 'EASY_HOTEL', 'TEST_CONNECTION', ?, 0, ?, ?)`
    ).run(
      `slog-${crypto.randomUUID().slice(0, 10)}`,
      hasApi ? 'SUCCESS' : 'WARNING',
      hasApi
        ? 'Easy Hotel credentials detected.'
        : 'CSV import ready. Live Easy Hotel Software API not connected.',
      now
    );
    return {
      ok: true,
      mode: hasApi ? 'LIVE_API' : 'CSV_IMPORT',
      message: hasApi ? 'API configured.' : 'CSV import mode active (not connected to live PMS).',
    };
  }

  async fetchRecords(db: Database.Database) {
    return db
      .prepare('SELECT * FROM easy_hotel_bookings ORDER BY arrival_date ASC LIMIT 100')
      .all() as Record<string, string>[];
  }

  normalizeRecords(
    db: Database.Database,
    rawRows: Record<string, string>[],
    columnMapping: Record<string, string> = EASY_HOTEL_DEFAULT_MAPPING
  ): NormalizedImportValidation<NormalizedEasyHotelRow> {
    const validRows: { rowNumber: number; record: NormalizedEasyHotelRow }[] = [];
    const errors: NormalizedImportValidation<NormalizedEasyHotelRow>['errors'] = [];
    const warnings: NormalizedImportValidation<NormalizedEasyHotelRow>['warnings'] = [];
    const m = { ...EASY_HOTEL_DEFAULT_MAPPING, ...columnMapping };

    const props = db.prepare('SELECT id, name FROM properties').all() as { id: string; name: string }[];

    rawRows.forEach((raw, idx) => {
      const rowNum = idx + 2;
      const bookingRef = (raw[m.bookingRef] || '').trim();
      const propertyName = (raw[m.propertyName] || '').trim();
      const arrivalDate = (raw[m.arrivalDate] || '').trim();
      const departureDate = (raw[m.departureDate] || '').trim();
      const bookingStatus = (raw[m.bookingStatus] || '').trim().toUpperCase();
      const roomCategory = (raw[m.roomCategory] || 'Standard').trim();
      const guestCountRaw = (raw[m.guestCount] || '1').trim();
      const sourceChannel = (raw[m.sourceChannel] || 'Direct').trim();

      if (!bookingRef) {
        errors.push({ rowNumber: rowNum, field: m.bookingRef, message: 'Missing booking_ref', rawRow: raw });
        return;
      }
      if (!propertyName) {
        errors.push({ rowNumber: rowNum, field: m.propertyName, message: 'Missing property_name', rawRow: raw });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(arrivalDate) || Number.isNaN(new Date(arrivalDate).getTime())) {
        errors.push({ rowNumber: rowNum, field: m.arrivalDate, message: `Invalid arrival_date "${arrivalDate}" (use YYYY-MM-DD)`, rawRow: raw });
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(departureDate) || Number.isNaN(new Date(departureDate).getTime())) {
        errors.push({ rowNumber: rowNum, field: m.departureDate, message: `Invalid departure_date "${departureDate}" (use YYYY-MM-DD)`, rawRow: raw });
        return;
      }
      if (new Date(departureDate) < new Date(arrivalDate)) {
        errors.push({ rowNumber: rowNum, field: m.departureDate, message: 'departure_date cannot be before arrival_date', rawRow: raw });
        return;
      }
      const allowedStatuses = ['CONFIRMED', 'PENDING', 'CHECKED_IN', 'CHECKED_OUT', 'CANCELLED'];
      if (!allowedStatuses.includes(bookingStatus)) {
        errors.push({
          rowNumber: rowNum,
          field: m.bookingStatus,
          message: `Invalid booking_status "${bookingStatus}"`,
          rawRow: raw,
        });
        return;
      }
      const guestCount = Number(guestCountRaw);
      if (!Number.isFinite(guestCount) || guestCount < 1) {
        errors.push({ rowNumber: rowNum, field: m.guestCount, message: `Invalid guest_count "${guestCountRaw}"`, rawRow: raw });
        return;
      }

      const matchedProp = props.find((p) => p.name.toLowerCase() === propertyName.toLowerCase());
      if (!matchedProp) {
        warnings.push({
          rowNumber: rowNum,
          message: `Property "${propertyName}" did not match an existing MORII property exactly; stored as operational label.`,
        });
      }

      validRows.push({
        rowNumber: rowNum,
        record: {
          bookingRef,
          propertyId: matchedProp?.id ?? null,
          propertyName: matchedProp?.name ?? propertyName,
          arrivalDate,
          departureDate,
          bookingStatus,
          roomCategory,
          guestCount: Math.round(guestCount),
          sourceChannel,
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
    columnMapping: Record<string, string> = EASY_HOTEL_DEFAULT_MAPPING
  ): ImportExecutionResult {
    const validation = this.normalizeRecords(db, rawRows, columnMapping);
    const now = nowUtcIso();
    const importId = `imp-eh-${crypto.randomUUID().slice(0, 8)}`;
    let importedCount = 0;
    let duplicateCount = 0;

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO integration_imports (
          id, provider, file_name, total_rows, imported_count, duplicate_count, rejected_count,
          column_mapping_json, errors_json, imported_by_id, created_at
        ) VALUES (?, 'EASY_HOTEL', ?, ?, 0, 0, ?, ?, ?, ?, ?)`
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

      const insertBooking = db.prepare(
        `INSERT OR IGNORE INTO easy_hotel_bookings (
          id, booking_ref, property_id, property_name, arrival_date, departure_date,
          booking_status, room_category, guest_count, source_channel, import_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of validation.validRows) {
        const r = item.record;
        const res = insertBooking.run(
          `eh-${crypto.randomUUID().slice(0, 10)}`,
          r.bookingRef,
          r.propertyId,
          r.propertyName,
          r.arrivalDate,
          r.departureDate,
          r.bookingStatus,
          r.roomCategory,
          r.guestCount,
          r.sourceChannel,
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
         WHERE provider = 'EASY_HOTEL'`
      ).run(now, now, importedCount, validation.errors.length, now);

      db.prepare(
        `INSERT INTO integration_sync_logs (id, provider, action, status, records_processed, message, created_at)
         VALUES (?, 'EASY_HOTEL', 'CSV_IMPORT', ?, ?, ?, ?)`
      ).run(
        `slog-${crypto.randomUUID().slice(0, 10)}`,
        validation.errors.length > 0 ? 'WARNING' : 'SUCCESS',
        importedCount,
        `Imported ${importedCount} booking(s), skipped ${duplicateCount} duplicate(s), rejected ${validation.errors.length} row(s).`,
        now
      );

      writeAuditLog(db, {
        actorId,
        action: 'IMPORT_EASY_HOTEL_CSV',
        entityType: 'INTEGRATION',
        entityId: importId,
        details: { fileName, importedCount, duplicateCount, rejectedCount: validation.errors.length },
      });
    });

    tx();

    return {
      importId,
      provider: 'EASY_HOTEL',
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
      .get('EASY_HOTEL') as Record<string, unknown>;
    return {
      provider: 'EASY_HOTEL',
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
