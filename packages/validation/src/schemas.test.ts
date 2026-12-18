import { describe, expect, it } from 'vitest';
import {
  ASSIGNED_ITEM_STATUSES, ASSIGNED_ITEM_STATUS_LABEL, attachmentSchema, createEmployeeSchema, decideItemSchema, isItemActive, isItemUnfinished, itemBlocksCheckout,
  normalisePhone, passwordChecks, passwordSchema, phoneE164Schema, validationMessage,
} from './index';

describe('phone numbers', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['91-9876543210', '+919876543210'],
    ['(98765) 43210', '+919876543210'],
    ['919876543210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['0091 98765 43210', '+919876543210'],
    ['  +91-98765-43210  ', '+919876543210'],
  ])('positive: %s', (input, want) => {
    expect(phoneE164Schema.safeParse(normalisePhone(input)).success).toBe(true);
    expect(normalisePhone(input)).toBe(want);
  });
  it.each([
    ['empty', ''],
    ['too short', '98765'],
    ['too long', '98765432101'],
    ['letters only', 'abcdefghij'],
    ['non-Indian prefix', '+1 415 555 0123'],
  ])('negative: %s is rejected', (_n, input) => {
    expect(phoneE164Schema.safeParse(normalisePhone(input)).success).toBe(false);
  });
  it.each([
    ['letter inside the number is stripped, leaving 9 digits', '98765 4321a'],
    ['two prefixes', '91 09876543210'],
  ])('ambiguous: %s is rejected, never silently "fixed"', (_n, input) => {
    expect(phoneE164Schema.safeParse(normalisePhone(input)).success).toBe(false);
  });
  it('a 10-digit local number that happens to start with 91 is not stripped', () => {
    expect(normalisePhone('9112345678')).toBe('+919112345678');
  });
});

describe('createEmployeeSchema', () => {
  it('defaults role to employee and trims the name', () => {
    expect(createEmployeeSchema.parse({ fullName: '  Asha ', phone: '9876543210' })).toMatchObject({ fullName: 'Asha', role: 'employee' });
  });
  it('rejects blank / whitespace-only names', () => {
    expect(createEmployeeSchema.safeParse({ fullName: '   ', phone: '9876543210' }).success).toBe(false);
  });
  it('rejects an unknown role (no privilege escalation by typo)', () => {
    expect(createEmployeeSchema.safeParse({ fullName: 'A', phone: '9876543210', role: 'root' }).success).toBe(false);
  });
});

describe('attachments', () => {
  const ok = { mimeType: 'image/jpeg', sizeBytes: 1024 };
  it('positive: jpeg, png, pdf up to exactly 10 MB', () => {
    for (const m of ['image/jpeg', 'image/png', 'application/pdf'])
      expect(attachmentSchema.safeParse({ mimeType: m, sizeBytes: 10 * 1024 * 1024 }).success).toBe(true);
  });
  it.each([
    ['one byte over the limit', { ...ok, sizeBytes: 10 * 1024 * 1024 + 1 }],
    ['zero bytes', { ...ok, sizeBytes: 0 }],
    ['negative size', { ...ok, sizeBytes: -5 }],
    ['fractional size', { ...ok, sizeBytes: 10.5 }],
    ['gif', { ...ok, mimeType: 'image/gif' }],
    ['executable', { ...ok, mimeType: 'application/x-msdownload' }],
    ['mime in odd case', { ...ok, mimeType: 'IMAGE/JPEG' }],
  ])('negative: %s', (_n, v) => expect(attachmentSchema.safeParse(v).success).toBe(false));
});

describe('password policy (min 6, uppercase, lowercase, number, symbol)', () => {
  it.each(['Aa-bc1', 'Strong-Pass-9', 'Abc!de2', 'Zz@123'])('accepts %s', (p) => {
    expect(passwordSchema.safeParse(p).success).toBe(true);
  });
  it.each([
    ['too short', 'Aa-b1'],
    ['no uppercase', 'aa-bc1'],
    ['no lowercase', 'AA-BC1'],
    ['no symbol', 'Abcdef1'],
    ['no number', 'Aa-bcdef'],
    ['empty', ''],
    ['over 72 characters', `Aa-${'x'.repeat(70)}`],
  ])('rejects %s', (_n, p) => expect(passwordSchema.safeParse(p).success).toBe(false));
  it('a space counts as a symbol (ambiguous, accepted)', () => {
    expect(passwordSchema.safeParse('Abc de1').success).toBe(true);
  });
});

