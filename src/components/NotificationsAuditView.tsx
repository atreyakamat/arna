import { useMemo, useState } from 'react';
import { Bell, Check, History, MessageSquareWarning, RefreshCw } from 'lucide-react';
import { AppState } from '../types/database';
import { api } from '../lib/apiClient';
import { formatDateTime } from '../lib/storage';
import { AiStatusPanel } from './AiStatusPanel';

interface NotificationsAuditViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
}

export function NotificationsAuditView({ state, onRefresh }: NotificationsAuditViewProps) {
  const [subTab, setSubTab] = useState<'NOTIFICATIONS' | 'WHATSAPP_LOG' | 'AUDIT'>('NOTIFICATIONS');
  const [sweepMsg, setSweepMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const employeeMap = useMemo(() => new Map(state.employees.map((e) => [e.id, e])), [state.employees]);

  const inApp = useMemo(
    () => state.notifications.filter((n) => n.channel === 'IN_APP'),
    [state.notifications]
  );
  const waSimLog = useMemo(
    () => state.notifications.filter((n) => n.channel === 'WHATSAPP_SIMULATED'),
    [state.notifications]
  );

  const handleRunScheduler = async () => {
    setBusy(true);
    try {
      const res = await api.runScheduler(state.activeUserId);
      setSweepMsg(
        `Scheduler check complete: ${res.recurringCreated} recurring instance(s) generated, ${res.notificationsCreated} new deduplicated alert(s) created.`
      );
      await onRefresh();
    } catch (err) {
      setSweepMsg(err instanceof Error ? err.message : 'Scheduler sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#1C1E21]">Notification Centre &amp; Audit Trail</h2>
          <p className="text-xs text-[#5F6670] mt-0.5">
            Deduplicated in-app alerts, simulated outbound WhatsApp log, and SQLite audit history.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleRunScheduler}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1F4E38] bg-[#EDF4F0] border border-[#C5DDD0] rounded-md hover:bg-[#E1EEE7] self-start sm:self-auto"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Run Reminder Sweep Now
        </button>
      </div>

      {sweepMsg && (
        <div className="p-3 text-xs rounded-md bg-[#EDF4F0] border border-[#C5DDD0] text-[#1F4E38]">
          {sweepMsg}
        </div>
      )}

      <AiStatusPanel userId={state.activeUserId} />

      <div className="flex flex-wrap gap-2 text-xs">
        <button
          type="button"
          onClick={() => setSubTab('NOTIFICATIONS')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border font-medium ${
            subTab === 'NOTIFICATIONS'
              ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
              : 'bg-white text-[#5F6670] border-[#E4E4E7]'
          }`}
        >
          <Bell className="w-3.5 h-3.5" />
          In-App Alerts ({inApp.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('WHATSAPP_LOG')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border font-medium ${
            subTab === 'WHATSAPP_LOG'
              ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
              : 'bg-white text-[#5F6670] border-[#E4E4E7]'
          }`}
        >
          <MessageSquareWarning className="w-3.5 h-3.5" />
          Simulated WhatsApp Outbound Log ({waSimLog.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('AUDIT')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border font-medium ${
            subTab === 'AUDIT'
              ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
              : 'bg-white text-[#5F6670] border-[#E4E4E7]'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          Audit Logs ({state.auditLogs.length})
        </button>
      </div>

      {subTab === 'NOTIFICATIONS' && (
        <section className="bg-white border border-[#E4E4E7] rounded-lg divide-y divide-[#F0F0F2]">
          {inApp.length === 0 ? (
            <p className="p-6 text-xs text-center text-[#5F6670]">No notifications yet.</p>
          ) : (
            inApp.map((n) => (
              <div key={n.id} className="p-4 flex items-start justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
                      {n.category}
                    </span>
                    <span className="font-semibold text-[#1C1E21]">{n.title}</span>
                    {!n.isRead && (
                      <span className="w-2 h-2 rounded-full bg-[#2D6A4F]" title="Unread" />
                    )}
                  </div>
                  <p className="text-[#5F6670]">{n.message}</p>
                  <p className="text-[11px] text-[#5F6670]">
                    Recipient: {n.recipientId ? employeeMap.get(n.recipientId)?.name : 'All'} ·{' '}
                    {formatDateTime(n.createdAt)}
                  </p>
                </div>
                {!n.isRead && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.markNotificationRead(state.activeUserId, n.id);
                      await onRefresh();
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] border border-[#E4E4E7] rounded hover:bg-zinc-50 shrink-0"
                  >
                    <Check className="w-3 h-3" />
                    Mark Read
                  </button>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {subTab === 'WHATSAPP_LOG' && (
        <section className="bg-white border border-[#E4E4E7] rounded-lg divide-y divide-[#F0F0F2]">
          <div className="p-3 bg-amber-50/70 text-xs text-amber-900">
            <strong>Simulated Outbound Log:</strong> These messages demonstrate what would have been dispatched to
            WhatsApp. No live WhatsApp messages were delivered.
          </div>
          {waSimLog.length === 0 ? (
            <p className="p-6 text-xs text-center text-[#5F6670]">No simulated outbound messages yet.</p>
          ) : (
            waSimLog.map((n) => (
              <div key={n.id} className="p-4 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#1C1E21]">{n.title}</span>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                    {n.deliveryStatus}
                  </span>
                </div>
                <p className="text-[#1C1E21]">{n.message}</p>
                <p className="text-[11px] text-[#5F6670]">
                  Target: {n.recipientId ? employeeMap.get(n.recipientId)?.name : 'Management'} ·{' '}
                  {formatDateTime(n.createdAt)}
                </p>
              </div>
            ))
          )}
        </section>
      )}

      {subTab === 'AUDIT' && (
        <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E4E4E7] bg-zinc-50/60 text-[11px] text-[#5F6670] uppercase">
                  <th className="py-2.5 px-4">Time (IST)</th>
                  <th className="py-2.5 px-4">Actor</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Entity</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F2]">
                {state.auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 px-4 text-[#5F6670] whitespace-nowrap">{formatDateTime(a.timestamp)}</td>
                    <td className="py-2 px-4 font-medium">
                      {a.actorId ? employeeMap.get(a.actorId)?.name || a.actorId : 'System'}
                    </td>
                    <td className="py-2 px-4 font-mono text-[11px] text-[#2D6A4F]">{a.action}</td>
                    <td className="py-2 px-4 text-[#5F6670]">
                      {a.entityType} {a.entityId ? `· ${a.entityId}` : ''}
                    </td>
                    <td className="py-2 px-4 text-[11px] text-[#5F6670] max-w-md truncate">
                      {JSON.stringify(a.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
