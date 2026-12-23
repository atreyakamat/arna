// Display helpers shared by web and mobile. Pure and locale-independent (no Intl), so the phone,
// the browser and the tests all print exactly the same thing. Everything is in IST.
import type { AttendanceVerification } from '@arna/validation';

const IST_OFFSET_MS = 330 * 60_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** ISO instant -> "09:04" in IST (24-hour, what a shift schedule uses). Invalid input -> "--:--". */
export function formatTimeIst(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '--:--';
  const d = new Date(t + IST_OFFSET_MS);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const utcOf = (date: string) => new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)));

/** "2026-12-17" -> "Thursday, 17 Dec 2026". */
export function formatDateLong(date: string): string {
  const d = utcOf(date);
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "2026-12-18" -> "Fri 18 Dec". */
export function formatDateShort(date: string): string {
  const d = utcOf(date);
  return `${WEEKDAYS[d.getUTCDay()]!.slice(0, 3)} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** ISO instant -> "17 Dec, 09:04" in IST. */
export function formatDateTimeIst(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t + IST_OFFSET_MS);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "Good morning" before 12:00 IST, "Good afternoon" before 17:00, else "Good evening". */
export function greeting(nowMs: number): string {
  const h = new Date(nowMs + IST_OFFSET_MS).getUTCHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** "Priya Nair" -> "PN", "Asha" -> "A", "" -> "?". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0]![0]! + (parts.length > 1 ? parts[parts.length - 1]![0]! : '')).toUpperCase();
}

/** "09:00" + 10 -> "09:10". Wraps past midnight. */
export function addMinutesToTime(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = (((h ?? 0) * 60 + (m ?? 0) + minutes) % 1440 + 1440) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/** Plain-language status of one punch, short enough for a badge. */
export const VERIFICATION_LABEL: Record<AttendanceVerification, string> = {
  verified: 'Verified',
  outside_geofence: 'Outside work area',
  unverified_gps_unavailable: 'No GPS signal',
  permission_denied: 'Location turned off',
  manual_correction: 'Corrected by manager',
  automatic: 'Checked out automatically',
};

/** Why a check-in was marked late, e.g. "Shift starts 09:00; check-in was allowed until 09:10." */
export function lateExplanation(shiftStart: string | null, graceMinutes: number | null): string {
  if (!shiftStart) return 'Checked in after the shift start.';
  const start = shiftStart.slice(0, 5);
  return graceMinutes && graceMinutes > 0
    ? `Shift starts ${start}; check-in was allowed until ${addMinutesToTime(start, graceMinutes)}.`
    : `Shift starts ${start}.`;
}

/**
 * The text of the notification management gets for a check-in/out. Mirrors public.notify_attendance and
 * public.notify_early_checkout (0014) so the demo adapter reads exactly like the real backend.
 */
/** Automatic note on a person's first ever check-in when they were late or had no shift yet (mirrors 0020). */
export const NEW_HIRE_NOTE = 'New to the job (automatic)';

export function attendanceNotificationText(e: {
  employeeName: string; eventType: 'check_in' | 'check_out'; occurredAt: string; workplaceName: string | null;
  verification: AttendanceVerification; distanceM: number | null; isLate: boolean; shiftStart: string | null; reason: string | null;
}): { title: string; body: string; flagged: boolean } {
  let flag: string | null = null;
  if (e.verification === 'outside_geofence') flag = `Outside work area (${Math.round(e.distanceM ?? 0)} m)`;
  else if (e.verification === 'unverified_gps_unavailable' || e.verification === 'permission_denied') flag = 'Location not confirmed';
  const newHire = !!e.reason && e.reason.includes(NEW_HIRE_NOTE.replace(' (automatic)', ''));
  if (newHire) flag = ['New to the job (first check-in)', flag].filter(Boolean).join(' · ');
  if (e.isLate) flag = [`Late (shift ${(e.shiftStart ?? '').slice(0, 5)})`, flag].filter(Boolean).join(' · ');
  let body = [formatTimeIst(e.occurredAt), e.workplaceName, flag].filter(Boolean).join(' · ');
  if (e.reason && (e.verification !== 'verified' || newHire)) body += ` · “${e.reason.slice(0, 200)}”`;
  return { title: `${e.employeeName} ${e.eventType === 'check_in' ? 'checked in' : 'checked out'}`, body, flagged: flag !== null };
}

export function earlyCheckoutNotificationText(n: { body: string }, employeeName: string, notDone: string[], reason: string) {
  return { title: `${employeeName} left early`, body: `${n.body} · Not done: ${notDone.join(', ') || '-'} · “${reason.slice(0, 200)}”`, flagged: true };
}

/**
 * A task typed or spoken in one go (for example with the keyboard's microphone or Wispr Flow). The first sentence,
 * up to 120 characters, becomes the title; when the text says more, all of it is kept as the details.
 */
export function splitTaskText(text: string): { title: string; details: string | null } {
  const whole = text.trim();
  if (whole === '') return { title: '', details: null };
  const firstLine = whole.split(/\r?\n/)[0]!.trim();
  const sentence = (/^.*?[.!?](?=\s|$)/.exec(firstLine)?.[0] ?? firstLine).trim();
  let title = sentence.replace(/[.\s]+$/, '');
  if (title.length > 120) {
    const cut = title.slice(0, 119);
    const space = cut.lastIndexOf(' ');
    title = `${(space > 60 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  const said = whole.replace(/[.\s]+$/, '');
  return { title, details: said === title ? null : whole };
}
