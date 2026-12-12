import crypto from 'crypto';
import Database from 'better-sqlite3';
import { nowUtcIso } from '../utils/time';

export interface NotificationInput {
  dedupeKey: string;
  recipientId: string | null;
  category: string;
  title: string;
  message: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  alsoSimulateWhatsApp?: boolean;
}

export function createNotificationIdempotent(
  db: Database.Database,
  input: NotificationInput
): { createdInApp: boolean; createdWhatsAppSim: boolean } {
  const now = nowUtcIso();
  const inAppRes = db
    .prepare(
      `INSERT OR IGNORE INTO notifications (
        id, dedupe_key, recipient_id, category, title, message,
        related_entity_type, related_entity_id, channel, delivery_status, is_read, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'IN_APP', 'CREATED', 0, ?)`
    )
    .run(
      `notif-${crypto.randomUUID().slice(0, 10)}`,
      input.dedupeKey,
      input.recipientId,
      input.category,
      input.title,
      input.message,
      input.relatedEntityType ?? null,
      input.relatedEntityId ?? null,
      now
    );

  let createdWa = false;
  if (input.alsoSimulateWhatsApp) {
    const waRes = db
      .prepare(
        `INSERT OR IGNORE INTO notifications (
          id, dedupe_key, recipient_id, category, title, message,
          related_entity_type, related_entity_id, channel, delivery_status, is_read, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'WHATSAPP_SIMULATED', 'SIMULATED_SENT', 0, ?)`
      )
      .run(
        `notif-wa-${crypto.randomUUID().slice(0, 10)}`,
        `WA_SIM:${input.dedupeKey}`,
        input.recipientId,
        input.category,
        `[WhatsApp Sim] ${input.title}`,
        `[SIMULATED OUTBOUND — NOT SENT TO LIVE WHATSAPP] ${input.message}`,
        input.relatedEntityType ?? null,
        input.relatedEntityId ?? null,
        now
      );
    createdWa = waRes.changes > 0;
  }

  return {
    createdInApp: inAppRes.changes > 0,
    createdWhatsAppSim: createdWa,
  };
}
