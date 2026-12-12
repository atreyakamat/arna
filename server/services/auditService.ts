import crypto from 'crypto';
import Database from 'better-sqlite3';
import { nowUtcIso } from '../utils/time';

export function writeAuditLog(
  db: Database.Database,
  params: {
    actorId: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    details?: Record<string, unknown>;
  }
): string {
  const id = `aud-${crypto.randomUUID().slice(0, 12)}`;
  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.actorId,
    params.action,
    params.entityType,
    params.entityId ?? null,
    JSON.stringify(params.details ?? {}),
    nowUtcIso()
  );
  return id;
}
