import type { TaskChange, TaskSnapshot } from '@arna/validation';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function describeTaskRule(r: TaskSnapshot['recurrence']): string {
  switch (r.kind) {
    case 'daily': return 'Every working day';
    case 'weekdays': return [...r.days].sort((a, b) => a - b).map((d) => DAYS[d]).join(', ');
    case 'weekly': return `Every ${DAYS[r.day]}`;
    case 'monthly': return `Monthly, day ${r.day}`;
    case 'as_required': return 'As required';
  }
}

const FIELDS: [string, (s: TaskSnapshot) => string][] = [
  ['name', (s) => s.title],
  ['repeat', (s) => describeTaskRule(s.recurrence)],
  ['time', (s) => s.targetTime ?? 'none'],
  ['before check-out', (s) => (s.isRequired ? 'required' : 'optional')],
  ['description', (s) => s.instructions ?? 'none'],
  ['subtasks', (s) => s.steps?.join(', ') || 'none'],
];

/** One readable line for the record of changes: what was added, deleted, or changed from what to what. */
export function describeTaskChange(c: Pick<TaskChange, 'action' | 'before' | 'after'>): string {
  if (c.action === 'add') return `Added "${c.after?.title ?? ''}" (${c.after ? describeTaskRule(c.after.recurrence) : ''})`;
  if (c.action === 'delete') return `Deleted "${c.before?.title ?? ''}"`;
  const { before, after } = c;
  if (!before || !after) return 'Changed a task';
  const diffs = FIELDS.filter(([, get]) => get(before) !== get(after)).map(([label, get]) => `${label}: "${get(before)}" to "${get(after)}"`);
  return `Changed "${before.title}": ${diffs.join('; ') || 'saved with no difference'}`;
}