describe('password UX helpers', () => {
  it('ticks off each rule as the password improves', () => {
    expect(passwordChecks('').every((c) => !c.ok)).toBe(true);
    expect(passwordChecks('Abc!12').every((c) => c.ok)).toBe(true);
    expect(passwordChecks('abcdef').map((c) => c.ok)).toEqual([true, false, true, false, false, true]);
  });
  it('turns a Zod failure into readable text, not JSON', () => {
    const r = passwordSchema.safeParse('abcdef');
    const msg = validationMessage(r.success ? null : r.error);
    expect(msg).toBe('Include an uppercase letter. Include a number. Include a symbol.');
    expect(msg).not.toContain('{');
  });
});

describe('common-password floor (stand-in for leaked-password protection)', () => {
  it('rejects common passwords, swaps, trailing digits and repeats', async () => {
    const { isCommonPassword, passwordSchema } = await import('./domain');
    for (const p of ['Password1!', 'P@ssw0rd', 'Welcome123!', 'Qwerty@123', 'Admin#123', 'aaaaaa!A', 'Arna-123', 'Goa@1234'.slice(0, 8)]) {
      expect(isCommonPassword(p), p).toBe(true);
    }
    expect(passwordSchema.safeParse('Password1!').success).toBe(false);
  });
  it('accepts ordinary strong passwords, including the demo and temporary-style ones', async () => {
    const { isCommonPassword, passwordSchema } = await import('./domain');
    for (const p of ['Tulsi-Ghar-84', 'Blue.Heron.27', 'Temp-Pass-1', 'Nimbu!Pani9']) {
      expect(isCommonPassword(p), p).toBe(false);
      expect(passwordSchema.safeParse(p).success, p).toBe(true);
    }
  });
});

describe('task states and the check-out rule (0032)', () => {
  const base = { status: 'open' as const, isRequired: true, dueDate: null as string | null, createdAt: '2026-12-16T04:00:00Z' };
  it('active states are the ones still to work on; waiting for approval is unfinished but not active', () => {
    expect(['open', 'accepted', 'in_progress', 'changes_requested'].every((x) => isItemActive(x as never))).toBe(true);
    expect(isItemActive('submitted')).toBe(false);
    expect(isItemUnfinished('submitted')).toBe(true);
    expect(isItemUnfinished('done') || isItemUnfinished('cancelled')).toBe(false);
  });
  it('a required item blocks only on the day it is due, or the day it was given without a date (IST)', () => {
    expect(itemBlocksCheckout({ ...base, dueDate: '2026-12-16' }, '2026-12-16')).toBe(true);
    expect(itemBlocksCheckout({ ...base, dueDate: '2026-12-15' }, '2026-12-16')).toBe(false);
    expect(itemBlocksCheckout({ ...base, dueDate: '2026-12-17' }, '2026-12-16')).toBe(false);
    expect(itemBlocksCheckout(base, '2026-12-16')).toBe(true);
    expect(itemBlocksCheckout(base, '2026-12-17')).toBe(false);
    // 23:00 IST on the 15th is 17:30 UTC on the 15th; 00:30 IST on the 16th is 19:00 UTC on the 15th
    expect(itemBlocksCheckout({ ...base, createdAt: '2026-12-15T19:00:00Z' }, '2026-12-16')).toBe(true);
    expect(itemBlocksCheckout({ ...base, isRequired: false }, '2026-12-16')).toBe(false);
    expect(itemBlocksCheckout({ ...base, status: 'submitted' }, '2026-12-16')).toBe(false);
    expect(itemBlocksCheckout({ ...base, status: 'changes_requested' }, '2026-12-16')).toBe(true);
  });
  it('asking for changes needs a note; approving does not', () => {
    expect(decideItemSchema.safeParse({ id: 'x', approve: true }).success).toBe(true);
    expect(decideItemSchema.safeParse({ id: 'x', approve: false, note: '  ' }).success).toBe(false);
    expect(decideItemSchema.safeParse({ id: 'x', approve: false, note: 'Redo it' }).success).toBe(true);
    expect(decideItemSchema.safeParse({ id: 'x', approve: false, note: 'x'.repeat(501) }).success).toBe(false);
  });
  it('every state has plain words', () => {
    expect(ASSIGNED_ITEM_STATUSES.every((x) => ASSIGNED_ITEM_STATUS_LABEL[x].length > 0)).toBe(true);
    expect(ASSIGNED_ITEM_STATUS_LABEL.cancelled).toBe('Closed by management');
  });
});
