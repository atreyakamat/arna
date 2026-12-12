import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileWarning,
  Filter,
  ListChecks,
  Play,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { AppState, Task, TaskStatus } from '../types/database';
import { formatDateTime, isTaskOverdue } from '../lib/storage';
import { EmptyState, PriorityBadge, StatusBadge } from './ui';

interface DashboardViewProps {
  state: AppState;
  onSelectTask: (task: Task) => void;
  onNavigate: (
    tab: 'tasks' | 'attendance' | 'verification' | 'recurring' | 'integrations' | 'notifications'
  ) => void;
  onRunSimulation: () => void;
  onOpenCreateTask: () => void;
}

export function DashboardView({
  state,
  onSelectTask,
  onNavigate,
  onRunSimulation,
  onOpenCreateTask,
}: DashboardViewProps) {
  const [filterEmployee, setFilterEmployee] = useState<string>('ALL');
  const [filterDepartment, setFilterDepartment] = useState<string>('ALL');
  const [filterProperty, setFilterProperty] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  const departments = useMemo(
    () => Array.from(new Set(state.employees.map((e) => e.department))).sort(),
    [state.employees]
  );

  const employeeMap = useMemo(
    () => new Map(state.employees.map((e) => [e.id, e])),
    [state.employees]
  );
  const propertyMap = useMemo(
    () => new Map(state.properties.map((p) => [p.id, p])),
    [state.properties]
  );

  const filteredTasks = useMemo(() => {
    return state.tasks.filter((t) => {
      if (filterEmployee !== 'ALL' && t.assigneeId !== filterEmployee) return false;
      if (filterDepartment !== 'ALL' && t.department !== filterDepartment) return false;
      if (filterProperty !== 'ALL' && t.propertyId !== filterProperty) return false;
      if (filterStatus !== 'ALL') {
        if (filterStatus === 'OVERDUE') {
          if (!isTaskOverdue(t.dueAt, t.status)) return false;
        } else if (t.status !== (filterStatus as TaskStatus)) {
          return false;
        }
      }
      return true;
    });
  }, [state.tasks, filterEmployee, filterDepartment, filterProperty, filterStatus]);

  const metrics = useMemo(() => {
    const total = state.tasks.length;
    const completed = state.tasks.filter((t) => t.status === 'VERIFIED').length;
    const pending = state.tasks.filter((t) =>
      ['NEW', 'ACCEPTED', 'IN_PROGRESS', 'REOPENED', 'BLOCKED'].includes(t.status)
    ).length;
    const overdue = state.tasks.filter((t) => isTaskOverdue(t.dueAt, t.status)).length;
    const awaitingVerification = state.tasks.filter((t) => t.status === 'SUBMITTED').length;
    return { total, completed, pending, overdue, awaitingVerification };
  }, [state.tasks]);

  const today = state.todayIst;

  const exceptions = useMemo(() => {
    const overdueTasks = state.tasks.filter((t) => isTaskOverdue(t.dueAt, t.status));
    const blockedTasks = state.tasks.filter((t) => t.status === 'BLOCKED');
    const submittedTasks = state.tasks.filter((t) => t.status === 'SUBMITTED');

    const checkedInIds = new Set(
      state.attendance.filter((a) => a.date === today && a.checkInAt).map((a) => a.employeeId)
    );
    const missingCheckIns = state.employees.filter((e) => !checkedInIds.has(e.id));

    const reportedIds = new Set(
      state.dailyReports.filter((r) => r.date === today).map((r) => r.employeeId)
    );
    const missingReports = state.employees.filter((e) => !reportedIds.has(e.id));
    const missingCheckOuts = state.attendance.filter((a) => a.date !== today && a.checkInAt && !a.checkOutAt);

    const rr01Today = state.recurringInstances.find(
      (r) => r.templateCode === 'RR01' && r.date === today
    );

    return {
      overdueTasks,
      blockedTasks,
      submittedTasks,
      missingCheckIns,
      missingReports,
      missingCheckOuts,
      pendingCallbacks: rr01Today?.pendingCallbackCount || 0,
    };
  }, [state.tasks, state.attendance, state.dailyReports, state.employees, state.recurringInstances, today]);

  const isManagerOrSupervisor = state.activeUser.roleCode !== 'EMPLOYEE';

  const hasFilters =
    filterEmployee !== 'ALL' ||
    filterDepartment !== 'ALL' ||
    filterProperty !== 'ALL' ||
    filterStatus !== 'ALL';

  const clearFilters = () => {
    setFilterEmployee('ALL');
    setFilterDepartment('ALL');
    setFilterProperty('ALL');
    setFilterStatus('ALL');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#1C1E21]">Operations Dashboard</h2>
          <p className="text-xs text-[#5F6670] mt-0.5">
            SQLite-backed operational overview · Timestamps shown in Asia/Kolkata (IST).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isManagerOrSupervisor && (
            <>
              <button
                type="button"
                onClick={onOpenCreateTask}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Task
              </button>
              <a
                href={`/api/export/tasks.csv?userId=${encodeURIComponent(state.activeUserId)}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
              >
                <Download className="w-3.5 h-3.5 text-zinc-500" />
                Export Tasks CSV
              </a>
              <a
                href={`/api/export/attendance.csv?userId=${encodeURIComponent(state.activeUserId)}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
              >
                <Download className="w-3.5 h-3.5 text-zinc-500" />
                Export Attendance CSV
              </a>
            </>
          )}
          <button
            type="button"
            onClick={onRunSimulation}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1F4E38] bg-[#EDF4F0] border border-[#C5DDD0] rounded-md hover:bg-[#E1EEE7]"
          >
            <Play className="w-3.5 h-3.5" />
            Run Demo Simulation
          </button>
        </div>
      </div>

      {/* Compact Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <SummaryCard
          label="Total Tasks"
          value={metrics.total}
          icon={<ListChecks className="w-4 h-4 text-zinc-500" />}
          onClick={() => clearFilters()}
        />
        <SummaryCard
          label="Completed (Verified)"
          value={metrics.completed}
          icon={<CheckCircle2 className="w-4 h-4 text-[#2D6A4F]" />}
          accent="text-[#2D6A4F]"
          onClick={() => setFilterStatus('VERIFIED')}
        />
        <SummaryCard
          label="Pending Tasks"
          value={metrics.pending}
          icon={<Clock className="w-4 h-4 text-amber-700" />}
          onClick={() => setFilterStatus('IN_PROGRESS')}
        />
        <SummaryCard
          label="Overdue Tasks"
          value={metrics.overdue}
          icon={<AlertCircle className="w-4 h-4 text-rose-700" />}
          accent={metrics.overdue > 0 ? 'text-rose-700' : undefined}
          onClick={() => setFilterStatus('OVERDUE')}
        />
        <SummaryCard
          label="Awaiting Verification"
          value={metrics.awaitingVerification}
          icon={<ClipboardCheck className="w-4 h-4 text-indigo-700" />}
          accent={metrics.awaitingVerification > 0 ? 'text-indigo-700' : undefined}
          onClick={() => setFilterStatus('SUBMITTED')}
        />
      </div>

      {/* Middle band: Today's Important Exceptions + Recent Audit Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-[#E4E4E7] rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700" />
              <h3 className="text-sm font-semibold text-[#1C1E21]">Today&apos;s Important Exceptions</h3>
            </div>
            <span className="text-[11px] text-[#5F6670]">Actionable items</span>
          </div>

          <div className="space-y-2.5">
            {exceptions.overdueTasks.map((task) => (
              <div
                key={`ov-${task.id}`}
                onClick={() => onSelectTask(task)}
                className="flex items-start justify-between gap-3 p-2.5 rounded-md border border-rose-200 bg-rose-50/50 cursor-pointer hover:bg-rose-50"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-rose-800">OVERDUE · {task.id}</span>
                    <span className="text-[11px] text-[#5F6670]">
                      {employeeMap.get(task.assigneeId)?.name}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-[#1C1E21] truncate mt-0.5">{task.title}</p>
                </div>
                <span className="text-[11px] text-rose-700 whitespace-nowrap">
                  Due {formatDateTime(task.dueAt)}
                </span>
              </div>
            ))}

            {exceptions.blockedTasks.map((task) => (
              <div
                key={`bl-${task.id}`}
                onClick={() => onSelectTask(task)}
                className="flex items-start justify-between gap-3 p-2.5 rounded-md border border-amber-200 bg-amber-50/50 cursor-pointer hover:bg-amber-50"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-amber-800">BLOCKED · {task.id}</span>
                    <span className="text-[11px] text-[#5F6670]">
                      {employeeMap.get(task.assigneeId)?.name}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-[#1C1E21] truncate mt-0.5">{task.title}</p>
                  {task.blockerReason && (
                    <p className="text-[11px] text-[#5F6670] truncate mt-0.5">{task.blockerReason}</p>
                  )}
                </div>
                <span className="text-[11px] text-amber-800 whitespace-nowrap">Needs unblock</span>
              </div>
            ))}

            {exceptions.submittedTasks.map((task) => (
              <div
                key={`sub-${task.id}`}
                onClick={() => onNavigate('verification')}
                className="flex items-start justify-between gap-3 p-2.5 rounded-md border border-indigo-200 bg-indigo-50/40 cursor-pointer hover:bg-indigo-50"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-indigo-800">
                      AWAITING VERIFICATION · {task.id}
                    </span>
                    <span className="text-[11px] text-[#5F6670]">
                      {employeeMap.get(task.assigneeId)?.name}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-[#1C1E21] truncate mt-0.5">{task.title}</p>
                </div>
                <span className="text-[11px] text-indigo-700 whitespace-nowrap">Review →</span>
              </div>
            ))}

            {exceptions.pendingCallbacks > 0 && (
              <div
                onClick={() => onNavigate('recurring')}
                className="flex items-start justify-between gap-3 p-2.5 rounded-md border border-amber-200 bg-amber-50/40 cursor-pointer hover:bg-amber-50"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#1C1E21]">
                    RR01 Pending After-Hours Callbacks ({exceptions.pendingCallbacks})
                  </p>
                  <p className="text-[11px] text-[#5F6670] mt-0.5">
                    Reservations &amp; Revenue callback checklist requires follow-up.
                  </p>
                </div>
                <span className="text-[11px] text-[#2D6A4F] font-medium whitespace-nowrap">Open RR01 →</span>
              </div>
            )}

            {(exceptions.missingCheckIns.length > 0 ||
              exceptions.missingReports.length > 0 ||
              exceptions.missingCheckOuts.length > 0) && (
              <div
                onClick={() => onNavigate('attendance')}
                className="flex items-start justify-between gap-3 p-2.5 rounded-md border border-[#E4E4E7] bg-zinc-50 cursor-pointer hover:bg-zinc-100/70"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <FileWarning className="w-4 h-4 text-zinc-500 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#1C1E21]">Attendance &amp; Report Exceptions</p>
                    <p className="text-[11px] text-[#5F6670] mt-0.5">
                      {exceptions.missingCheckIns.length} missing check-in(s) ·{' '}
                      {exceptions.missingReports.length} missing daily report(s) ·{' '}
                      {exceptions.missingCheckOuts.length} unclosed check-out(s)
                    </p>
                  </div>
                </div>
                <span className="text-[11px] text-[#2D6A4F] font-medium whitespace-nowrap">Inspect →</span>
              </div>
            )}
          </div>
        </section>

        {/* Recent Activity (from SQLite Audit Logs) */}
        <section className="bg-white border border-[#E4E4E7] rounded-lg p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#1C1E21]">Recent Activity</h3>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-[11px] text-[#2D6A4F] font-medium hover:underline"
            >
              Audit &amp; Alerts →
            </button>
          </div>
          {state.auditLogs.length === 0 ? (
            <p className="text-xs text-[#5F6670] py-6 text-center">No activity logged yet.</p>
          ) : (
            <ul className="divide-y divide-[#F0F0F2]">
              {state.auditLogs.slice(0, 6).map((act) => {
                const actor = act.actorId ? employeeMap.get(act.actorId)?.name || act.actorId : 'System';
                return (
                  <li key={act.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#1C1E21]">
                          <span className="text-[#2D6A4F]">{actor}</span> — {act.action}
                        </p>
                        <p className="text-[11px] text-[#5F6670] truncate mt-0.5">
                          {act.entityType} {act.entityId ? `· ${act.entityId}` : ''}
                        </p>
                      </div>
                      <span className="text-[11px] text-[#5F6670] whitespace-nowrap">
                        {formatDateTime(act.timestamp)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Filters + Clean Task Table */}
      <section className="bg-white border border-[#E4E4E7] rounded-lg">
        <div className="p-4 border-b border-[#E4E4E7] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-zinc-500" />
            <h3 className="text-sm font-semibold text-[#1C1E21]">Tasks Overview</h3>
            <span className="text-xs text-[#5F6670]">({filteredTasks.length})</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select
              aria-label="Filter by employee"
              value={filterEmployee}
              onChange={(e) => setFilterEmployee(e.target.value)}
              className="text-xs bg-white border border-[#E4E4E7] rounded-md px-2.5 py-1.5 text-[#1C1E21]"
            >
              <option value="ALL">All Employees</option>
              {state.employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by department"
              value={filterDepartment}
              onChange={(e) => setFilterDepartment(e.target.value)}
              className="text-xs bg-white border border-[#E4E4E7] rounded-md px-2.5 py-1.5 text-[#1C1E21]"
            >
              <option value="ALL">All Departments</option>
              {departments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by property"
              value={filterProperty}
              onChange={(e) => setFilterProperty(e.target.value)}
              className="text-xs bg-white border border-[#E4E4E7] rounded-md px-2.5 py-1.5 text-[#1C1E21]"
            >
              <option value="ALL">All Properties</option>
              {state.properties.map((prop) => (
                <option key={prop.id} value={prop.id}>
                  {prop.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="text-xs bg-white border border-[#E4E4E7] rounded-md px-2.5 py-1.5 text-[#1C1E21]"
            >
              <option value="ALL">All Statuses</option>
              <option value="OVERDUE">Overdue</option>
              <option value="NEW">New</option>
              <option value="ACCEPTED">Accepted</option>
              <option value="IN_PROGRESS">In Progress</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="VERIFIED">Verified</option>
              <option value="BLOCKED">Blocked</option>
              <option value="REOPENED">Reopened</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </div>
        </div>

        {hasFilters && (
          <div className="px-4 py-2 bg-zinc-50 border-b border-[#E4E4E7] flex items-center justify-between text-xs">
            <span className="text-[#5F6670]">Showing filtered tasks</span>
            <button
              type="button"
              onClick={clearFilters}
              className="text-[#2D6A4F] font-medium hover:underline"
            >
              Clear filters
            </button>
          </div>
        )}

        {filteredTasks.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<ListChecks className="w-6 h-6" />}
              title="No matching tasks"
              description="Try clearing your dashboard filters or create a new task."
              action={
                hasFilters ? (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="px-3 py-1.5 text-xs font-medium text-[#2D6A4F] bg-[#EDF4F0] rounded-md"
                  >
                    Reset Filters
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E4E4E7] text-[11px] font-medium text-[#5F6670] uppercase tracking-wider bg-zinc-50/60">
                  <th className="py-2.5 px-4">ID</th>
                  <th className="py-2.5 px-4">Task</th>
                  <th className="py-2.5 px-4">Assignee</th>
                  <th className="py-2.5 px-4">Property</th>
                  <th className="py-2.5 px-4">Priority</th>
                  <th className="py-2.5 px-4">Due (IST)</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F2] text-xs">
                {filteredTasks.map((task) => {
                  const overdue = isTaskOverdue(task.dueAt, task.status);
                  return (
                    <tr
                      key={task.id}
                      onClick={() => onSelectTask(task)}
                      className="hover:bg-zinc-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[#5F6670] whitespace-nowrap">
                        {task.id}
                      </td>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-[#1C1E21] line-clamp-1">{task.title}</p>
                        <p className="text-[11px] text-[#5F6670]">{task.department}</p>
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-[#1C1E21]">
                        {employeeMap.get(task.assigneeId)?.name || 'Unassigned'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap text-[#5F6670]">
                        {propertyMap.get(task.propertyId)?.name || '—'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <PriorityBadge priority={task.priority} />
                      </td>
                      <td
                        className={`py-2.5 px-4 whitespace-nowrap ${
                          overdue ? 'text-rose-700 font-medium' : 'text-[#5F6670]'
                        }`}
                      >
                        {formatDateTime(task.dueAt)}
                        {overdue && <span className="ml-1 text-[10px]">(Overdue)</span>}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <StatusBadge status={task.status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  icon,
  accent,
  onClick,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  accent?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left bg-white border border-[#E4E4E7] rounded-lg p-3.5 hover:border-zinc-300 transition-colors"
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-[#5F6670]">{label}</span>
        {icon}
      </div>
      <p className={`text-xl font-semibold mt-1.5 ${accent || 'text-[#1C1E21]'}`}>{value}</p>
    </button>
  );
}
