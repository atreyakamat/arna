import React, { useMemo, useState } from 'react';
import { Edit3, Info, Plus, Users } from 'lucide-react';
import { AppState, Employee, UserPrivilege } from '../types/database';
import { api } from '../lib/apiClient';
import { formatTimeOnly } from '../lib/storage';
import { Modal } from './ui';

interface EmployeesViewProps {
  state: AppState;
  onRefresh: () => Promise<void>;
}

export function EmployeesView({ state, onRefresh }: EmployeesViewProps) {
  const [editing, setEditing] = useState<{ employee: Employee; isNew: boolean } | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const today = state.todayIst;
  const canEdit = state.activeUser.roleCode !== 'EMPLOYEE';

  const statsByEmployee = useMemo(() => {
    const map = new Map<
      string,
      { assigned: number; completed: number; pending: number; attendanceCount: number; todayRecord?: string }
    >();

    for (const emp of state.employees) {
      const empTasks = state.tasks.filter((t) => t.assigneeId === emp.id && t.status !== 'CANCELLED');
      const completed = empTasks.filter((t) => t.status === 'VERIFIED').length;
      const pending = empTasks.filter((t) => t.status !== 'VERIFIED').length;
      const empAtt = state.attendance.filter((a) => a.employeeId === emp.id);
      const todayAtt = empAtt.find((a) => a.date === today);

      let todayRecord = 'Not checked in today';
      if (todayAtt?.checkInAt && todayAtt?.checkOutAt) {
        todayRecord = `In ${formatTimeOnly(todayAtt.checkInAt)} · Out ${formatTimeOnly(todayAtt.checkOutAt)}`;
      } else if (todayAtt?.checkInAt) {
        todayRecord = `Checked in ${formatTimeOnly(todayAtt.checkInAt)}${todayAtt.isLateCheckIn ? ' (Late)' : ''}`;
      }

      map.set(emp.id, {
        assigned: empTasks.length,
        completed,
        pending,
        attendanceCount: empAtt.length,
        todayRecord,
      });
    }
    return map;
  }, [state.employees, state.tasks, state.attendance, today]);

  const openNewEmployee = () => {
    setErrorBanner(null);
    setEditing({
      isNew: true,
      employee: {
        id: '',
        name: '',
        department: 'Accounts & Administration',
        role: '',
        privilege: 'EMPLOYEE',
        notes: 'Demo staffing entry (no personal contact details)',
      },
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#1C1E21]">Employees Directory</h2>
          <p className="text-xs text-[#5F6670] mt-0.5">
            Role mappings, workload summary, and attendance overview.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={openNewEmployee}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D] self-start sm:self-auto"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Role / Employee
          </button>
        )}
      </div>

      <div className="flex items-start gap-2.5 p-3 bg-[#EDF4F0]/70 border border-[#C5DDD0] rounded-lg text-xs text-[#1F4E38]">
        <Info className="w-4 h-4 shrink-0 mt-0.5" />
        <p>
          <strong>DEMO DATA:</strong> Historical role mappings below are editable demonstration records, not
          confirmed current staffing. No personal contact details are stored.
        </p>
      </div>

      {errorBanner && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800">
          {errorBanner}
        </div>
      )}

      <div className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E4E4E7] text-[11px] font-medium text-[#5F6670] uppercase tracking-wider bg-zinc-50/60">
                <th className="py-2.5 px-4">Employee</th>
                <th className="py-2.5 px-4">Department</th>
                <th className="py-2.5 px-4">Role</th>
                <th className="py-2.5 px-4 text-right">Assigned</th>
                <th className="py-2.5 px-4 text-right">Completed</th>
                <th className="py-2.5 px-4 text-right">Pending</th>
                <th className="py-2.5 px-4">Attendance (IST)</th>
                <th className="py-2.5 px-4 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F0F0F2] text-xs">
              {state.employees.map((emp) => {
                const stats = statsByEmployee.get(emp.id)!;
                return (
                  <tr key={emp.id} className="hover:bg-zinc-50/70">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-zinc-100 border border-[#E4E4E7] flex items-center justify-center text-[11px] font-semibold text-[#1C1E21] shrink-0">
                          {emp.name.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-medium text-[#1C1E21]">
                            {emp.name}
                            {emp.isDemoPlaceholder && (
                              <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200">
                                Editable Placeholder
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-[#5F6670]">{emp.privilege}</p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-[#1C1E21]">{emp.department}</td>
                    <td className="py-3 px-4 text-[#5F6670]">{emp.role}</td>
                    <td className="py-3 px-4 text-right font-medium">{stats.assigned}</td>
                    <td className="py-3 px-4 text-right font-medium text-[#2D6A4F]">{stats.completed}</td>
                    <td className="py-3 px-4 text-right font-medium text-amber-700">{stats.pending}</td>
                    <td className="py-3 px-4">
                      <p className="text-[#1C1E21]">{stats.todayRecord}</p>
                      <p className="text-[11px] text-[#5F6670]">{stats.attendanceCount} logged record(s)</p>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => setEditing({ employee: { ...emp }, isNew: false })}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs text-[#1C1E21] bg-white border border-[#E4E4E7] rounded hover:bg-zinc-50 disabled:opacity-40"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <EmployeeModal
          initial={editing.employee}
          isNew={editing.isNew}
          onClose={() => setEditing(null)}
          onSave={async (emp) => {
            try {
              if (editing.isNew) {
                await api.createEmployee(state.activeUserId, {
                  name: emp.name,
                  departmentName: emp.department,
                  roleTitle: emp.role,
                  privilege: emp.privilege,
                  notes: emp.notes,
                });
              } else {
                await api.updateEmployee(state.activeUserId, emp.id, {
                  name: emp.name,
                  departmentName: emp.department,
                  roleTitle: emp.role,
                  privilege: emp.privilege,
                  notes: emp.notes,
                });
              }
              await onRefresh();
              setEditing(null);
            } catch (err) {
              setErrorBanner(err instanceof Error ? err.message : 'Could not save employee.');
              setEditing(null);
            }
          }}
        />
      )}
    </div>
  );
}

function EmployeeModal({
  initial,
  isNew,
  onClose,
  onSave,
}: {
  initial: Employee;
  isNew: boolean;
  onClose: () => void;
  onSave: (employee: Employee) => Promise<void>;
}) {
  const [name, setName] = useState(initial.name);
  const [department, setDepartment] = useState(initial.department);
  const [role, setRole] = useState(initial.role);
  const [privilege, setPrivilege] = useState<UserPrivilege>(initial.privilege);
  const [notes, setNotes] = useState(initial.notes || '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !department.trim() || !role.trim()) {
      setError('Name, department, and role are required.');
      return;
    }
    setBusy(true);
    await onSave({
      ...initial,
      name: name.trim(),
      department: department.trim(),
      role: role.trim(),
      privilege,
      notes: notes.trim(),
    });
    setBusy(false);
  };

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={isNew ? 'Add Demo Employee / Role' : `Edit ${initial.name}`}
      subtitle="Demo staffing record — do not enter personal contact details."
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        {error && (
          <p className="p-2 bg-rose-50 border border-rose-200 text-rose-800 rounded">{error}</p>
        )}
        <div>
          <label className="block font-medium text-[#1C1E21] mb-1">Display Name *</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Senior Accounts Lead"
            className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
            required
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block font-medium text-[#1C1E21] mb-1">Department *</label>
            <input
              type="text"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="e.g., Accounts & Administration"
              className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
              required
            />
          </div>
          <div>
            <label className="block font-medium text-[#1C1E21] mb-1">Role Title *</label>
            <input
              type="text"
              value={role}
              onChange={(e) => setRole(e.target.value)}
              placeholder="e.g., Property Manager"
              className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
              required
            />
          </div>
        </div>
        <div>
          <label className="block font-medium text-[#1C1E21] mb-1">Role Access Level (Demo)</label>
          <select
            value={privilege}
            onChange={(e) => setPrivilege(e.target.value as UserPrivilege)}
            className="w-full px-2.5 py-1.5 border border-[#E4E4E7] rounded-md bg-white"
          >
            <option value="EMPLOYEE">EMPLOYEE (Task execution &amp; daily reports)</option>
            <option value="SUPERVISOR">SUPERVISOR (Team oversight &amp; verification)</option>
            <option value="MANAGEMENT">MANAGEMENT (Full oversight, export &amp; verification)</option>
          </select>
        </div>
        <div>
          <label className="block font-medium text-[#1C1E21] mb-1">Role Notes</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full px-3 py-1.5 border border-[#E4E4E7] rounded-md"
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
            className="inline-flex items-center gap-1 px-4 py-1.5 text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
          >
            <Users className="w-3.5 h-3.5" />
            Save Employee
          </button>
        </div>
      </form>
    </Modal>
  );
}
