import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { TaskPriority, TaskStatus, VerificationStatus } from '../types/database';

const STATUS_STYLES: Record<TaskStatus, string> = {
  NEW: 'bg-slate-50 text-slate-700 border-slate-200',
  ACCEPTED: 'bg-sky-50 text-sky-800 border-sky-200',
  IN_PROGRESS: 'bg-amber-50 text-amber-800 border-amber-200',
  SUBMITTED: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  VERIFIED: 'bg-[#EDF4F0] text-[#1F4E38] border-[#C5DDD0]',
  BLOCKED: 'bg-rose-50 text-rose-800 border-rose-200',
  REOPENED: 'bg-orange-50 text-orange-800 border-orange-200',
  CANCELLED: 'bg-zinc-100 text-zinc-500 border-zinc-200',
};

const STATUS_LABELS: Record<TaskStatus, string> = {
  NEW: 'New',
  ACCEPTED: 'Accepted',
  IN_PROGRESS: 'In Progress',
  SUBMITTED: 'Submitted',
  VERIFIED: 'Verified',
  BLOCKED: 'Blocked',
  REOPENED: 'Reopened',
  CANCELLED: 'Cancelled',
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${STATUS_STYLES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

const PRIORITY_STYLES: Record<TaskPriority, string> = {
  LOW: 'text-zinc-600 bg-zinc-50 border-zinc-200',
  MEDIUM: 'text-slate-700 bg-slate-50 border-slate-200',
  HIGH: 'text-amber-800 bg-amber-50 border-amber-200',
  URGENT: 'text-rose-800 bg-rose-50 border-rose-200',
};

export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 text-[11px] font-medium rounded border whitespace-nowrap ${PRIORITY_STYLES[priority]}`}
    >
      {priority}
    </span>
  );
}

export function VerificationBadge({ status }: { status: VerificationStatus }) {
  const styles: Record<VerificationStatus, string> = {
    NOT_SUBMITTED: 'text-zinc-500 bg-zinc-50 border-zinc-200',
    PENDING: 'text-indigo-700 bg-indigo-50 border-indigo-200',
    APPROVED: 'text-[#1F4E38] bg-[#EDF4F0] border-[#C5DDD0]',
    REJECTED: 'text-rose-700 bg-rose-50 border-rose-200',
    REOPENED: 'text-orange-700 bg-orange-50 border-orange-200',
  };
  const labels: Record<VerificationStatus, string> = {
    NOT_SUBMITTED: 'Not Submitted',
    PENDING: 'Awaiting Review',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    REOPENED: 'Reopened',
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border ${styles[status]}`}>
      {labels[status]}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-4 border border-dashed border-[#E4E4E7] rounded-lg bg-white">
      <div className="text-zinc-400 mb-2.5">{icon}</div>
      <p className="text-sm font-medium text-[#1C1E21]">{title}</p>
      <p className="text-xs text-[#5F6670] mt-1 max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
    >
      <div className={`w-full ${maxWidth} bg-white border border-[#E4E4E7] rounded-lg shadow-sm my-auto`}>
        <div className="flex items-start justify-between px-5 py-4 border-b border-[#E4E4E7]">
          <div>
            <h3 className="text-sm font-semibold text-[#1C1E21]">{title}</h3>
            {subtitle && <p className="text-xs text-[#5F6670] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-400 hover:text-zinc-700 rounded hover:bg-zinc-100"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" role="alertdialog" aria-modal="true">
      <div className="w-full max-w-sm bg-white border border-[#E4E4E7] rounded-lg shadow-sm p-5">
        <div className="flex items-start gap-3">
          <div
            className={`p-2 rounded-md shrink-0 ${
              destructive ? 'bg-rose-50 text-rose-700' : 'bg-[#EDF4F0] text-[#2D6A4F]'
            }`}
          >
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="text-sm font-semibold text-[#1C1E21]">{title}</h4>
            <p className="text-xs text-[#5F6670] mt-1 leading-relaxed">{message}</p>
            {children}
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 text-xs font-medium text-[#1C1E21] bg-white border border-[#E4E4E7] rounded-md hover:bg-zinc-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-3 py-1.5 text-xs font-medium text-white rounded-md ${
              destructive ? 'bg-rose-700 hover:bg-rose-800' : 'bg-[#2D6A4F] hover:bg-[#23533D]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
