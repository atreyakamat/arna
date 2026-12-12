import Database from 'better-sqlite3';
import { AppConfig } from '../config';
import { checkSttHealth } from './sttAdapter';
import { checkOllamaHealth } from './ollamaAdapter';

export interface LlmTelemetry {
  provider: string;
  model: string;
  status: string;
  durationMs: number | null;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  timestamp: string | null;
}

export interface SttTelemetry {
  provider: string;
  model: string;
  language: string | null;
  status: string;
  durationMs: number | null;
  fallbackUsed: boolean;
  timestamp: string | null;
}

let lastLlmTelemetry: LlmTelemetry = {
  provider: 'none',
  model: 'none',
  status: 'IDLE',
  durationMs: null,
  fallbackUsed: false,
  fallbackReason: null,
  timestamp: null,
};

let lastSttTelemetry: SttTelemetry = {
  provider: 'none',
  model: 'none',
  language: null,
  status: 'IDLE',
  durationMs: null,
  fallbackUsed: false,
  timestamp: null,
};

export function recordLlmTelemetry(t: LlmTelemetry): void {
  lastLlmTelemetry = t;
}

export function recordSttTelemetry(t: SttTelemetry): void {
  lastSttTelemetry = t;
}

export function resetAiTelemetry(): void {
  lastLlmTelemetry = {
    provider: 'none',
    model: 'none',
    status: 'IDLE',
    durationMs: null,
    fallbackUsed: false,
    fallbackReason: null,
    timestamp: null,
  };
  lastSttTelemetry = {
    provider: 'none',
    model: 'none',
    language: null,
    status: 'IDLE',
    durationMs: null,
    fallbackUsed: false,
    timestamp: null,
  };
}

export async function getAiSystemStatus(config: AppConfig, db?: Database.Database) {
  const [ollama, stt] = await Promise.all([
    checkOllamaHealth(config),
    checkSttHealth(config),
  ]);

  let databaseStatus: { connected: boolean; engine: 'sqlite'; migrationCount: number } = {
    connected: false,
    engine: 'sqlite',
    migrationCount: 0,
  };
  if (db) {
    try {
      db.prepare('SELECT 1').get();
      const row = db.prepare('SELECT COUNT(*) as cnt FROM schema_migrations').get() as { cnt: number };
      databaseStatus = {
        connected: true,
        engine: 'sqlite',
        migrationCount: Number(row.cnt || 0),
      };
    } catch {
      databaseStatus.connected = false;
    }
  }

  return {
    ollama,
    stt,
    database: databaseStatus,
    lastInference: lastLlmTelemetry,
    lastTranscription: lastSttTelemetry,
    resourcePolicy: {
      sequentialInference: config.aiSequentialInference,
      timeoutMs: config.aiExtractionTimeoutMs,
      sttTimeoutMs: config.sttTimeoutMs,
    },
  };
}
