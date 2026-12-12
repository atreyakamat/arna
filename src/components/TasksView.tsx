import React, { useMemo, useState } from 'react';
import {
  Ban,
  Check,
  Clock,
  Edit3,
  FileText,
  MessageCircle,
  Paperclip,
  Play,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { AppState, Task, TaskPriority, TaskStatus } from '../types/database';
import { api } from '../lib/apiClient';
import { formatDateTime, isTaskOverdue, toLocalDateTimeInputValue } from '../lib/storage';
import {
  ConfirmDialog,
  EmptyState,
  Modal,
  PriorityBadge,
  StatusBadge,
  VerificationBadge,
} from './ui';

interface TasksViewProps {
  state: AppState;
  selectedTaskId: string | null;
  onSelectTaskId: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onOpenWhatsAppSim: () => void;
  onOpenCreateWorkspace: () => void;
}

export function TasksView({
  state,
  selectedTaskId,
  onSelectTaskId,
  onRefresh,
  onOpenWhatsAppSim,
  onOpenCreateWorkspace,
}: TasksViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [propertyFilter, setPropertyFilter] = useState<string>('ALL');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('ALL');

  const [editTask, setEditTask] = useState<Task | null>(null);
  const [cancelConfirmTask, setCancelConfirmTask] = useState<Task | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const employeeMap = useMemo(
    () => new Map(state.employees.map((e) => [e.id, e])),
    [state.employees]
  );
  const propertyMap = useMemo(
    () => new Map(state.properties.map((p) => [p.id, p])),
    [state.properties]
  );

  const selectedTask = useMemo(
    () => state.tasks.find((t) => t.id === selectedTaskId) || null,
    [state.tasks, selectedTaskId]
  );

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.tasks.filter((t) => {
      if (statusFilter !== 'ALL') {
        if (statusFilter === 'OVERDUE') {
          if (!isTaskOverdue(t.dueAt, t.status)) return false;
        } else if (t.status !== statusFilter) {
          return false;
        }
      }
      if (propertyFilter !== 'ALL' && t.propertyId !== propertyFilter) return false;
      if (assigneeFilter !== 'ALL' && t.assigneeId !== assigneeFilter) return false;
      if (q) {
        const assigneeName = employeeMap.get(t.assigneeId)?.name.toLowerCase() || '';
        const propName = propertyMap.get(t.propertyId)?.name.toLowerCase() || '';
        const matches =
          t.id.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          assigneeName.includes(q) ||
          propName.includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [state.tasks, search, statusFilter, propertyFilter, assigneeFilter, employeeMap, propertyMap]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-[#1C1E21]">Tasks</h2>
          <p className="text-xs text-[#5F6670] mt-0.5">
            Track assignments across properties from NEW → ACCEPTED → IN_PROGRESS → SUBMITTED → VERIFIED.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenWhatsAppSim}
            className="px-3 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
          >
            From WhatsApp Sim
          </button>
          {state.activeUser.roleCode !== 'EMPLOYEE' && (
            <button
              type="button"
              onClick={onOpenCreateWorkspace}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Task
            </button>
          )}
        </div>
      </div>

      {/* Search & Filters */}
      <div className="bg-white border border-[#E4E4E7] rounded-lg p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, title, employee..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E4E4E7] rounded-md focus:outline-none focus:border-[#2D6A4F]"
          />
        </div>
        <select
          aria-label="Filter tasks by assignee"
          value={assigneeFilter}
          onChange={(e) => setAssigneeFilter(e.target.value)}
          className="text-xs border border-[#E4E4E7] rounded-md px-2.5 py-1.5 bg-white"
        >
          <option value="ALL">All Assignees</option>
          {state.employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter tasks by property"
          value={propertyFilter}
          onChange={(e) => setPropertyFilter(e.target.value)}
          className="text-xs border border-[#E4E4E7] rounded-md px-2.5 py-1.5 bg-white"
        >
          <option value="ALL">All Properties</option>
          {state.properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter tasks by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="text-xs border border-[#E4E4E7] rounded-md px-2.5 py-1.5 bg-white"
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

      {/* Task List Table */}
      <div className="bg-white border border-[#E4E4E7] rounded-lg overflow-hidden">
        {filteredTasks.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<FileText className="w-6 h-6" />}
              title="No tasks found"
              description="Adjust your search or filters, or create a new task."
              action={
                state.activeUser.roleCode !== 'EMPLOYEE' ? (
                  <button
                    type="button"
                    onClick={onOpenCreateWorkspace}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md"
                  >
                    Create Task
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
                  <th className="py-2.5 px-4">Task ID</th>
                  <th className="py-2.5 px-4">Title &amp; Department</th>
                  <th className="py-2.5 px-4">Assignee</th>
                  <th className="py-2.5 px-4">Property</th>
                  <th className="py-2.5 px-4">Priority</th>
                  <th className="py-2.5 px-4">Due (IST)</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F0F0F2] text-xs">
                {filteredTasks.map((task) => {
                  const overdue = isTaskOverdue(task.dueAt, task.status);
                  return (
                    <tr
                      key={task.id}
                      onClick={() => onSelectTaskId(task.id)}
                      className="hover:bg-zinc-50 cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono text-[11px] text-[#5F6670] whitespace-nowrap">
                        {task.id}
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <p className="font-medium text-[#1C1E21] truncate">{task.title}</p>
                        <p className="text-[11px] text-[#5F6670]">{task.department}</p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {employeeMap.get(task.assigneeId)?.name || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-[#5F6670]">
                        {propertyMap.get(task.propertyId)?.name || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <PriorityBadge priority={task.priority} />
                      </td>
                      <td
                        className={`py-3 px-4 whitespace-nowrap ${
                          overdue ? 'text-rose-700 font-medium' : 'text-[#5F6670]'
                        }`}
                      >
                        {formatDateTime(task.dueAt)}
                        {task.revisedDueAt && (
                          <span className="block text-[10px] text-amber-800">Revised</span>
                        )}
                        {overdue && <span className="block text-[10px]">Overdue</span>}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <StatusBadge status={task.status} />
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <VerificationBadge status={task.verificationStatus} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Task Detail Modal (hidden while editing) */}
      {selectedTask && !editTask && (
        <TaskDetailModal
          task={selectedTask}
          state={state}
          onClose={() => onSelectTaskId(null)}
          onEdit={() => setEditTask(selectedTask)}
          onRequestCancel={() => {
            setCancelReason('');
            setCancelConfirmTask(selectedTask);
          }}
          onRefresh={onRefresh}
        />
      )}

      {/* Edit Task Modal */}
      {editTask && (
        <TaskFormModal
          open={true}
          mode="edit"
          initialTask={editTask}
          state={state}
          onClose={() => setEditTask(null)}
          onSubmit={async (values) => {
            try {
              const payload: Record<string, unknown> = {
                title: values.title,
                description: values.description,
                assigneeId: values.assigneeId,
                departmentId: values.departmentId,
                propertyId: values.propertyId,
                priority: values.priority,
                evidenceRequired: values.evidenceRequired,
                isEvidenceMandatory: values.isEvidenceMandatory,
              };
              const origEffective = new Date(editTask.dueAt).toISOString();
              if (new Date(values.dueAt).toISOString() !== origEffective) {
                payload.revisedDueAt = values.dueAt;
                payload.revisionReason = values.revisionReason;
              }
              await api.updateTask(state.activeUserId, editTask.id, payload);
              await onRefresh();
              setEditTask(null);
              return { ok: true };
            } catch (err) {
              return { ok: false, error: err instanceof Error ? err.message : 'Failed to update task.' };
            }
          }}
        />
      )}

      {/* Cancel Task Confirmation with Mandatory Reason */}
      <ConfirmDialog
        open={Boolean(cancelConfirmTask)}
        title={`Cancel task ${cancelConfirmTask?.id ?? ''}?`}
        message="Cancelling a task requires a logged reason. The task will remain in SQLite audit history."
        confirmLabel="Cancel Task"
        destructive
        onCancel={() => setCancelConfirmTask(null)}
        onConfirm={async () => {
          if (!cancelConfirmTask) return;
          if (cancelReason.trim().length < 4) return;
          try {
            await api.transitionTask(state.activeUserId, cancelConfirmTask.id, {
              nextStatus: 'CANCELLED',
              reason: cancelReason.trim(),
            });
            await onRefresh();
            setCancelConfirmTask(null);
          } catch (err) {
            alert(err instanceof Error ? err.message : 'Could not cancel task');
          }
        }}
      >
        <div className="mt-3">
          <label className="block text-xs font-medium text-[#1C1E21] mb-1">
            Cancellation Reason (Required) *
          </label>
          <input
            type="text"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="e.g., Duplicate request or superseded by vendor contract"
            className="w-full px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded"
          />
        </div>
      </ConfirmDialog>
    </div>
  );
}

function TaskFormModal({
  open,
  mode,
  initialTask,
  state,
  onClose,
  onSubmit,
}: {
  open: boolean;
  mode: 'create' | 'edit';
  initialTask?: Task;
  state: AppState;
  onClose: () => void;
  onSubmit: (values: {
    title: string;
    description: string;
    assigneeId: string;
    departmentId: string;
    propertyId: string;
    priority: TaskPriority;
    dueAt: string;
    evidenceRequired: string;
    isEvidenceMandatory: boolean;
    revisionReason?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
}) {
  const defaultAssignee = initialTask?.assigneeId || state.employees[2]?.id || state.employees[0].id;
  const defaultEmp = state.employees.find((e) => e.id === defaultAssignee);
  const defaultDueIso = useMemo(() => {
    if (initialTask?.dueAt) return initialTask.dueAt;
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(17, 0, 0, 0);
    return d.toISOString();
  }, [initialTask]);

  const [title, setTitle] = useState(initialTask?.title || '');
  const [description, setDescription] = useState(initialTask?.description || '');
  const [assigneeId, setAssigneeId] = useState(defaultAssignee);
  const [departmentId, setDepartmentId] = useState(
    initialTask?.departmentId || defaultEmp?.departmentId || state.departments[0]?.id || ''
  );
  const [propertyId, setPropertyId] = useState(initialTask?.propertyId || state.properties[0].id);
  const [priority, setPriority] = useState<TaskPriority>(initialTask?.priority || 'MEDIUM');
  const [dueLocal, setDueLocal] = useState(toLocalDateTimeInputValue(defaultDueIso));
  const [revisionReason, setRevisionReason] = useState('');
  const [evidenceRequired, setEvidenceRequired] = useState(
    initialTask?.evidenceRequired || 'Photo or completion note'
  );
  const [isEvidenceMandatory, setIsEvidenceMandatory] = useState(
    Boolean(initialTask?.isEvidenceMandatory)
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const deadlineChanged =
    mode === 'edit' &&
    initialTask &&
    dueLocal &&
    toLocalDateTimeInputValue(initialTask.dueAt) !== dueLocal;

  const handleAssigneeChange = (empId: string) => {
    setAssigneeId(empId);
    const emp = state.employees.find((e) => e.id === empId);
    if (emp?.departmentId) setDepartmentId(emp.departmentId);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || title.trim().length < 4) {
      setError('Please enter a clear task title (at least 4 characters).');
      return;
    }
    if (!dueLocal) {
      setError('Please select a due date and time.');
      return;
    }
    if (deadlineChanged && revisionReason.trim().length < 4) {
      setError('Changing a task deadline requires a revision reason (original deadline stays preserved).');
      return;
    }

    setBusy(true);
    const res = await onSubmit({
      title: title.trim(),
      description: description.trim() || 'No additional description provided.',
      assigneeId,
      departmentId,
      propertyId,
      priority,
      dueAt: new Date(dueLocal).toISOString(),
      evidenceRequired: evidenceRequired.trim() || 'Completion note',
      isEvidenceMandatory,
      revisionReason: revisionReason.trim(),
    });
    setBusy(false);

    if (!res.ok) {
      setError(res.error || 'Unable to save task.');
    } else {
      setError(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Create New Task' : `Edit Task ${initialTask?.id}`}
      subtitle="Original deadlines are preserved even when revised."
    >
      <form onSubmit={handleFormSubmit} className="space-y-3.5">
        {error && (
          <div className="p-2.5 text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-md">
            {error}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-[#1C1E21] mb-1">Task Title *</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g., Inspect poolside lighting at Edgewater Bungalows"
            className="w-full px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-md"
            required
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[#1C1E21] mb-1">Description</label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Clear instructions, expectations, or checklist items..."
            className="w-full px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-md"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#1C1E21] mb-1">
              Assigned Employee *
            </label>
            <select
              value={assigneeId}
              onChange={(e) => handleAssigneeChange(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded-md bg-white"
            >
              {state.employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} — {emp.role}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1C1E21] mb-1">Department</label>
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded-md bg-white"
            >
              {state.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#1C1E21] mb-1">Property *</label>
            <select
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded-md bg-white"
            >
              {state.properties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1C1E21] mb-1">Priority</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as TaskPriority)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded-md bg-white"
            >
              <option value="LOW">LOW</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH">HIGH</option>
              <option value="URGENT">URGENT</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#1C1E21] mb-1">
              {mode === 'edit' ? 'Revised / Active Due *' : 'Due Date & Time *'}
            </label>
            <input
              type="datetime-local"
              value={dueLocal}
              onChange={(e) => setDueLocal(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded-md"
              required
            />
          </div>
        </div>

        {deadlineChanged && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md space-y-1">
            <label className="block text-xs font-medium text-amber-900">
              Deadline Revision Reason (Required — Original deadline {formatDateTime(initialTask?.originalDueAt)} stays preserved) *
            </label>
            <input
              type="text"
              value={revisionReason}
              onChange={(e) => setRevisionReason(e.target.value)}
              placeholder="e.g., Vendor delayed delivery by 24 hours"
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-amber-200 rounded"
              required
            />
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-[#1C1E21] mb-1">Evidence Requirement</label>
            <input
              type="text"
              value={evidenceRequired}
              onChange={(e) => setEvidenceRequired(e.target.value)}
              placeholder="e.g., Video, Photo, Vendor quote PDF"
              className="w-full px-3 py-1.5 text-xs border border-[#E4E4E7] rounded-md"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-[#1C1E21] pb-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={isEvidenceMandatory}
              onChange={(e) => setIsEvidenceMandatory(e.target.checked)}
              className="accent-[#2D6A4F]"
            />
            <span>Evidence mandatory before submission</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t border-[#E4E4E7]">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded-md hover:bg-[#23533D]"
          >
            {mode === 'create' ? 'Create Task' : 'Save Changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function TaskDetailModal({
  task,
  state,
  onClose,
  onEdit,
  onRequestCancel,
  onRefresh,
}: {
  task: Task;
  state: AppState;
  onClose: () => void;
  onEdit: () => void;
  onRequestCancel: () => void;
  onRefresh: () => Promise<void>;
}) {
  const assignee = state.employees.find((e) => e.id === task.assigneeId);
  const creator = state.employees.find((e) => e.id === task.createdById);
  const reviewer = task.reviewerId ? state.employees.find((e) => e.id === task.reviewerId) : null;
  const property = state.properties.find((p) => p.id === task.propertyId);
  const activeUser = state.employees.find((e) => e.id === state.activeUserId);

  const [completionNotes, setCompletionNotes] = useState(task.completionNotes || '');
  const [blockerReason, setBlockerReason] = useState(task.blockerReason || '');
  const [commentText, setCommentText] = useState('');
  const [showBlockerForm, setShowBlockerForm] = useState(false);
  const [showSubmitForm, setShowSubmitForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const overdue = isTaskOverdue(task.dueAt, task.status);

  const runTransition = async (
    nextStatus: TaskStatus,
    payload?: { reason?: string; completionNotes?: string }
  ) => {
    setBusy(true);
    setFormError(null);
    try {
      await api.transitionTask(state.activeUserId, task.id, { nextStatus, ...payload });
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAttachDemoPlaceholder = async () => {
    setBusy(true);
    setFormError(null);
    try {
      await api.attachDemoEvidence(
        state.activeUserId,
        task.id,
        `${task.id.toLowerCase()}-evidence-demo.jpg`,
        `Demo evidence placeholder attached by ${activeUser?.name || 'Employee'} for ${task.title}.`
      );
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not attach demo evidence.');
    } finally {
      setBusy(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setFormError(null);
    try {
      await api.uploadEvidenceFile(state.activeUserId, task.id, file);
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitForVerification = async () => {
    if (!completionNotes.trim() || completionNotes.trim().length < 4) {
      setFormError('Please enter completion notes (at least 4 characters).');
      return;
    }
    setBusy(true);
    setFormError(null);
    try {
      if (task.status === 'NEW') {
        await api.transitionTask(state.activeUserId, task.id, { nextStatus: 'ACCEPTED' });
      }
      await api.transitionTask(state.activeUserId, task.id, {
        nextStatus: 'SUBMITTED',
        completionNotes: completionNotes.trim(),
      });
      await onRefresh();
      setShowSubmitForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    setBusy(true);
    try {
      await api.addTaskComment(state.activeUserId, task.id, commentText.trim());
      setCommentText('');
      await onRefresh();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not add comment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={true}
      onClose={onClose}
      title={`${task.id} — ${task.title}`}
      subtitle={`${property?.name || ''} · ${task.department}`}
      maxWidth="max-w-2xl"
    >
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E4E4E7]">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={task.status} />
            <PriorityBadge priority={task.priority} />
            <VerificationBadge status={task.verificationStatus} />
            <span className="px-2 py-0.5 text-[10px] rounded bg-zinc-100 text-zinc-700 border border-zinc-200">
              {task.isEvidenceMandatory ? 'Evidence Required' : 'Evidence Optional'}
            </span>
            {overdue && (
              <span className="px-2 py-0.5 text-[11px] font-medium rounded bg-rose-50 text-rose-800 border border-rose-200">
                Overdue
              </span>
            )}
          </div>
          {task.status !== 'VERIFIED' && task.status !== 'CANCELLED' && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded hover:bg-zinc-50"
              >
                <Edit3 className="w-3 h-3" />
                Edit / Revise Deadline
              </button>
              {activeUser?.privilege !== 'EMPLOYEE' && (
                <button
                  type="button"
                  onClick={onRequestCancel}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-rose-700 bg-white border border-rose-200 rounded hover:bg-rose-50"
                >
                  <Ban className="w-3 h-3" />
                  Cancel Task
                </button>
              )}
            </div>
          )}
        </div>

        <div>
          <p className="text-[11px] font-medium text-[#5F6670] uppercase tracking-wider mb-1">
            Description
          </p>
          <p className="text-xs text-[#1C1E21] leading-relaxed bg-zinc-50 p-3 rounded border border-[#E4E4E7]">
            {task.description}
          </p>
        </div>

        {/* Metadata Grid with Original & Revised Deadlines */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 bg-white border border-[#E4E4E7] rounded-md p-3">
          <MetaItem label="Assigned Employee" value={assignee?.name || '—'} />
          <MetaItem label="Created By" value={creator?.name || 'Management'} />
          <MetaItem label="Property" value={property?.name || '—'} />
          <MetaItem label="Created (IST)" value={formatDateTime(task.createdAt)} />
          <MetaItem label="Accepted (IST)" value={formatDateTime(task.acceptedAt)} />
          <MetaItem label="Original Deadline" value={formatDateTime(task.originalDueAt)} />
          {task.revisedDueAt && (
            <MetaItem label="Revised Deadline" value={formatDateTime(task.revisedDueAt)} />
          )}
          <MetaItem label="Submitted (IST)" value={formatDateTime(task.submittedAt)} />
          <MetaItem label="Reviewer" value={reviewer?.name || 'Pending'} />
          <MetaItem label="Verified (IST)" value={formatDateTime(task.verifiedAt)} />
          <MetaItem label="Evidence Required" value={task.evidenceRequired || 'Standard'} />
        </div>

        {task.revisionReason && (
          <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
            <Clock className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <div>
              <strong>Deadline Revision Logged:</strong> {task.revisionReason} (Original:{' '}
              {formatDateTime(task.originalDueAt)})
            </div>
          </div>
        )}

        {(task.originalInstruction || task.intakeRecord || task.dependencies || task.additionalInstructions) && (
          <div className="p-3 rounded-md bg-zinc-50 border border-[#E4E4E7] space-y-1.5 text-[11px]">
            <p className="font-semibold text-[#1C1E21] uppercase tracking-wider text-[10px]">
              Intake &amp; Instruction Audit
            </p>
            <p className="text-[#5F6670]">
              Mode: <strong className="text-[#1C1E21]">{task.inputMode || 'MANUAL'}</strong>
              {task.intakeRecord?.aiProvider && (
                <>
                  {' '}
                  · Provider: <strong className="text-[#1C1E21]">{task.intakeRecord.aiProvider}</strong>
                  {task.intakeRecord.aiModel ? ` (${task.intakeRecord.aiModel})` : ''}
                  {task.intakeRecord.fallbackUsed ? ' [Fallback]' : ''}
                </>
              )}
              {task.intakeRecord?.sttProvider && (
                <>
                  {' '}
                  · STT: <strong className="text-[#1C1E21]">{task.intakeRecord.sttProvider}</strong>
                  {task.intakeRecord.detectedLanguage ? ` (${task.intakeRecord.detectedLanguage})` : ''}
                </>
              )}
              {task.intakeRecord?.confirmedAt && (
                <> · Confirmed {formatDateTime(task.intakeRecord.confirmedAt)}</>
              )}
            </p>
            {(task.originalDeadlineExpression || task.intakeRecord?.originalDeadlineExpression) && (
              <p className="text-[#1C1E21]">
                <span className="text-[#5F6670]">Original Deadline Expression:</span> &ldquo;
                {task.originalDeadlineExpression || task.intakeRecord?.originalDeadlineExpression}&rdquo;
              </p>
            )}
            {(task.originalInstruction || task.intakeRecord?.originalText) && (
              <p className="text-[#1C1E21]">
                <span className="text-[#5F6670]">Original Instruction:</span> &ldquo;
                {task.originalInstruction || task.intakeRecord?.originalText}&rdquo;
              </p>
            )}
            {task.dependencies && (
              <p className="text-[#1C1E21]">
                <span className="text-[#5F6670]">Dependencies:</span> {task.dependencies}
              </p>
            )}
            {task.additionalInstructions && (
              <p className="text-[#1C1E21]">
                <span className="text-[#5F6670]">Additional Instructions:</span> {task.additionalInstructions}
              </p>
            )}
          </div>
        )}

        {task.status === 'BLOCKED' && task.blockerReason && (
          <div className="p-3 rounded-md bg-rose-50 border border-rose-200 text-rose-900">
            <p className="font-semibold flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5" /> Blocker Reported
            </p>
            <p className="mt-1">{task.blockerReason}</p>
          </div>
        )}

        {/* Evidence List */}
        {(task.completionNotes || (task.evidenceList && task.evidenceList.length > 0)) && (
          <div className="border border-[#E4E4E7] rounded-md p-3 space-y-2">
            <p className="text-[11px] font-medium text-[#5F6670] uppercase tracking-wider">
              Completion &amp; Uploaded Evidence
            </p>
            {task.completionNotes && <p className="text-[#1C1E21]">{task.completionNotes}</p>}
            {task.evidenceList?.map((ev) => (
              <div
                key={ev.id}
                className="flex items-start justify-between gap-2.5 p-2.5 bg-zinc-50 rounded border border-[#E4E4E7]"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <Paperclip className="w-3.5 h-3.5 text-[#2D6A4F] mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="font-medium text-[#1C1E21]">{ev.fileName}</p>
                    <p className="text-[11px] text-[#5F6670]">{ev.summary}</p>
                  </div>
                </div>
                {ev.hasStoredFile && (
                  <a
                    href={`/api/evidence/${ev.id}/file?userId=${encodeURIComponent(state.activeUserId)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] text-[#2D6A4F] font-medium hover:underline whitespace-nowrap"
                  >
                    Open File →
                  </a>
                )}
              </div>
            ))}
          </div>
        )}

        {task.verificationComments && (
          <div className="border border-[#E4E4E7] rounded-md p-3 bg-[#EDF4F0]/40">
            <p className="text-[11px] font-medium text-[#1F4E38] uppercase tracking-wider">
              Reviewer Comments ({reviewer?.name || 'Supervisor'})
            </p>
            <p className="mt-1 text-[#1C1E21]">{task.verificationComments}</p>
          </div>
        )}

        {formError && (
          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">
            {formError}
          </p>
        )}

        {/* Employee Progress Controls */}
        {task.status !== 'VERIFIED' && task.status !== 'CANCELLED' && task.status !== 'SUBMITTED' && (
          <div className="border-t border-[#E4E4E7] pt-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-[#5F6670]">
                Workflow Actions (acting as {activeUser?.name}):
              </span>
              <div className="flex flex-wrap gap-2">
                {(task.status === 'NEW' || task.status === 'REOPENED') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runTransition('ACCEPTED')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded hover:bg-[#23533D]"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Accept Task
                  </button>
                )}

                {(task.status === 'ACCEPTED' || task.status === 'BLOCKED') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runTransition('IN_PROGRESS')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#2D6A4F] rounded hover:bg-[#23533D]"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {task.status === 'BLOCKED' ? 'Resume In Progress' : 'Start In Progress'}
                  </button>
                )}

                {(task.status === 'IN_PROGRESS' || task.status === 'ACCEPTED' || task.status === 'REOPENED') && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setShowSubmitForm((v) => !v);
                      setShowBlockerForm(false);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-indigo-700 rounded hover:bg-indigo-800"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Submit as Done
                  </button>
                )}

                {task.status !== 'BLOCKED' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setShowBlockerForm((v) => !v);
                      setShowSubmitForm(false);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Report Blocked
                  </button>
                )}
              </div>
            </div>

            {showBlockerForm && (
              <div className="p-3 bg-rose-50/50 border border-rose-200 rounded-md space-y-2">
                <label className="block text-xs font-medium text-rose-900">Blocker Reason *</label>
                <textarea
                  rows={2}
                  value={blockerReason}
                  onChange={(e) => setBlockerReason(e.target.value)}
                  placeholder="What is blocking completion?"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-rose-200 rounded"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowBlockerForm(false)}
                    className="px-2.5 py-1 text-xs border border-[#E4E4E7] bg-white rounded"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!blockerReason.trim()) {
                        setFormError('Please describe the blocker.');
                        return;
                      }
                      runTransition('BLOCKED', { reason: blockerReason.trim() });
                      setShowBlockerForm(false);
                    }}
                    className="px-3 py-1 text-xs font-medium text-white bg-rose-700 rounded hover:bg-rose-800"
                  >
                    Mark Blocked
                  </button>
                </div>
              </div>
            )}

            {showSubmitForm && (
              <div className="p-3 bg-zinc-50 border border-[#E4E4E7] rounded-md space-y-2.5">
                <div>
                  <label className="block text-xs font-medium text-[#1C1E21] mb-1">
                    Completion Notes *
                  </label>
                  <textarea
                    rows={2}
                    value={completionNotes}
                    onChange={(e) => setCompletionNotes(e.target.value)}
                    placeholder="Summarize work done and verification details..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E4E4E7] rounded"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#E4E4E7] rounded cursor-pointer hover:bg-zinc-50">
                    <Upload className="w-3.5 h-3.5 text-zinc-500" />
                    Upload Evidence File
                    <input type="file" className="hidden" onChange={handleFileUpload} />
                  </label>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleAttachDemoPlaceholder}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#2D6A4F] bg-[#EDF4F0] border border-[#C5DDD0] rounded hover:bg-[#E1EEE7]"
                  >
                    <Paperclip className="w-3.5 h-3.5" />
                    Attach Demo Evidence
                  </button>

                  {task.evidenceList && task.evidenceList.length > 0 && (
                    <span className="text-[11px] text-[#1F4E38]">
                      {task.evidenceList.length} file(s) attached
                    </span>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSubmitForm(false)}
                    className="px-2.5 py-1 text-xs border border-[#E4E4E7] bg-white rounded"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSubmitForVerification}
                    className="px-3 py-1 text-xs font-medium text-white bg-[#2D6A4F] rounded hover:bg-[#23533D]"
                  >
                    Submit for Verification
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Progress Updates / Comments + Status History */}
        <div className="border-t border-[#E4E4E7] pt-3 space-y-3">
          <p className="text-[11px] font-medium text-[#5F6670] uppercase tracking-wider flex items-center gap-1.5">
            <MessageCircle className="w-3.5 h-3.5" /> Progress Updates &amp; History
          </p>

          <form onSubmit={handleAddComment} className="flex gap-2">
            <input
              type="text"
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              placeholder="Add a progress comment..."
              className="flex-1 px-2.5 py-1.5 text-xs border border-[#E4E4E7] rounded-md"
            />
            <button
              type="submit"
              disabled={busy || !commentText.trim()}
              className="px-3 py-1.5 text-xs font-medium border border-[#E4E4E7] rounded-md bg-white hover:bg-zinc-50 disabled:opacity-40"
            >
              Add Update
            </button>
          </form>

          {task.comments && task.comments.length > 0 && (
            <div className="space-y-1.5">
              {task.comments.map((c) => (
                <div key={c.id} className="p-2 bg-zinc-50 border border-[#E4E4E7] rounded text-[11px]">
                  <span className="font-medium text-[#1C1E21]">
                    {state.employees.find((e) => e.id === c.authorId)?.name || c.authorId}
                  </span>{' '}
                  <span className="text-[#5F6670]">({formatDateTime(c.createdAt)}):</span> {c.comment}
                </div>
              ))}
            </div>
          )}

          {task.history && task.history.length > 0 && (
            <div className="max-h-28 overflow-y-auto space-y-1 text-[11px] text-[#5F6670]">
              {task.history.map((h) => (
                <p key={h.id}>
                  • {formatDateTime(h.createdAt)} —{' '}
                  <strong className="text-[#1C1E21]">{h.toStatus}</strong> by{' '}
                  {state.employees.find((e) => e.id === h.changedById)?.name || h.changedById}
                  {h.reason ? ` (${h.reason})` : ''}
                </p>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] text-[#5F6670]">{label}</p>
      <p className="text-xs font-medium text-[#1C1E21] mt-0.5">{value}</p>
    </div>
  );
}
