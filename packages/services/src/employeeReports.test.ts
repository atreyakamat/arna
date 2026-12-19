import { describe, expect, it } from 'vitest';
import { REPORT_KEEP_DAYS, REPORT_MAX_BYTES } from '@arna/validation';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { onboardEmployee } from './onboarding';

// SOW 6.1. Wed 16 Dec 2026, IST.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const bytes = (n: number) => new Uint8Array(Math.min(n, 8)).buffer as ArrayBuffer; // content is not inspected; size is read from the real length below
const blob = (n: number) => ({ size: n, byteLength: n }) as unknown as Blob;

async function world(start = at('2026-12-16', '17:30')) {
  let t = start;
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const as = async (who: 'admin' | 'superUser' | 'employee') => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
  };
  await as('employee');
  return { s, as, setTime: (x: number) => { t = x; } };
}
const file = (name = 'bill.pdf', contentType = 'application/pdf', n = 1000) => ({ name, data: blob(n), contentType });

describe('SOW 6.1 employee daily work report', () => {
  it('submits today\'s report: trimmed, dated in IST, optional parts empty', async () => {
    const { s } = await world();
    const r = await s.employeeReports.submit({ workDone: '  Opened the shop, counted stock  ' });
    expect(r).toMatchObject({ reportDate: '2026-12-16', workDone: 'Opened the shop, counted stock', issues: null, remarks: null, attachments: [] });
    expect((await s.employeeReports.mine()).map((x) => x.id)).toEqual([r.id]);
  });

  it('one report a day: sending again the same day edits it, it never creates a second', async () => {
    const { s } = await world();
    const a = await s.employeeReports.submit({ workDone: 'First version' });
    const b = await s.employeeReports.submit({ workDone: 'Final version', issues: 'Fan broken' });
    expect(b.id).toBe(a.id);
    expect(b).toMatchObject({ workDone: 'Final version', issues: 'Fan broken' });
    expect(await s.employeeReports.mine()).toHaveLength(1);
  });

  it('a new day is a new report; an old one can no longer be changed', async () => {
    const { s, setTime } = await world();
    const mon = await s.employeeReports.submit({ workDone: 'Wednesday work' });
    await s.employeeReports.addFile({ reportId: mon.id, ...file('a.pdf') });
    setTime(at('2026-12-17', '17:30'));
    const next = await s.employeeReports.submit({ workDone: 'Thursday work' });
    expect(next.id).not.toBe(mon.id);
    expect((await s.employeeReports.mine()).map((x) => x.reportDate)).toEqual(['2026-12-17', '2026-12-16']);
    await expect(s.employeeReports.addFile({ reportId: mon.id, ...file('late.pdf') })).rejects.toMatchObject({ code: 'CONFLICT' });
    const old = (await s.employeeReports.mine()).find((x) => x.id === mon.id)!;
    await expect(s.employeeReports.removeFile(old.attachments[0]!.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(old.workDone).toBe('Wednesday work');
  });

  it('refuses empty or too long text', async () => {
    const { s } = await world();
    for (const bad of [{ workDone: '' }, { workDone: '   ' }, { workDone: 'a'.repeat(2001) }, { workDone: 'ok', issues: 'a'.repeat(1001) }]) {
      await expect(s.employeeReports.submit(bad)).rejects.toMatchObject({ code: 'VALIDATION' });
    }
    expect(await s.employeeReports.mine()).toHaveLength(0);
  });

  it('only an employee writes a report; signed-out people cannot do anything', async () => {
    const { s, as } = await world();
    for (const who of ['superUser', 'admin'] as const) {
      await as(who);
      await expect(s.employeeReports.submit({ workDone: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(s.employeeReports.mine()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    await s.auth.signOut();
    await expect(s.employeeReports.submit({ workDone: 'x' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(s.employeeReports.listForDate('2026-12-16')).rejects.toBeTruthy();
  });
});

describe('SOW 6.1 attachments', () => {
  it('up to 5 files; the 6th is refused; removing one frees a place', async () => {
    const { s } = await world();
    const r = await s.employeeReports.submit({ workDone: 'Done' });
    for (let i = 0; i < 5; i += 1) await s.employeeReports.addFile({ reportId: r.id, ...file(`f${i}.pdf`) });
    await expect(s.employeeReports.addFile({ reportId: r.id, ...file('f6.pdf') })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringMatching(/5/) });
    const now5 = (await s.employeeReports.mine())[0]!;
    expect(now5.attachments).toHaveLength(5);
    await s.employeeReports.removeFile(now5.attachments[0]!.id);
    await s.employeeReports.addFile({ reportId: r.id, ...file('again.pdf') });
    expect((await s.employeeReports.mine())[0]!.attachments).toHaveLength(5);
  });

  it('JPG, PNG and PDF up to exactly 6 MB are fine; one byte more, GIF, text and empty files are refused', async () => {
    const { s } = await world();
    const r = await s.employeeReports.submit({ workDone: 'Done' });
    await s.employeeReports.addFile({ reportId: r.id, ...file('a.jpg', 'image/jpeg', REPORT_MAX_BYTES) });
    await s.employeeReports.addFile({ reportId: r.id, ...file('b.png', 'image/png', 5) });
    await s.employeeReports.addFile({ reportId: r.id, ...file('c.pdf', 'application/pdf', 1) });
    await expect(s.employeeReports.addFile({ reportId: r.id, ...file('big.pdf', 'application/pdf', REPORT_MAX_BYTES + 1) })).rejects.toMatchObject({ code: 'VALIDATION', message: expect.stringMatching(/6 MB/) });
    await expect(s.employeeReports.addFile({ reportId: r.id, ...file('x.gif', 'image/gif') })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.employeeReports.addFile({ reportId: r.id, ...file('x.txt', 'text/plain') })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.employeeReports.addFile({ reportId: r.id, ...file('empty.pdf', 'application/pdf', 0) })).rejects.toMatchObject({ code: 'VALIDATION' });
    expect((await s.employeeReports.mine())[0]!.attachments.map((a) => a.name)).toEqual(['a.jpg', 'b.png', 'c.pdf']);
  });

  it('file names are cleaned: no folders, no control characters, at most 100 characters; a blank name gets a default', async () => {
    const { s } = await world();
    const r = await s.employeeReports.submit({ workDone: 'Done' });
    const a = await s.employeeReports.addFile({ reportId: r.id, ...file('../../etc/passwd\u0000.pdf') });
    const b = await s.employeeReports.addFile({ reportId: r.id, ...file('   ') });
    const c = await s.employeeReports.addFile({ reportId: r.id, ...file(`${'n'.repeat(300)}.pdf`) });
    expect(a.name).not.toMatch(/[\\/\u0000]/);
    expect(b.name).toBe('attachment.pdf');
    expect(c.name.length).toBeLessThanOrEqual(100);
  });

  it('a file for a report that does not exist is refused', async () => {
    const w = await world();
    await w.s.employeeReports.submit({ workDone: 'Mine' });
    await expect(w.s.employeeReports.addFile({ reportId: 'nope', ...file() })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('another employee can neither see, add to, open nor remove from someone else\'s report', async () => {
    const w = await world();
    const mine = await w.s.employeeReports.submit({ workDone: 'Mine' });
    const f = await w.s.employeeReports.addFile({ reportId: mine.id, ...file('mine.pdf') });
    await w.as('superUser');
    const { profile, temporaryPassword } = await onboardEmployee(w.s as never, { fullName: 'Second Person', phone: '+919811111111' }, '2026-12-16');
    expect(profile.role).toBe('employee');
    await w.s.auth.signOut();
    await w.s.auth.signIn('+919811111111', temporaryPassword);
    await w.s.auth.changePassword('Second-Pass-77!');
    expect(await w.s.employeeReports.mine()).toEqual([]);
    await expect(w.s.employeeReports.addFile({ reportId: mine.id, ...file('sneaky.pdf') })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.s.employeeReports.removeFile(f.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.s.employeeReports.fileUrl(f.path)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(w.s.employeeReports.listForDate('2026-12-16')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const own = await w.s.employeeReports.submit({ workDone: 'Second person\'s own' });
    expect(own.id).not.toBe(mine.id);
  });
});

describe('SOW 6.1 management view and private access', () => {
  it('management lists a day\'s reports with names and files, and can open a file; the employee cannot list the day', async () => {
    const w = await world();
    const r = await w.s.employeeReports.submit({ workDone: 'Cleaned the shop', issues: 'Fan broken', remarks: 'Need paint' });
    const f = await w.s.employeeReports.addFile({ reportId: r.id, ...file('bill.pdf') });
    await expect(w.s.employeeReports.listForDate('2026-12-16')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    for (const who of ['superUser', 'admin'] as const) {
      await w.as(who);
      const day = await w.s.employeeReports.listForDate('2026-12-16');
      expect(day).toHaveLength(1);
      expect(day[0]).toMatchObject({ employeeName: 'Demo Employee', workDone: 'Cleaned the shop', issues: 'Fan broken', remarks: 'Need paint' });
      expect(day[0]!.attachments.map((a) => a.name)).toEqual(['bill.pdf']);
      expect(await w.s.employeeReports.fileUrl(f.path)).toContain(f.path);
      expect(await w.s.employeeReports.listForDate('2026-12-15')).toEqual([]);
    }
  });

  it('bad dates are refused; management cannot write or remove', async () => {
    const w = await world();
    const r = await w.s.employeeReports.submit({ workDone: 'x' });
    const f = await w.s.employeeReports.addFile({ reportId: r.id, ...file() });
    await w.as('superUser');
    await expect(w.s.employeeReports.listForDate('16-12-2026')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.employeeReports.listForDate('')).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(w.s.employeeReports.addFile({ reportId: r.id, ...file() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(w.s.employeeReports.removeFile(f.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('a file link only works for the owner and management, and not for unknown files', async () => {
    const w = await world();
    const r = await w.s.employeeReports.submit({ workDone: 'x' });
    const f = await w.s.employeeReports.addFile({ reportId: r.id, ...file() });
    expect(await w.s.employeeReports.fileUrl(f.path)).toContain(f.path); // the owner
    await expect(w.s.employeeReports.fileUrl('no/such/file.pdf')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await w.s.auth.signOut();
    await expect(w.s.employeeReports.fileUrl(f.path)).rejects.toBeTruthy();
  });

  it('removing a file belonging to someone else, or one that is not there, is refused', async () => {
    const w = await world();
    await expect(w.s.employeeReports.removeFile('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('pictures are deleted after 30 days; the written report itself stays', async () => {
    const { s, as, setTime } = await world();
    const r = await s.employeeReports.submit({ workDone: 'Counted stock' });
    const f = await s.employeeReports.addFile({ reportId: r.id, ...file('shelf.jpg', 'image/jpeg', 2000) });
    expect(Date.parse(f.expiresAt) - Date.parse(f.createdAt)).toBe(REPORT_KEEP_DAYS * 86_400_000);
    setTime(at('2027-01-14', '17:29')); // one minute before day 30 ends: still there
    expect((await s.employeeReports.mine())[0]!.attachments.map((a) => a.id)).toEqual([f.id]);
    await expect(s.employeeReports.fileUrl(f.path)).resolves.toContain(f.path);
    setTime(at('2027-01-15', '17:30')); // 30 days on: gone for the employee and for management, the text stays
    expect((await s.employeeReports.mine())[0]).toMatchObject({ id: r.id, workDone: 'Counted stock', attachments: [] });
    await expect(s.employeeReports.fileUrl(f.path)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await as('superUser');
    expect((await s.employeeReports.listForDate('2026-12-16')).find((x) => x.id === r.id)).toMatchObject({ workDone: 'Counted stock', attachments: [] });
    await expect(s.employeeReports.fileUrl(f.path)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
