import React, { useMemo, useState } from 'react';
import { CheckCircle2, Info, PhoneCall, Plus, ShieldCheck } from 'lucide-react';
import { AppState } from '../types/database';
import { api } from '../lib/apiClient';
import { formatDateTime, formatTimeOnly } from '../lib/storage';

interface RecurringViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
  onOpenIntegrations: () => void;
}

export function RecurringView({ state, onRefresh, onOpenIntegrations }: RecurringViewProps) {
  const today = state.todayIst;
  const employeeMap = useMemo(() => new Map(state.employees.map((e) => [e.id, e])), [state.employees]);

  const rr01 = useMemo(
    () =>
      state.recurringInstances.find((r) => r.templateCode === 'RR01' && r.date === today) ||
      state.recurringInstances.find((r) => r.templateCode === 'RR01'),
    [state.recurringInstances, today]
  );

  const oa01 = useMemo(
    () =>
      state.recurringInstances.find((r) => r.templateCode === 'OA01' && r.date === today) ||
      state.recurringInstances.find((r) => r.templateCode === 'OA01'),
    [state.recurringInstances, today]
  );

  const unapprovedTemplates = useMemo(
    () => state.recurringTemplates.filter((t) => !t.isApproved),
    [state.recurringTemplates]
  );

  // RR01 local state
  const [rrChecked, setRrChecked] = useState(rr01?.afterHoursCallsChecked ?? true);
  const [callCount, setCallCount] = useState(rr01?.callCount ?? 7);
  const [callbackCount, setCallbackCount] = useState(rr01?.callbackCount ?? 5);
  const [pendingCallbackCount, setPendingCallbackCount] = useState(rr01?.pendingCallbackCount ?? 2);
  const [rrSummary, setRrSummary] = useState(rr01?.callbackSummary || '');
  const [rrUnresolved, setRrUnresolved] = useState(rr01?.unresolvedCallers || '');
  const [rrEvidenceNote, setRrEvidenceNote] = useState(rr01?.evidenceNote || '');
  const [rrMsg, setRrMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // OA01 local state
  const [oaAttendance, setOaAttendance] = useState(oa01?.attendanceChecked ?? true);
  const [oaReports, setOaReports] = useState(oa01?.previousDayReportsReviewed ?? true);
  const [oaOutTimes, setOaOutTimes] = useState(oa01?.reportingOutTimesChecked ?? false);
  const [oaExceptions, setOaExceptions] = useState(oa01?.exceptionsRecorded || '');
  const [oaMsg, setOaMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Proposed unapproved template form
  const [showProposedForm, setShowProposedForm] = useState(false);
  const [propCode, setPropCode] = useState('');
  const [propTitle, setPropTitle] = useState('');
  const [propDesc, setPropDesc] = useState('');
  const [propDeptId, setPropDeptId] = useState(state.departments[0]?.id || 'dept-fo');
  const [propAssigneeId, setPropAssigneeId] = useState(state.employees[2]?.id || state.employees[0].id);
  const [propMsg, setPropMsg] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);

  const handleRR01Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rr01) return;
    setBusy(true);
    try {
      await api.submitRR01(state.activeUserId, rr01.id, {
        afterHoursCallsChecked: rrChecked,
        callCount: Number(callCount),
        callbackCount: Number(callbackCount),
        pendingCallbackCount: Number(pendingCallbackCount),
        callbackSummary: rrSummary.trim(),
        unresolvedCallers: rrUnresolved.trim(),
        evidenceNote: rrEvidenceNote.trim(),
      });
      await onRefresh();
      setRrMsg({ type: 'ok', text: 'RR01 checklist submitted for supervisor verification.' });
    } catch (err) {
      setRrMsg({ type: 'err', text: err instanceof Error ? err.message : 'Submit failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleOA01Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oa01) return;
    setBusy(true);
    try {
      await api.submitOA01(state.activeUserId, oa01.id, {
        attendanceChecked: oaAttendance,
        previousDayReportsReviewed: oaReports,
        reportingOutTimesChecked: oaOutTimes,
        exceptionsRecorded: oaExceptions.trim() || 'No exceptions recorded.',
      });
      await onRefresh();
      setOaMsg({ type: 'ok', text: 'OA01 daily administration review submitted for verification.' });
    } catch (err) {
      setOaMsg({ type: 'err', text: err instanceof Error ? err.message : 'Submit failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProposed = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createProposedTemplate(state.activeUserId, {
        code: propCode,
        title: propTitle,
        description: propDesc,
        departmentId: propDeptId,
        defaultAssigneeId: propAssigneeId,
      });
      await onRefresh();
      setPropMsg(`Added proposed checklist "${propCode}" (marked PROPOSED / UNAPPROVED).`);
      setPropCode('');
      setPropTitle('');
      setPropDesc('');
      setShowProposedForm(false);
    } catch (err) {
      setPropMsg(err instanceof Error ? err.message : 'Could not add proposed template.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-[#1C1E21]">Approved Recurring Checklists (RR01 &amp; OA01)</h2>
        <p className="text-xs text-[#5F6670] mt-0.5">
          Only RR01 and OA01 are management-approved daily recurring duties.
        </p>
      </div>

      <div className="flex items-start justify-between gap-3 p-3 bg-zinc-50 border border-[#E4E4E7] rounded-lg text-xs text-[#5F6670]">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 shrink-0 mt-0.5 text-zinc-500" />
          <p>
            <strong>Pilot Scope:</strong> MyOperator CSV imports feed directly into <strong>RR01</strong>. Live
            MyOperator API is not connected until vendor credentials are provided.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenIntegrations}
          className="text-[#2D6A4F] font-medium hover:underline whitespace-nowrap"
        >
          Import MyOperator CSV →
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* RR01 */}
        <section className="bg-white border border-[#E4E4E7] rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-2 border-b border-[#E4E4E7] pb-3">
            <div className="flex items-start gap-2.5">
              <div className="p-2 rounded-md bg-[#EDF4F0] text-[#2D6A4F]">
                <PhoneCall className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#2D6A4F]">RR01</span>
                  <h3 className="text-sm font-semibold text-[#1C1E21]">Reservations &amp; Revenue</h3>
                </div>
                <p className="text-xs text-[#5F6670] mt-1">
                  Check the MyOperator app for calls received after working hours and call back/connect with callers.
                </p>
                {rr01 && (
                  <p className="text-[11px] text-[#5F6670] mt-1">
                    Assigned: <strong>{employeeMap.get(rr01.employeeId)?.name}</strong> · Date: {rr01.date}
                  </p>
                )}
              </div>
            </div>
            {rr01 && (
              <span className="px-2 py-0.5 text-[11px] font-medium rounded border bg-indigo-50 text-indigo-800 border-indigo-200 whitespace-nowrap">
                {rr01.status}
              </span>
            )}
          </div>

          {rrMsg && (
            <div
              className={`p-2.5 text-xs rounded border ${
                rrMsg.type === 'ok'
                  ? 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {rrMsg.text}
            </div>
          )}

          <form onSubmit={handleRR01Submit} className="space-y-3 text-xs">
            <label className="flex items-center gap-2 p-2.5 rounded border border-[#E4E4E7] bg-zinc-50 cursor-pointer">
              <input
                type="checkbox"
                checked={rrChecked}
                onChange={(e) => setRrChecked(e.target.checked)}
                className="accent-[#2D6A4F]"
              />
              <span className="font-medium text-[#1C1E21]">
                Checked MyOperator app for after-hours calls ({rr01?.date || today})
              </span>
            </label>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] text-[#5F6670] mb-1">Total Calls</label>
                <input
                  type="number"
                  min={0}
                  value={callCount}
                  onChange={(e) => setCallCount(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5F6670] mb-1">Callbacks Done</label>
                <input
                  type="number"
                  min={0}
                  value={callbackCount}
                  onChange={(e) => setCallbackCount(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5F6670] mb-1">Pending Callbacks</label>
                <input
                  type="number"
                  min={0}
                  value={pendingCallbackCount}
                  onChange={(e) => setPendingCallbackCount(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Callback Summary *</label>
              <textarea
                rows={2}
                value={rrSummary}
                onChange={(e) => setRrSummary(e.target.value)}
                placeholder="Summarize calls reviewed and callbacks completed..."
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
                required
              />
            </div>

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Unresolved Callers</label>
              <textarea
                rows={2}
                value={rrUnresolved}
                onChange={(e) => setRrUnresolved(e.target.value)}
                placeholder="List callers still awaiting follow-up (or None)..."
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
              />
            </div>

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Optional Evidence / Screenshot Note</label>
              <input
                type="text"
                value={rrEvidenceNote}
                onChange={(e) => setRrEvidenceNote(e.target.value)}
                placeholder="e.g., MyOperator log exported at 10:15 IST"
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-[#5F6670]">
                {rr01?.submittedAt ? `Submitted: ${formatDateTime(rr01.submittedAt)}` : 'Not submitted yet'}
              </span>
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                Submit RR01 for Verification
              </button>
            </div>
          </form>
        </section>

        {/* OA01 */}
        <section className="bg-white border border-[#E4E4E7] rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-2 border-b border-[#E4E4E7] pb-3">
            <div className="flex items-start gap-2.5">
              <div className="p-2 rounded-md bg-[#EDF4F0] text-[#2D6A4F]">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#2D6A4F]">OA01</span>
                  <h3 className="text-sm font-semibold text-[#1C1E21]">Office Administration</h3>
                </div>
                <p className="text-xs text-[#5F6670] mt-1">
                  Check staff reporting-in times, review previous day&apos;s work-done reports, and review reporting-out times.
                </p>
              </div>
            </div>
            {oa01 && (
              <span
                className={`px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${
                  oa01.status === 'VERIFIED'
                    ? 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {oa01.status}
              </span>
            )}
          </div>

          {oaMsg && (
            <div
              className={`p-2.5 text-xs rounded border ${
                oaMsg.type === 'ok'
                  ? 'bg-[#EDF4F0] border-[#C5DDD0] text-[#1F4E38]'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {oaMsg.text}
            </div>
          )}

          <div className="space-y-2 text-xs">
            <p className="text-[11px] font-medium text-[#5F6670] uppercase tracking-wider">
              Quick Record Review (Marks DB Record Reviewed)
            </p>
            <div className="max-h-36 overflow-y-auto border border-[#E4E4E7] rounded-md divide-y divide-[#F0F0F2]">
              {state.attendance.slice(0, 5).map((att) => (
                <label
                  key={att.id}
                  className="flex items-center justify-between px-3 py-2 hover:bg-zinc-50 cursor-pointer"
                >
                  <div>
                    <span className="font-medium text-[#1C1E21]">
                      {employeeMap.get(att.employeeId)?.name}
                    </span>{' '}
                    <span className="text-[#5F6670]">
                      ({att.date}) · In {formatTimeOnly(att.checkInAt)} / Out{' '}
                      {att.checkOutAt ? formatTimeOnly(att.checkOutAt) : 'Missing'}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(att.reviewedByAdmin)}
                    onChange={async () => {
                      await api.toggleAttendanceReviewed(state.activeUserId, att.id);
                      await onRefresh();
                    }}
                    className="accent-[#2D6A4F]"
                  />
                </label>
              ))}
              {state.dailyReports.slice(0, 3).map((rep) => (
                <label
                  key={rep.id}
                  className="flex items-center justify-between px-3 py-2 hover:bg-zinc-50 cursor-pointer bg-zinc-50/40"
                >
                  <div className="truncate pr-2">
                    <span className="font-medium text-[#1C1E21]">
                      Report: {employeeMap.get(rep.employeeId)?.name}
                    </span>{' '}
                    <span className="text-[#5F6670]">({rep.date})</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(rep.reviewedByAdmin)}
                    onChange={async () => {
                      await api.toggleReportReviewed(state.activeUserId, rep.id);
                      await onRefresh();
                    }}
                    className="accent-[#2D6A4F]"
                  />
                </label>
              ))}
            </div>
          </div>

          <form onSubmit={handleOA01Submit} className="space-y-2.5 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={oaAttendance}
                onChange={(e) => setOaAttendance(e.target.checked)}
                className="accent-[#2D6A4F]"
              />
              <span>Staff reporting-in times checked</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={oaReports}
                onChange={(e) => setOaReports(e.target.checked)}
                className="accent-[#2D6A4F]"
              />
              <span>Previous day&apos;s work-done reports reviewed</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={oaOutTimes}
                onChange={(e) => setOaOutTimes(e.target.checked)}
                className="accent-[#2D6A4F]"
              />
              <span>Staff reporting-out times checked</span>
            </label>

            <div>
              <label className="block font-medium text-[#1C1E21] mb-1">Exceptions Recorded</label>
              <textarea
                rows={2}
                value={oaExceptions}
                onChange={(e) => setOaExceptions(e.target.value)}
                placeholder="Record late check-ins, missing check-outs, or missing daily reports..."
                className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-[#5F6670] inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#2D6A4F]" />
                {oa01?.submittedAt ? `Submitted ${formatDateTime(oa01.submittedAt)}` : 'Pending review'}
              </span>
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                Mark OA01 Reviewed
              </button>
            </div>
          </form>
        </section>
      </div>

      {/* Proposed / Unapproved Other Department Checklists */}
      <section className="bg-white border border-[#E4E4E7] rounded-lg p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#1C1E21]">
              Other Department Checklists (Proposed / Unapproved)
            </h3>
            <p className="text-[11px] text-[#5F6670]">
              Configurable placeholders only. Daily instances are NOT generated until management approves them.
            </p>
          </div>
          {state.activeUser.roleCode !== 'EMPLOYEE' && (
            <button
              type="button"
              onClick={() => setShowProposedForm((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#E4E4E7] rounded-md hover:bg-zinc-50 font-medium"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Proposed Checklist
            </button>
          )}
        </div>

        {propMsg && (
          <div className="p-2.5 rounded bg-[#EDF4F0] border border-[#C5DDD0] text-[#1F4E38]">{propMsg}</div>
        )}

        {showProposedForm && (
          <form onSubmit={handleCreateProposed} className="p-3 bg-zinc-50 border border-[#E4E4E7] rounded-md grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={propCode}
              onChange={(e) => setPropCode(e.target.value)}
              placeholder="Code (e.g., PO-PROP-01)"
              className="px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
              required
            />
            <input
              type="text"
              value={propTitle}
              onChange={(e) => setPropTitle(e.target.value)}
              placeholder="Checklist Title"
              className="px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
              required
            />
            <select
              value={propDeptId}
              onChange={(e) => setPropDeptId(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
            >
              {state.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <select
              value={propAssigneeId}
              onChange={(e) => setPropAssigneeId(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
            >
              {state.employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={propDesc}
              onChange={(e) => setPropDesc(e.target.value)}
              placeholder="Description..."
              className="sm:col-span-2 px-2.5 py-1.5 bg-white border border-[#E4E4E7] rounded"
              required
            />
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button type="button" onClick={() => setShowProposedForm(false)} className="px-3 py-1 border rounded bg-white">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="px-3 py-1 bg-[#2D6A4F] text-white rounded">
                Save as Proposed (Unapproved)
              </button>
            </div>
          </form>
        )}

        <div className="divide-y divide-[#F0F0F2]">
          {unapprovedTemplates.map((tpl) => (
            <div key={tpl.id} className="py-2.5 flex items-start justify-between gap-3">
              <div>
                <p className="font-medium text-[#1C1E21]">
                  <span className="font-mono text-[#5F6670]">{tpl.code}</span> — {tpl.title}
                </p>
                <p className="text-[11px] text-[#5F6670]">{tpl.description}</p>
              </div>
              <span className="px-2 py-0.5 text-[10px] font-medium rounded bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                PROPOSED / UNAPPROVED
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
