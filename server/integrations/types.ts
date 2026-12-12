import Database from 'better-sqlite3';
import { AppConfig } from '../config';

export type ProviderCode = 'WHATSAPP' | 'MYOPERATOR' | 'EASY_HOTEL' | 'ACCOUNTS';

export interface IntegrationSyncStatus {
  provider: ProviderCode;
  displayName: string;
  mode: 'SIMULATED' | 'CSV_IMPORT' | 'LIVE_API';
  connectionStatus: 'DISCONNECTED' | 'DEMO_READY' | 'CONNECTED' | 'ERROR';
  configurationStatus: string;
  lastAttemptedSync: string | null;
  lastSuccessfulSync: string | null;
  importedRecordCount: number;
  errorCount: number;
}

export interface NormalizedImportValidation<T> {
  validRows: { rowNumber: number; record: T }[];
  errors: { rowNumber: number; field: string; message: string; rawRow: Record<string, string> }[];
  warnings: { rowNumber: number; message: string }[];
}

export interface ImportExecutionResult {
  importId: string;
  provider: ProviderCode;
  fileName: string;
  totalRows: number;
  importedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  errors: { rowNumber: number; field: string; message: string; rawRow: Record<string, string> }[];
  warnings: { rowNumber: number; message: string }[];
  rr01GeneratedId?: string;
}

export interface IntegrationAdapter<T = Record<string, unknown>> {
  provider: ProviderCode;
  connect(db: Database.Database, config: AppConfig): Promise<{ ok: boolean; message: string }>;
  testConnection(db: Database.Database, config: AppConfig): Promise<{ ok: boolean; mode: string; message: string }>;
  fetchRecords(db: Database.Database, rawInput?: unknown): Promise<Record<string, string>[]>;
  normalizeRecords(
    db: Database.Database,
    rawRows: Record<string, string>[],
    columnMapping?: Record<string, string>
  ): NormalizedImportValidation<T>;
  importRecords(
    db: Database.Database,
    actorId: string,
    fileName: string,
    rawRows: Record<string, string>[],
    columnMapping?: Record<string, string>
  ): ImportExecutionResult;
  getSyncStatus(db: Database.Database): IntegrationSyncStatus;
}
