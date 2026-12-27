import { beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import type { Services } from './types';

let s: Services;
let employeeId: string;
const as = (who: keyof typeof DEMO_ACCOUNTS) => s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
/** A Wednesday morning in India. */
const NOW = Date.parse('2026-12-23T04:00:00Z');

beforeEach(async () => {
  s = createInMemoryServices({ requireCheckIn: false, seed: 'full', now: () => NOW });
  await as('admin');
  employeeId = (await s.employees.list()).find((p) => p.fullName === 'Demo Employee')!.id;
});

const add = (steps: string[]) => s.checklists.savePersonTask({ employeeId, title: 'Check the property', instructions: 'Every room', steps, first: true });
const stored = async (id: string) => (await s.checklists.listPersonTasks(employeeId)).find((t) => t.item.id === id)!.item;

describe('subtasks on a checklist task', () => {
  it('are trimmed, without blanks or repeats, and kept when an edit does not send them', async () => {
    const id = await add([' Curtains ', 'Bed sheets', '', 'Curtains']);
    expect((await stored(id)).steps).toEqual(['Curtains', 'Bed sheets']);
    const next = await s.checklists.savePersonTask({ employeeId, itemId: id, title: 'Check the house' });
    expect((await stored(next)).steps).toEqual(['Curtains', 'Bed sheets']);
  });

  it('are ticked one by one; the last tick finishes the task and unticking reopens it', async () => {
    await add(['Curtains', 'Bed sheets']);
    await as('employee');
    const line = (await s.checklists.myChecklist()).find((o) => o.title === 'Check the property')!;
    expect(line).toMatchObject({ instructions: 'Every room', steps: ['Curtains', 'Bed sheets'], stepsDone: [] });
    expect(await s.checklists.tickStep(line.id, 'Curtains', true)).toMatchObject({ status: 'pending', stepsDone: ['Curtains'] });
    expect(await s.checklists.tickStep(line.id, 'Bed sheets', true)).toMatchObject({ status: 'completed' });
    expect(await s.checklists.tickStep(line.id, 'Bed sheets', false)).toMatchObject({ status: 'pending', stepsDone: ['Curtains'] });
    expect((await s.checklists.complete(line.id, true)).stepsDone).toEqual(['Curtains', 'Bed sheets']);
    await expect(s.checklists.tickStep(line.id, 'Windows', true)).rejects.toThrow(/not found/);
  });
});

describe('subtasks on a task from a manager', () => {
  it('can be ticked by that person, and survive an edit of the list', async () => {
    const [task] = await s.assigned.create({ kind: 'task', title: 'Deep clean', assigneeIds: [employeeId], steps: ['Room 1', 'Room 2'] });
    await as('employee');
    expect((await s.assigned.tickStep(task!.id, 'Room 2', true)).stepsDone).toEqual(['Room 2']);
    await as('admin');
    const edited = await s.assigned.update({ id: task!.id, title: 'Deep clean', details: null, dueDate: null, priority: 'normal', isRequired: true, steps: ['Room 2', 'Balcony'] });
    expect(edited).toMatchObject({ steps: ['Room 2', 'Balcony'], stepsDone: ['Room 2'] });
  });
});
