import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { onboardEmployee } from './onboarding';

const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const NEAR = { latitude: 15.594, longitude: 73.8081 };

async function world() {
  const s = createInMemoryServices({ requireCheckIn: false, seed: 'full', now: () => at('2026-12-16', '09:05') });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('superUser');
  const staffId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  const officeA = (await onboardEmployee(s, { fullName: 'Office One', phone: '+919811111111' }, '2026-12-16'));
  const officeB = (await onboardEmployee(s, { fullName: 'Office Two', phone: '+919822222222' }, '2026-12-16'));
  const [site] = (await s.workplaces.list()).filter((w) => w.isActive);
  await s.workplaces.assign(staffId, site!.id);
  await s.requests.tag(site!.id, officeA.profile.id);
  await s.requests.tag(site!.id, officeB.profile.id);
  const office = async (who: typeof officeA, first = false) => {
    await s.auth.signOut();
    await s.auth.signIn(who.profile.phone, first ? who.temporaryPassword : 'Office-Pass-77!');
    if (first) await s.auth.changePassword('Office-Pass-77!');
  };
  await office(officeA, true);
  await office(officeB, true);
  const checkIn = async () => {
    await as('employee');
    await s.attendance.record({ workplaceId: site!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'req-key-0001' } as never);
  };
  return { s, as, office, officeA, officeB, site: site!, staffId, checkIn };
}

describe('property requests (in-memory adapter mirrors 0057)', () => {
  it('only someone checked in at a property can send one', async () => {
    const w = await world();
    await w.as('employee');
    expect(await w.s.requests.site()).toBeNull();
    await expect(w.s.requests.send('Tap is leaking')).rejects.toMatchObject({ code: 'CONFLICT' });
    await w.checkIn();
    expect(await w.s.requests.site()).toMatchObject({ id: w.site.id });
    await expect(w.s.requests.send('   ')).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('reaches both tagged people, stays out of their task list and check-out count', async () => {
    const w = await world();
    await w.checkIn();
    const { id } = await w.s.requests.send('Tap is leaking');
    expect(await w.s.requests.list()).toEqual([expect.objectContaining({ id, box: 'sent', holder: null })]);
    for (const who of [w.officeA, w.officeB]) {
      await w.office(who);
      expect(await w.s.requests.list()).toEqual([expect.objectContaining({ id, box: 'received', site: w.site.name })]);
      expect(await w.s.assigned.listMine()).toEqual([]);
      expect((await w.s.notifications.listMine()).some((n) => n.kind === 'site_request')).toBe(true);
    }
  });
  it('taking it makes it one person’s; the sender hears who and can follow it', async () => {
    const w = await world();
    await w.checkIn();
    const { id } = await w.s.requests.send('Gate lock broken');
    await w.office(w.officeB);
    await w.s.assigned.accept(id);
    await w.office(w.officeA);
    expect(await w.s.requests.list()).toEqual([]);
    await expect(w.s.assigned.accept(id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.s.assigned.messages(id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.office(w.officeB);
    await w.s.assigned.postMessage({ itemId: id, body: 'Plumber at 4' });
    await w.s.assigned.complete({ id });
    await w.as('employee');
    expect(await w.s.requests.list()).toEqual([expect.objectContaining({ status: 'done', holder: 'Office Two' })]);
    expect((await w.s.assigned.messages(id)).map((m) => m.body)).toEqual(['Plumber at 4']);
    const kinds = (await w.s.notifications.listMine()).map((n) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['site_request_taken', 'item_message', 'assigned_item_done']));
  });
  it('replying to an untaken request takes it', async () => {
    const w = await world();
    await w.checkIn();
    const { id } = await w.s.requests.send('No hot water');
    await w.office(w.officeB);
    await w.s.assigned.postMessage({ itemId: id, body: 'On my way' });
    expect((await w.s.requests.list())[0]).toMatchObject({ holder: 'Office Two', status: 'accepted' });
  });
  it('only management tags, only an active employee, only on a property', async () => {
    const w = await world();
    await expect(w.s.requests.tag(w.site.id, w.staffId)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await w.as('superUser');
    await w.s.workplaces.update(w.site.id, { kind: 'office' });
    await expect(w.s.requests.tag(w.site.id, w.staffId)).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});
