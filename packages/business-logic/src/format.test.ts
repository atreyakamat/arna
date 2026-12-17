import { describe, expect, it } from 'vitest';
import {
  VERIFICATION_LABEL, addMinutesToTime, formatDateLong, formatDateShort, formatDateTimeIst, formatTimeIst, greeting, initials, lateExplanation,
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
