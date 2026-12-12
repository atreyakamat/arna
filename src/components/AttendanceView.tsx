import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileCheck2,
  History,
  Info,
  LogIn,
  LogOut,
} from 'lucide-react';
import { AppState, AttendanceRecord } from '../types/database';
import { api } from '../lib/apiClient';
import { formatDateTime, formatTimeOnly, toLocalDateTimeInputValue } from '../lib/storage';
import { Modal } from './ui';

interface AttendanceViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
}

export function AttendanceView({ state, onRefresh }: AttendanceViewProps) {
  const today = state.todayIst;
  const activeEmployee = state.employees.find((e) => e.id === state.activeUserId) || state.employees[0];
  const employeeMap = useMemo(() => new Map(state.employees.map((e) => [e.id, e])), [state.employees]);
  const propertyMap = useMemo(() => new Map(state.properties.map((p) => [p.id, p])), [state.properties]);

  const [selectedPropertyId, setSelectedPropertyId] = useState(state.properties[0]?.id || 'prop-office');
  const [attMessage, setAttMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const activeEmployeeTasks = useMemo(
    () => state.tasks.filter((t) => t.assigneeId === activeEmployee.id && t.status !== 'CANCELLED'),
    [state.tasks, activeEmployee.id]
  );

  const [completedTaskIds, setCompletedTaskIds] = useState<string[]>(() =>
    activeEmployeeTasks
      .filter((t) => t.status === 'SUBMITTED' || t.status === 'VERIFIED')
      .map((t) => t.id)
  );
  const [pendingTaskIds, setPendingTaskIds] = useState<string[]>(() =>
    activeEmployeeTasks
      .filter((t) => ['NEW', 'ACCEPTED', 'IN_PROGRESS', 'BLOCKED', 'REOPENED'].includes(t.status))
      .map((t) => t.id)
  );
  const [blockers, setBlockers] = useState('');
  const [workSummary, setWorkSummary] = useState('');
  const [reportStatusMsg, setReportStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const [correctionTarget, setCorrectionTarget] = useState<AttendanceRecord | null>(null);

  const myTodayAttendance = useMemo(
    () => state.attendance.find((a) => a.employeeId === activeEmployee.id && a.date === today) || null,
    [state.attendance, activeEmployee.id, today]
  );

  const myTodayReport = useMemo(
    () => state.dailyReports.find((r) => r.employeeId === activeEmployee.id && r.date === today) || null,
    [state.dailyReports, activeEmployee.id, today]
  );

  const managementExceptions = useMemo(() => {
    const todayCheckInMap = new Map(
      state.attendance.filter((a) => a.date === today).map((a) => [a.employeeId, a])
    );
    const todayReportSet = new Set(
      state.dailyReports.filter((r) => r.date === today).map((r) => r.employeeId)
    );

    const missingCheckIns = state.employees.filter((e) => !todayCheckInMap.get(e.id)?.checkInAt);
    const missingCheckOuts = state.attendance.filter((a) => a.checkInAt && !a.checkOutAt && a.date !== today);
    const missingReports = state.employees.filter((e) => !todayReportSet.has(e.id));
    const lateCheckIns = state.attendance.filter((a) => a.date === today && a.isLateCheckIn);

    return { missingCheckIns, missingCheckOuts, missingReports, lateCheckIns };
  }, [state.attendance, state.dailyReports, state.employees, today]);

  const toggleTaskSelection = (list: string[], setList: (v: string[]) => void, taskId: string) => {
    if (list.includes(taskId)) setList(list.filter((id) => id !== taskId));
    else setList([...list, taskId]);
  };

  const handleCheckInClick = async () => {
    setBusy(true);
    try {
      await api.checkIn(state.activeUserId, selectedPropertyId);
      await onRefresh();
      setAttMessage({ type: 'ok', text: `Checked in (UTC timestamp persisted, displayed in IST).` });
    } catch (err) {
      setAttMessage({ type: 'err', text: err instanceof Error ? err.message : 'Check-in failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckOutClick = async () => {
    setBusy(true);
    try {
      await api.checkOut(state.activeUserId);
      await onRefresh();
      setAttMessage({ type: 'ok', text: `Checked out (UTC timestamp persisted, displayed in IST).` });
    } catch (err) {
      setAttMessage({ type: 'err', text: err instanceof Error ? err.message : 'Check-out failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workSummary.trim() || workSummary.trim().length < 6) {
      setReportStatusMsg({ type: 'err', text: 'Please add a short work summary (at least 6 characters).' });
      return;
    }
    setBusy(true);
    try {
      await api.submitDailyReport(state.activeUserId, {
        completedTaskIds,
        pendingTaskIds,
        blockers: blockers.trim() || 'None',
        workSummary: workSummary.trim(),
      });
      await onRefresh();
      setReportStatusMsg({ type: 'ok', text: 'Daily work report persisted to SQLite.' });
      setWorkSummary('');
      setBlockers('');
    } catch (err) {
      setReportStatusMsg({ type: 'err', text: err instanceof Error ? err.message : 'Submit failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#1C1E21]">Attendance &amp; Daily Work Reports</h2>
        <p className="text-xs text-[#5F6670] mt-0.5">
          UTC-stored shift logging (displayed in Asia/Kolkata IST) and separate daily task output reporting.
        </p>
      </div>

      <div className="flex items-start gap-2.5 p-3 bg-[#EDF4F0]/70 border border-[#C5DDD0] rounded-lg text-xs text-[#1F4E38]">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          <strong>Attendance ≠ Productivity:</strong> Shift check-in/check-out records track{' '}
          <em>presence &amp; reporting times</em>, while Daily Work Reports track{' '}
          <em>completed task IDs, pending work, and blockers</em>. Silent timestamp editing is disabled; any
          correction requires a logged reason.
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#2D6A4F]" />
              <div>
                <h3 className="text-sm font-semibold text-[#1C1E21]">1. Attendance (Presence &amp; Timings)</h3>
                <p className="text-[11px] text-[#5F6670]">Acting as {activeEmployee.name} · {today} (IST)</p>
              </div>
            </div>
          </div>

          {attMessage && (
            <div
              className={`p-2.5 text-xs rounded border ${
                attMessage.type === 'ok'
                  ? 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {attMessage.text}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 bg-zinc-50 border border-[#E4E4E7] rounded-md p-3 text-xs">
            <div>
              <p className="text-[11px] text-[#5F6670]">Today&apos;s Check-In</p>
              <p className="font-semibold text-[#1C1E21] mt-0.5">
                {myTodayAttendance?.checkInAt ? formatTimeOnly(myTodayAttendance.checkInAt) : 'Not checked in'}
                {myTodayAttendance?.isLateCheckIn && (
                  <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                    Late
                  </span>
                )}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-[#5F6670]">Today&apos;s Check-Out</p>
              <p className="font-semibold text-[#1C1E21] mt-0.5">
                {myTodayAttendance?.checkOutAt ? formatTimeOnly(myTodayAttendance.checkOutAt) : 'Not checked out'}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-[#1C1E21] mb-1">
                Location / Property for Shift
              </label>
              <select
                value={selectedPropertyId}
                onChange={(e) => setSelectedPropertyId(e.target.value)}
                disabled={Boolean(myTodayAttendance?.checkInAt)}
                className="w-full px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded-md bg-white disabled:bg-zinc-50"
              >
                {state.properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCheckInClick}
                disabled={busy || Boolean(myTodayAttendance?.checkInAt)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D] disabled:opacity-40"
              >
                <LogIn className="w-3.5 h-3.5" />
                Check In Now
              </button>

              <button
                type="button"
                onClick={handleCheckOutClick}
                disabled={busy || !myTodayAttendance?.checkInAt || Boolean(myTodayAttendance?.checkOutAt)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50 disabled:opacity-40"
              >
                <LogOut className="w-3.5 h-3.5" />
                Check Out Now
              </button>
            </div>
          </div>
        </section>

        <section className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E4E4E7] pb-3">
            <div className="flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-[#2D6A4F]" />
              <div>
                <h3 className="text-sm font-semibold text-[#1C1E21]">2. Daily Work Report (Output)</h3>
                <p className="text-[11px] text-[#5F6670]">
                  {myTodayReport
                    ? `Submitted today at ${formatTimeOnly(myTodayReport.submittedAt)}`
                    : `Pending submission for ${activeEmployee.name}`}
                </p>
              </div>
            </div>
          </div>

          {reportStatusMsg && (
            <div
              className={`p-2.5 text-xs rounded border ${
                reportStatusMsg.type === 'ok'
                  ? 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {reportStatusMsg.text}
            </div>
          )}

          <form onSubmit={handleReportSubmit} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">Completed Task IDs</label>
                <div className="border border-[#E4E4E7] rounded-md p-2 max-h-24 overflow-y-auto space-y-1 bg-zinc-50/50">
                  {activeEmployeeTasks.length === 0 ? (
                    <p className="text-[11px] text-[#5F6670]">No tasks assigned.</p>
                  ) : (
                    activeEmployeeTasks.map((t) => (
                      <label key={`c-${t.id}`} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={completedTaskIds.includes(t.id)}
                          onChange={() => toggleTaskSelection(completedTaskIds, setCompletedTaskIds, t.id)}
                          className="accent-[#2D6A4F]"
                        />
                        <span className="font-mono text-[11px]">{t.id}</span>
                        <span className="truncate text-[11px] text-[#5F6670]">{t.title}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>

              <div>
                <label className="block font-medium text-[#1C1E21] mb-1">Pending Tasks</label>
                <div className="border border-[#E4E4E7] rounded-md p-2 max-h-24 overflow-y-auto space-y-1 bg-zinc-50/50">
                  {activeEmployeeTasks.length === 0 ? (
                    <p className="text-[11px] text-[#5F6670]">No tasks assigned.</p>
                  ) : (
                    activeEmployeeTasks.map((t) => (
                      <label key={`p-${t.id}`} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={pendingTaskIds.includes(t.id)}
                          onChange={() => toggleTaskSelection(pendingTaskIds, setPendingTaskIds, t.id)}
                          className="accent-[#2D6A4F]"
                        />
                        <span className="font-mono text-[11px]">{t.id}</span>
                        <span className="truncate text-[11px] text-[#5F6670]">{t.title}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Blockers (if any)</label>
              <input
                type="text"
                value={blockers}
                onChange={(e) => setBlockers(e.target.value)}
                placeholder="e.g., Waiting on electrician parts or None"
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
              />
            </div>

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Short Work Summary *</label>
              <textarea
                rows={2}
                value={workSummary}
                onChange={(e) => setWorkSummary(e.target.value)}
                placeholder="Concise summary of today's completed deliverables..."
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
                required
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                <FileCheck2 className="w-3.5 h-3.5" />
                Submit Daily Report
              </button>
            </div>
          </form>
        </section>
      </div>

      <section className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700" />
          <h3 className="text-sm font-semibold text-[#1C1E21]">Management Attendance &amp; Reporting Exceptions</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <ExceptionBox
            title="Missing Check-Ins (Today)"
            count={managementExceptions.missingCheckIns.length}
            items={managementExceptions.missingCheckIns.map((e) => e.name)}
          />
          <ExceptionBox
            title="Missing Check-Outs (Prior Days)"
            count={managementExceptions.missingCheckOuts.length}
            items={managementExceptions.missingCheckOuts.map(
              (a) => `${employeeMap.get(a.employeeId)?.name || a.employeeId} (${a.date})`
            )}
          />
          <ExceptionBox
            title="Missing Work Reports (Today)"
            count={managementExceptions.missingReports.length}
            items={managementExceptions.missingReports.map((e) => e.name)}
          />
          <ExceptionBox
            title="Late Reporting (After 09:30 IST)"
            count={managementExceptions.lateCheckIns.length}
            items={managementExceptions.lateCheckIns.map(
              (a) => `${employeeMap.get(a.employeeId)?.name || a.employeeId} (${formatTimeOnly(a.checkInAt)})`
            )}
          />
        </div>
      </section>

      <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E4E4E7] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#1C1E21]">Attendance Log &amp; Correction Audit Trail</h3>
          <span className="text-[11px] text-[#5F6670]">{state.attendance.length} record(s)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E4E4E7] text-[11px] font-medium text-[#5F6670] uppercase tracking-wider bg-zinc-50/60">
                <th className="py-2.5 px-4">Employee</th>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Property</th>
                <th className="py-2.5 px-4">Check-In (IST)</th>
                <th className="py-2.5 px-4">Check-Out (IST)</th>
                <th className="py-2.5 px-4">Status / Audit</th>
                <th className="py-2.5 px-4 text-right">Correction</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F0F2] text-xs">
              {state.attendance.map((rec) => (
                <tr key={rec.id} className="hover:bg-zinc-50/70">
                  <td className="py-2.5 px-4 font-medium text-[#1C1E21]">
                    {employeeMap.get(rec.employeeId)?.name || rec.employeeId}
                  </td>
                  <td className="py-2.5 px-4 text-[#5F6670] whitespace-nowrap">{rec.date}</td>
                  <td className="py-2.5 px-4 text-[#5F6670] whitespace-nowrap">
                    {propertyMap.get(rec.propertyId)?.name || '—'}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    {formatTimeOnly(rec.checkInAt)}
                    {rec.isLateCheckIn && (
                      <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                        Late
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    {rec.checkOutAt ? (
                      formatTimeOnly(rec.checkOutAt)
                    ) : (
                      <span className="text-rose-700 text-[11px]">Missing Check-Out</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4">
                    {rec.corrections.length > 0 ? (
                      <div className="space-y-1">
                        {rec.corrections.map((c) => (
                          <p key={c.id} className="text-[11px] text-amber-800 flex items-start gap-1">
                            <History className="w-3 h-3 mt-0.5 shrink-0" />
                            <span>
                              {c.field === 'checkInAt' ? 'In' : 'Out'} corrected (
                              {employeeMap.get(c.correctedById)?.name || 'Admin'}): &ldquo;{c.reason}&rdquo;
                            </span>
                          </p>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] text-[#2D6A4F] inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Unedited system log
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setCorrectionTarget(rec)}
                      className="px-2.5 py-1 text-[11px] font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded hover:bg-zinc-50"
                    >
                      Log Correction
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E4E4E7] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#1C1E21]">Submitted Daily Work Reports</h3>
          <span className="text-[11px] text-[#5F6670]">{state.dailyReports.length} report(s)</span>
        </div>
        <div className="divide-y divide-[#F0F0F2] text-xs">
          {state.dailyReports.map((rep) => (
            <div key={rep.id} className="p-4 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-[#1C1E21]">
                    {employeeMap.get(rep.employeeId)?.name || rep.employeeId}
                  </span>
                  <span className="text-[11px] text-[#5F6670]">
                    {rep.date} · Submitted {formatDateTime(rep.submittedAt)}
                  </span>
                  {rep.reviewedByAdmin && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#EDF4F0] text-[#1F4E38] border border-[#C5DDD0]">
                      Reviewed by Admin
                    </span>
                  )}
                </div>
                <p className="text-[#1C1E21]">{rep.workSummary}</p>
                <p className="text-[11px] text-[#5F6670]">
                  Completed IDs: {rep.completedTaskIds.length ? rep.completedTaskIds.join(', ') : 'None'} ·
                  Pending IDs: {rep.pendingTaskIds.length ? rep.pendingTaskIds.join(', ') : 'None'} · Blockers:{' '}
                  {rep.blockers || 'None'}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {correctionTarget && (
        <CorrectionModal
          record={correctionTarget}
          employeeName={employeeMap.get(correctionTarget.employeeId)?.name || correctionTarget.employeeId}
          onClose={() => setCorrectionTarget(null)}
          onSubmit={async (payload) => {
            try {
              await api.correctAttendance(state.activeUserId, payload.recordId, {
                field: payload.field,
                newTimestampIso: payload.newTimestampIso,
                reason: payload.reason,
              });
              await onRefresh();
              setCorrectionTarget(null);
              return { ok: true };
            } catch (err) {
              return { ok: false, error: err instanceof Error ? err.message : 'Correction failed' };
            }
          }}
        />
      )}
    </div>
  );
}

function ExceptionBox({ title, count, items }: { title: string; count: number; items: string[] }) {
  return (
    <div className="p-3 rounded-md border border-[#E4E4E7] bg-zinc-50/60">
      <div className="flex items-center justify-between">
        <span className="font-medium text-[#1C1E21]">{title}</span>
        <span
          className={`px-1.5 py-0.5 text-[11px] font-semibold rounded ${
            count > 0 ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-zinc-100 text-zinc-600'
          }`}
        >
          {count}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] text-[#5F6670] mt-2">None</p>
      ) : (
        <ul className="mt-2 space-y-1 text-[11px] text-[#5F6670]">
          {items.map((item, idx) => (
            <li key={idx} className="truncate">
              • {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CorrectionModal({
  record,
  employeeName,
  onClose,
  onSubmit,
}: {
  record: AttendanceRecord;
  employeeName: string;
  onClose: () => void;
  onSubmit: (payload: {
    recordId: string;
    field: 'checkInAt' | 'checkOutAt';
    newTimestampIso: string;
    reason: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [field, setField] = useState<'checkInAt' | 'checkOutAt'>(
    record.checkOutAt ? 'checkOutAt' : 'checkInAt'
  );
  const [newTime, setNewTime] = useState(
    toLocalDateTimeInputValue(
      (field === 'checkInAt' ? record.checkInAt : record.checkOutAt) || `${record.date}T18:00:00`
    )
  );
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim() || reason.trim().length < 5) {
      setError('A clear correction reason (minimum 5 characters) is mandatory.');
      return;
    }
    if (!newTime) {
      setError('Select the corrected date and time.');
      return;
    }
    setBusy(true);
    const res = await onSubmit({
      recordId: record.id,
      field,
      newTimestampIso: new Date(newTime).toISOString(),
      reason: reason.trim(),
    });
    setBusy(false);
    if (!res.ok) setError(res.error || 'Could not save correction.');
  };

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={`Audit-Logged Timestamp Correction — ${employeeName}`}
      subtitle={`Date: ${record.date}. Original timestamps are preserved in the audit log.`}
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        {error && (
          <p className="p-2 bg-rose-50 border border-rose-200 text-rose-800 rounded">{error}</p>
        )}
        <div>
          <label className="block font-medium text-[#1C1E21] mb-1">Field to Correct</label>
          <select
            value={field}
            onChange={(e) => setField(e.target.value as 'checkInAt' | 'checkOutAt')}
            className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded-md bg-white"
          >
            <option value="checkInAt">Check-In Timestamp</option>
            <option value="checkOutAt">Check-Out Timestamp</option>
          </select>
        </div>
        <div>
          <label className="block font-medium text-[#1C1E21] mb-1">Corrected Timestamp *</label>
          <input
            type="datetime-local"
            value={newTime}
            onChange={(e) => setNewTime(e.target.value)}
            className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded-md"
            required
          />
        </div>
        <div>
          <label className="block font-medium text-[#1C1E21] mb-1">Reason for Correction (Required) *</label>
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g., Forgot to tap check-out at property gate; confirmed by Property Manager"
            className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
            required
          />
        </div>
        <div className="flex justify-end gap-2 pt-3 border-t border-[#E4E4E7]">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 border border-[#E4E4E7] rounded-md bg-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-1.5 text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
          >
            Record Audited Correction
          </button>
        </div>
      </form>
    </Modal>
  );
}
