import { describe, expect, it } from 'vitest';
import {
  VERIFICATION_LABEL, addMinutesToTime, formatDateLong, formatDateShort, formatDateTimeIst, formatTimeIst, greeting, initials, lateExplanation, splitTaskText,
} from './format';

describe('display formatting (IST, locale independent)', () => {
  it('times are IST and 24-hour', () => {
    expect(formatTimeIst('2026-12-17T03:34:00Z')).toBe('09:04');
    expect(formatTimeIst('2026-12-17T18:40:00Z')).toBe('00:10'); // next IST day
    expect(formatTimeIst('nonsense')).toBe('--:--');
    expect(formatDateTimeIst('2026-12-17T03:34:00Z')).toBe('17 Dec, 09:04');
    expect(formatDateTimeIst('x')).toBe('');
  });
  it('dates', () => {
    expect(formatDateLong('2026-12-17')).toBe('Thursday, 17 Dec 2026');
    expect(formatDateShort('2026-12-20')).toBe('Sun 20 Dec');
    expect(formatDateShort('2027-01-01')).toBe('Fri 1 Jan');
  });
  it('greeting follows the IST clock', () => {
    expect(greeting(Date.parse('2026-12-17T09:00:00+05:30'))).toBe('Good morning');
    expect(greeting(Date.parse('2026-12-17T12:00:00+05:30'))).toBe('Good afternoon');
    expect(greeting(Date.parse('2026-12-17T17:00:00+05:30'))).toBe('Good evening');
  });
  it('initials', () => {
    expect(initials('Priya Nair')).toBe('PN');
    expect(initials('  asha  ')).toBe('A');
    expect(initials('Mary Ann de Souza')).toBe('MS');
    expect(initials('')).toBe('?');
  });
  it('adds minutes to a clock time', () => {
    expect(addMinutesToTime('09:00', 10)).toBe('09:10');
    expect(addMinutesToTime('23:55', 10)).toBe('00:05');
    expect(addMinutesToTime('00:05', -10)).toBe('23:55');
  });
  it('explains lateness in plain words', () => {
    expect(lateExplanation('09:00:00', 10)).toBe('Shift starts 09:00; check-in was allowed until 09:10.');
    expect(lateExplanation('09:00', 0)).toBe('Shift starts 09:00.');
    expect(lateExplanation(null, null)).toBe('Checked in after the shift start.');
  });
  it('has a label for every verification state', () => {
    for (const v of Object.values(VERIFICATION_LABEL)) expect(v.length).toBeGreaterThan(3);
  });
});

describe('attendance notification text (mirrors 0014 SQL)', () => {
  it('plain, flagged outside, late and early', async () => {
    const { attendanceNotificationText, earlyCheckoutNotificationText } = await import('./format');
    const base = { employeeName: 'Asha', eventType: 'check_in' as const, occurredAt: '2026-12-17T03:34:00Z', workplaceName: 'Shop',
      verification: 'verified' as const, distanceM: 10, isLate: false, shiftStart: '09:00', reason: null };
    expect(attendanceNotificationText(base)).toEqual({ title: 'Asha checked in', body: '09:04 · Shop', flagged: false });
    expect(attendanceNotificationText({ ...base, verification: 'outside_geofence', distanceM: 385.4, reason: 'At supplier' }))
      .toEqual({ title: 'Asha checked in', body: '09:04 · Shop · Outside work area (385 m) · “At supplier”', flagged: true });
    expect(attendanceNotificationText({ ...base, isLate: true, shiftStart: '09:00:00' }).body).toBe('09:04 · Shop · Late (shift 09:00)');
    expect(attendanceNotificationText({ ...base, verification: 'permission_denied', isLate: true, reason: 'GPS off' }).body)
      .toBe('09:04 · Shop · Late (shift 09:00) · Location not confirmed · “GPS off”');
    const out = attendanceNotificationText({ ...base, eventType: 'check_out' });
    expect(earlyCheckoutNotificationText(out, 'Asha', ['Lock up', 'Count till'], 'Bus'))
      .toEqual({ title: 'Asha left early', body: '09:04 · Shop · Not done: Lock up, Count till · “Bus”', flagged: true });
  });
});

describe('splitTaskText', () => {
  it('one short sentence is just the title', () => {
    expect(splitTaskText('  Get a quote for the AC repair. ')).toEqual({ title: 'Get a quote for the AC repair', details: null });
  });
  it('more than one sentence keeps everything as the details', () => {
    expect(splitTaskText('Get two AC quotes. Ask Ramesh and the Mapusa shop, and send me both by Friday.'))
      .toEqual({ title: 'Get two AC quotes', details: 'Get two AC quotes. Ask Ramesh and the Mapusa shop, and send me both by Friday.' });
  });
  it('a long run-on sentence is cut at a word for the title', () => {
    const long = 'Please call the electricity office about the bill for the Parra villas because the meter reading looks wrong and we were charged twice last month';
    const r = splitTaskText(long);
    expect(r.title.length).toBeLessThanOrEqual(120);
    expect(r.title.endsWith('…')).toBe(true);
    expect(r.details).toBe(long);
  });
  it('empty stays empty', () => {
    expect(splitTaskText('   ')).toEqual({ title: '', details: null });
  });
});
