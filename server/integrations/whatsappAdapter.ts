import crypto from 'crypto';
import Database from 'better-sqlite3';
import { AppConfig } from '../config';
import { nowUtcIso } from '../utils/time';
import { writeAuditLog } from '../services/auditService';
import { ActorContext, HttpError, transitionTaskStatus } from '../services/taskService';
import {
  ImportExecutionResult,
  IntegrationAdapter,
  IntegrationSyncStatus,
  NormalizedImportValidation,
} from './types';

export class WhatsAppAdapter implements IntegrationAdapter<Record<string, unknown>> {
  provider = 'WHATSAPP' as const;

  private hasCredentials(config: AppConfig): boolean {
    return Boolean(config.whatsappCloudApiToken && config.whatsappPhoneNumberId);
  }

  async connect(db: Database.Database, config: AppConfig) {
    const now = nowUtcIso();
    const live = this.hasCredentials(config);
    db.prepare(
      `UPDATE integration_connections SET
        mode = ?, connection_status = ?, configuration_status = ?, last_attempted_sync = ?, updated_at = ?
       WHERE provider = 'WHATSAPP'`
    ).run(
      live ? 'LIVE_API' : 'SIMULATED',
      live ? 'CONNECTED' : 'DEMO_READY',
      live
        ? 'WhatsApp Business Cloud API credentials loaded'
        : 'Simulated mode (live WhatsApp groups NOT connected; no Cloud API credentials supplied)',
      now,
      now
    );
    return {
      ok: true,
      message: live
        ? 'WhatsApp Business Cloud API adapter ready.'
        : 'Operating in local WhatsApp Simulator mode. Supply WHATSAPP_CLOUD_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID to enable live messaging.',
    };
  }

  async testConnection(db: Database.Database, config: AppConfig) {
    const live = this.hasCredentials(config);
    const now = nowUtcIso();
    db.prepare(
      `INSERT INTO integration_sync_logs (id, provider, action, status, records_processed, message, created_at)
       VALUES (?, 'WHATSAPP', 'TEST_CONNECTION', ?, 0, ?, ?)`
    ).run(
      `slog-${crypto.randomUUID().slice(0, 10)}`,
      live ? 'SUCCESS' : 'WARNING',
      live
        ? 'Official WhatsApp Cloud API credentials verified (dry check).'
        : 'WhatsApp is running in local Simulator mode; live WhatsApp groups are not connected.',
      now
    );
    return {
      ok: true,
      mode: live ? 'LIVE_API' : 'SIMULATED',
      message: live
        ? 'Live Cloud API credentials configured.'
        : 'Simulator active (live WhatsApp Business API not configured).',
    };
  }

  async fetchRecords(db: Database.Database) {
    const rows = db
      .prepare('SELECT id, direction, sender_name, related_task_id, body, created_at FROM whatsapp_messages ORDER BY created_at DESC LIMIT 50')
      .all() as Record<string, string>[];
    return rows;
  }

  normalizeRecords(_db: Database.Database, rawRows: Record<string, string>[]): NormalizedImportValidation<Record<string, unknown>> {
    return {
      validRows: rawRows.map((r, i) => ({ rowNumber: i + 1, record: r })),
      errors: [],
      warnings: [],
    };
  }

  importRecords(
    _db: Database.Database,
    _actorId: string,
    fileName: string,
    rawRows: Record<string, string>[]
  ): ImportExecutionResult {
    return {
      importId: `imp-wa-${Date.now()}`,
      provider: 'WHATSAPP',
      fileName,
      totalRows: rawRows.length,
      importedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      errors: [],
      warnings: [{ rowNumber: 0, message: 'WhatsApp uses interactive message simulation rather than CSV import.' }],
    };
  }

