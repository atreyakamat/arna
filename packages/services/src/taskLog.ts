import type { TaskLogRow } from '@arna/validation';

/** By person, then day, then task name. */
export const sortTaskLog = (rows: TaskLogRow[]): TaskLogRow[] =>
  rows.sort((a, b) => a.fullName.localeCompare(b.fullName) || a.employeeId.localeCompare(b.employeeId) || a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
