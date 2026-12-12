import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Lock,
  Paperclip,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { AppState, Task } from '../types/database';
import { api } from '../lib/apiClient';
import { formatDateTime } from '../lib/storage';
import { EmptyState, PriorityBadge, StatusBadge, VerificationBadge } from './ui';

interface VerificationViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
}

export function VerificationView({ state, onRefresh }: VerificationViewProps) {
  const activeUser = state.employees.find((e) => e.id === state.activeUserId) || state.employees[0];
  const employeeMap = useMemo(() => new Map(state.employees.map((e) => [e.id, e])), [state.employees]);
  const propertyMap = useMemo(() => new Map(state.properties.map((p) => [p.id, p])), [state.properties]);

  const [commentByTask, setCommentByTask] = useState<Record<string, string>>({});
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submittedTasks = useMemo(
    () => state.tasks.filter((t) => t.status === 'SUBMITTED'),
    [state.tasks]
  );

  const submittedRecurring = useMemo(
    () => state.recurringInstances.filter((r) => r.status === 'SUBMITTED'),
    [state.recurringInstances]
  );

  const isSupervisor = activeUser.privilege === 'MANAGEMENT' || activeUser.privilege === 'SUPERVISOR';

  const handleDecision = async (task: Task, decision: 'APPROVED' | 'REJECTED' | 'REOPENED') => {
    const comments = (commentByTask[task.id] || '').trim();
    if ((decision === 'REJECTED' || decision === 'REOPENED') && comments.length < 4) {
      setFeedbackMsg({
        type: 'err',
        text: `Please enter reviewer comments before ${decision === 'REJECTED' ? 'rejecting' : 'reopening'} ${task.id}.`,
      });
      return;
    }

    setBusy(true);
    try {
      await api.verifyTask(
        state.activeUserId,
        task.id,
        decision,
        comments || 'Approved after reviewing completion notes and evidence.'
      );
      await onRefresh();
      setFeedbackMsg({
        type: 'ok',
        text: `${task.id} marked ${decision} by ${activeUser.name}.`,
      });
      setCommentByTask((prev) => {
        const copy = { ...prev };
        delete copy[task.id];
        return copy;
      });
    } catch (err) {
      setFeedbackMsg({ type: 'err', text: err instanceof Error ? err.message : 'Verification failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRecurring = async (id: string, decision: 'APPROVED' | 'REOPENED', comments: string) => {
    setBusy(true);
    try {
      await api.verifyRecurring(state.activeUserId, id, decision, comments);
      await onRefresh();
      setFeedbackMsg({ type: 'ok', text: `Recurring checklist ${id} marked ${decision}.` });
    } catch (err) {
      setFeedbackMsg({ type: 'err', text: err instanceof Error ? err.message : 'Verification failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#1C1E21]">Supervisor Verification Queue</h2>
        <p className="text-xs text-[#5F6670] mt-0.5">
          Independent verification enforced on the backend. Submitted tasks require authorized reviewer approval.
        </p>
      </div>

      <div
        className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs ${
          isSupervisor
            ? 'bg-[#EDF4F0]/70 border-[#C5DDD0] text-[#1F4E38]'
            : 'bg-amber-50 border-amber-200 text-amber-900'
        }`}
      >
        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          <strong>Accountability Rule:</strong> Acting as{' '}
          <strong>
            {activeUser.name} ({activeUser.role})
          </strong>
          . Employees cannot verify their own work (enforced by Express API).{' '}
          {!isSupervisor &&
            'Your current demo role is EMPLOYEE — switch to Arpan, Sanjeev, or Admin Lead in the top bar to verify tasks.'}
        </div>
      </div>

      {feedbackMsg && (
        <div
          className={`p-3 rounded-md border text-xs ${
            feedbackMsg.type === 'ok'
              ? 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {feedbackMsg.text}
        </div>
      )}

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-[#1C1E21]">
          Submitted Tasks Awaiting Review ({submittedTasks.length})
        </h3>

        {submittedTasks.length === 0 ? (
          <EmptyState
            icon={<ClipboardCheck className="w-6 h-6" />}
            title="Verification queue is clear"
            description="All submitted tasks have been reviewed."
          />
        ) : (
          <div className="space-y-3">
            {submittedTasks.map((task) => {
              const assignee = employeeMap.get(task.assigneeId);
              const property = propertyMap.get(task.propertyId);
              const isSelfTask = task.assigneeId === activeUser.id;
              const canVerify = isSupervisor && !isSelfTask;

              return (
                <div
                  key={task.id}
                  className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 border-b border-[#F0F0F2] pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[#2D6A4F]">{task.id}</span>
                        <StatusBadge status={task.status} />
                        <PriorityBadge priority={task.priority} />
                        <VerificationBadge status={task.verificationStatus} />
                      </div>
                      <h4 className="text-sm font-semibold text-[#1C1E21] mt-1">{task.title}</h4>
                      <p className="text-xs text-[#5F6670] mt-0.5">
                        Assigned to <strong>{assignee?.name}</strong> · {property?.name} · Submitted{' '}
                        {formatDateTime(task.submittedAt)}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 bg-zinc-50 border border-[#E4E4E7] rounded-md">
                      <p className="text-[11px] font-medium text-[#5F6670] uppercase tracking-wider mb-1">
                        Completion Notes
                      </p>
                      <p className="text-[#1C1E21] leading-relaxed">
                        {task.completionNotes || 'No notes provided.'}
                      </p>
                    </div>

                    <div className="p-3 bg-zinc-50 border border-[#E4E4E7] rounded-md">
                      <p className="text-[11px] font-medium text-[#5F6670] uppercase tracking-wider mb-1">
                        Submitted Evidence
                      </p>
                      {task.evidence ? (
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2">
                            <Paperclip className="w-3.5 h-3.5 text-[#2D6A4F] mt-0.5 shrink-0" />
                            <div>
                              <p className="font-medium text-[#1C1E21]">{task.evidence.fileName}</p>
                              <p className="text-[11px] text-[#5F6670] mt-0.5">{task.evidence.summary}</p>
                            </div>
                          </div>
                          {task.evidence.hasStoredFile && (
                            <a
                              href={`/api/evidence/${task.evidence.id}/file?userId=${encodeURIComponent(state.activeUserId)}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[11px] text-[#2D6A4F] font-medium hover:underline whitespace-nowrap"
                            >
                              Open →
                            </a>
                          )}
                        </div>
                      ) : (
                        <p className="text-[#5F6670]">No attachment provided.</p>
                      )}
                    </div>
                  </div>

                  {isSelfTask && (
                    <div className="p-2.5 rounded bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      Self-verification blocked: {activeUser.name} cannot approve or reject their own task.
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={commentByTask[task.id] || ''}
                      onChange={(e) =>
                        setCommentByTask((prev) => ({ ...prev, [task.id]: e.target.value }))
                      }
                      placeholder="Reviewer comments (required for Reject or Reopen)..."
                      disabled={!canVerify}
                      className="flex-1 px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-md disabled:bg-zinc-50"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={!canVerify || busy}
                        onClick={() => handleDecision(task, 'APPROVED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D] disabled:opacity-40"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={!canVerify || busy}
                        onClick={() => handleDecision(task, 'REOPENED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 disabled:opacity-40"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reopen
                      </button>
                      <button
                        type="button"
                        disabled={!canVerify || busy}
                        onClick={() => handleDecision(task, 'REJECTED')}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-md hover:bg-rose-100 disabled:opacity-40"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {submittedRecurring.length > 0 && (
        <section className="space-y-2.5">
          <h3 className="text-sm font-semibold text-[#1C1E21]">
            Recurring Checklists Awaiting Verification ({submittedRecurring.length})
          </h3>
          {submittedRecurring.map((entry) => {
            const emp = employeeMap.get(entry.employeeId);
            const isSelf = entry.employeeId === activeUser.id;
            const canVerify = isSupervisor && !isSelf;
            return (
              <div
                key={entry.id}
                className="bg-white border border-[#E4E4E7] rounded-lg p-4 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[#1C1E21]">
                    {entry.templateCode} Checklist ({entry.date})
                  </p>
                  <span className="text-[#5F6670]">Submitted by {emp?.name}</span>
                </div>
                {entry.templateCode === 'RR01' ? (
                  <p className="text-[#1C1E21]">
                    Calls: {entry.callCount} · Callbacks: {entry.callbackCount} · Pending:{' '}
                    {entry.pendingCallbackCount} — {entry.callbackSummary}
                  </p>
                ) : (
                  <p className="text-[#1C1E21]">
                    Exceptions: {entry.exceptionsRecorded || 'None'} · Reviewed Records:{' '}
                    {entry.reviewedRecordCount}
                  </p>
                )}
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={!canVerify || busy}
                    onClick={() => handleVerifyRecurring(entry.id, 'REOPENED', 'Follow-up required.')}
                    className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-md disabled:opacity-40"
                  >
                    Reopen {entry.templateCode}
                  </button>
                  <button
                    type="button"
                    disabled={!canVerify || busy}
                    onClick={() => handleVerifyRecurring(entry.id, 'APPROVED', 'Checklist verified.')}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md disabled:opacity-40"
                  >
                    Verify {entry.templateCode}
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}

      <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E4E4E7] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#1C1E21]">Verification History</h3>
          <span className="text-[11px] text-[#5F6670]">{state.verificationHistory.length} decision(s)</span>
        </div>
        {state.verificationHistory.length === 0 ? (
          <p className="text-xs text-[#5F6670] p-4">No verification decisions recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E4E4E7] text-[11px] font-medium text-[#5F6670] uppercase tracking-wider bg-zinc-50/60">
                  <th className="py-2.5 px-4">Entity</th>
                  <th className="py-2.5 px-4">Reviewer</th>
                  <th className="py-2.5 px-4">Decision</th>
                  <th className="py-2.5 px-4">Timestamp (IST)</th>
                  <th className="py-2.5 px-4">Comments</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F2] text-xs">
                {state.verificationHistory.map((ver) => (
                  <tr key={ver.id}>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-[#1C1E21]">{ver.taskId}</td>
                    <td className="py-2.5 px-4">{employeeMap.get(ver.reviewerId)?.name || ver.reviewerId}</td>
                    <td className="py-2.5 px-4">
                      <VerificationBadge status={ver.decision} />
                    </td>
                    <td className="py-2.5 px-4 text-[#5F6670] whitespace-nowrap">
                      {formatDateTime(ver.verifiedAt)}
                    </td>
                    <td className="py-2.5 px-4 text-[#1C1E21]">{ver.comments}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