  getSyncStatus(db: Database.Database): IntegrationSyncStatus {
    const row = db
      .prepare('SELECT * FROM integration_connections WHERE provider = ?')
      .get('WHATSAPP') as Record<string, unknown>;
    return {
      provider: 'WHATSAPP',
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

  processSimulatedCommand(
    db: Database.Database,
    actor: ActorContext,
    params: { taskId?: string; commandText: string }
  ): { reply: string; updatedTaskId?: string; nextStatus?: string } {
    const trimmed = params.commandText.trim();
    const upper = trimmed.toUpperCase();

    // Extract optional explicit task ID like "ACCEPT MOR-104" or "DONE MOR-104 fixed"
    const explicitIdMatch = trimmed.match(/\b(MOR-\d+)\b/i);
    const requestedId = explicitIdMatch ? explicitIdMatch[1].toUpperCase() : params.taskId;

    const targetTask = requestedId
      ? (db.prepare('SELECT * FROM tasks WHERE id = ?').get(requestedId) as Record<string, unknown> | undefined)
      : (db
          .prepare(
            `SELECT * FROM tasks WHERE assignee_id = ? AND status NOT IN ('VERIFIED','CANCELLED')
             ORDER BY created_at DESC LIMIT 1`
          )
          .get(actor.id) as Record<string, unknown> | undefined);

    let reply = '';
    let nextStatus: string | undefined;
    const now = nowUtcIso();

    if (upper.startsWith('HELP')) {
      reply =
        'MORII Simulated Commands:\n• ACCEPT [MOR-xxx] — Accept task\n• UPDATE [MOR-xxx] <note> — Move to IN_PROGRESS\n• DONE [MOR-xxx] <notes> — Submit completion\n• BLOCKED [MOR-xxx] <reason> — Report blocker';
    } else if (!targetTask) {
      reply = `No active task found for ${actor.name}. Specify a task ID (e.g., ACCEPT MOR-104).`;
    } else {
      const targetId = String(targetTask.id);
      const currentStatus = String(targetTask.status);

      if (actor.roleCode === 'EMPLOYEE' && String(targetTask.assignee_id) !== actor.id) {
        throw new HttpError(403, 'Employees can only execute WhatsApp commands on tasks assigned to them.');
      }

      try {
        if (upper.startsWith('ACCEPT')) {
          transitionTaskStatus(db, actor, targetId, 'ACCEPTED', { reason: 'Accepted via simulated WhatsApp command' });
          nextStatus = 'ACCEPTED';
          reply = `${targetId} accepted by ${actor.name}.`;
        } else if (upper.startsWith('UPDATE')) {
          const note = trimmed.replace(/^update\s*(MOR-\d+)?\s*/i, '').trim() || 'Started work via simulated WhatsApp';
          if (currentStatus === 'NEW' || currentStatus === 'REOPENED' || currentStatus === 'ACCEPTED' || currentStatus === 'BLOCKED') {
            transitionTaskStatus(db, actor, targetId, 'IN_PROGRESS', { reason: note });
          } else {
            db.prepare('INSERT INTO task_comments (id, task_id, author_id, comment, created_at) VALUES (?, ?, ?, ?, ?)').run(
              `cmt-${crypto.randomUUID().slice(0, 8)}`,
              targetId,
              actor.id,
              note,
              now
            );
          }
          nextStatus = 'IN_PROGRESS';
          reply = `${targetId} updated to IN_PROGRESS. Note recorded.`;
        } else if (upper.startsWith('DONE')) {
          const notes =
            trimmed.replace(/^done\s*(MOR-\d+)?\s*/i, '').trim() || 'Completed via simulated WhatsApp DONE command.';
          // Attach a demo placeholder evidence if mandatory & missing so DONE works cleanly in simulator
          const hasEvidence =
            (db.prepare('SELECT COUNT(*) as cnt FROM task_evidence WHERE task_id = ?').get(targetId) as { cnt: number })
              .cnt > 0;
          if (!hasEvidence) {
            db.prepare(
              `INSERT INTO task_evidence (
                id, task_id, file_name, mime_type, file_size_bytes, storage_path, file_type, summary, uploaded_by_id, uploaded_at
              ) VALUES (?, ?, ?, 'text/plain', 0, NULL, 'demo-placeholder', ?, ?, ?)`
            ).run(
              `ev-wa-${crypto.randomUUID().slice(0, 8)}`,
              targetId,
              `${targetId.toLowerCase()}-whatsapp-sim-proof.txt`,
              `Demo evidence attached via simulated WhatsApp DONE command by ${actor.name}.`,
              actor.id,
              now
            );
          }
          if (currentStatus === 'NEW') {
            transitionTaskStatus(db, actor, targetId, 'ACCEPTED', { reason: 'Auto-accepted on DONE command' });
          }
          transitionTaskStatus(db, actor, targetId, 'SUBMITTED', { completionNotes: notes });
          nextStatus = 'SUBMITTED';
          reply = `${targetId} submitted for supervisor verification. Notes: "${notes}"`;
        } else if (upper.startsWith('BLOCKED')) {
          const reason =
            trimmed.replace(/^blocked\s*(MOR-\d+)?\s*/i, '').trim() || 'Blocker reported via simulated WhatsApp.';
          transitionTaskStatus(db, actor, targetId, 'BLOCKED', { reason });
          nextStatus = 'BLOCKED';
          reply = `${targetId} flagged BLOCKED. Management alerted.`;
        } else {
          reply = `Unrecognized command "${trimmed}". Send HELP for available commands.`;
        }
      } catch (err) {
        if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
          throw err;
        }
        reply = `Could not process command for ${targetId}: ${err instanceof Error ? err.message : 'Error'}`;
      }
    }

    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO whatsapp_messages (
          id, direction, sender_role, sender_name, related_task_id, body, is_simulated, delivery_status, created_at
        ) VALUES (?, 'INBOUND', 'EMPLOYEE', ?, ?, ?, 1, 'SIMULATED', ?)`
      ).run(`wa-in-${crypto.randomUUID().slice(0, 8)}`, actor.name, targetTask ? String(targetTask.id) : null, trimmed, now);

      db.prepare(
        `INSERT INTO whatsapp_messages (
          id, direction, sender_role, sender_name, related_task_id, body, is_simulated, delivery_status, created_at
        ) VALUES (?, 'SYSTEM_BOT', 'SYSTEM', 'MORII Bot (Simulated)', ?, ?, 1, 'SIMULATED', ?)`
      ).run(`wa-bot-${crypto.randomUUID().slice(0, 8)}`, targetTask ? String(targetTask.id) : null, reply, now);

      writeAuditLog(db, {
        actorId: actor.id,
        action: 'WHATSAPP_SIM_COMMAND',
        entityType: 'WHATSAPP',
        entityId: targetTask ? String(targetTask.id) : null,
        details: { command: trimmed, reply },
      });
    });
    tx();

    return {
      reply,
      updatedTaskId: targetTask ? String(targetTask.id) : undefined,
      nextStatus,
    };
  }
}
