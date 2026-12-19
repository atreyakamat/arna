import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { toTicket, toTicketMessage } from './supabase';

async function world() {
  const s = createInMemoryServices({ seed: 'full', now: () => Date.parse('2026-12-16T10:00:00+05:30') });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  return { s, as };
}

describe('tickets (in-memory adapter mirrors 0044)', () => {
  it('an employee raises one, management writes back and closes it, each side is told', async () => {
    const { s, as } = await world();
    await as('employee');
    await expect(s.tickets.raise({ title: ' ' })).rejects.toMatchObject({ code: 'VALIDATION' });
    const t = await s.tickets.raise({ title: 'AC quote to approve', details: 'Two quotes: ₹18,000 and ₹21,500' });
    expect(t).toMatchObject({ status: 'open', employeeName: 'Demo Employee' });
    expect(await s.tickets.listMine()).toHaveLength(1);
    await expect(s.tickets.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await as('superUser');
    expect((await s.notifications.listMine()).some((n) => n.kind === 'ticket' && n.title === 'Demo Employee raised a ticket')).toBe(true);
    expect((await s.tickets.list()).map((x) => x.title)).toEqual(['AC quote to approve']);
    await s.tickets.post({ ticketId: t.id, body: 'Go with the second one, it has the warranty' });
    await expect(s.tickets.raise({ title: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await as('employee');
    expect((await s.notifications.listMine()).some((n) => n.kind === 'ticket_message' && n.title === 'Reply on your ticket')).toBe(true);
    await s.tickets.post({ ticketId: t.id, body: 'Booked for Friday' });
    await expect(s.tickets.close({ id: t.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await as('admin');
    expect((await s.tickets.messages(t.id)).map((m) => m.body)).toEqual(['Go with the second one, it has the warranty', 'Booked for Friday']);
    expect(await s.tickets.close({ id: t.id, note: 'Done' })).toMatchObject({ status: 'closed', closingNote: 'Done', closedByName: 'Demo Admin' });
    await expect(s.tickets.close({ id: t.id })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.tickets.post({ ticketId: t.id, body: 'More' })).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await s.tickets.list({ status: 'open' }))).toHaveLength(0);

    await as('employee');
    expect((await s.notifications.listMine()).some((n) => n.kind === 'ticket_closed')).toBe(true);
  });

  it('another employee cannot see or write on it', async () => {
    const { s, as } = await world();
    await as('employee');
    const t = await s.tickets.raise({ title: 'Broken chair' });
    await as('superUser');
    const other = await s.employees.provision({ fullName: 'Second Person', phone: '+919000000099', role: 'employee' } as never);
    await s.auth.signOut();
    await s.auth.signIn('+919000000099', other.temporaryPassword);
    await s.auth.changePassword('Second-Person-1');
    await expect(s.tickets.messages(t.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(s.tickets.post({ ticketId: t.id, body: 'hi' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await s.tickets.listMine()).toEqual([]);
  });

  it('maps database rows', () => {
    expect(toTicket({ id: 't', employee_id: 'e', title: 'T', details: null, status: 'open', created_at: 'a', updated_at: 'b', closed_at: null, closing_note: null, employee: { full_name: 'A' } }))
      .toMatchObject({ id: 't', employeeName: 'A', closedByName: null, status: 'open' });
    expect(toTicketMessage({ id: 'm', ticket_id: 't', author_id: 'e', body: 'hi', created_at: 'c', author: { full_name: 'A' } }))
      .toEqual({ id: 'm', ticketId: 't', authorId: 'e', authorName: 'A', body: 'hi', createdAt: 'c' });
  });
});
