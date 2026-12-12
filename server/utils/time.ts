// Consistent UTC storage helpers + Asia/Kolkata (IST) business date helpers.

export function nowUtcIso(): string {
  return new Date().toISOString();
}

export function getIstDateString(offsetDays = 0, baseDate = new Date()): string {
  const shifted = new Date(baseDate.getTime() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(shifted);

  const year = parts.find((p) => p.type === 'year')?.value || '2026';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

export function istDateTimeUtcIso(offsetDays: number, hourIst: number, minuteIst = 0): string {
  const dateStr = getIstDateString(offsetDays);
  const hh = String(hourIst).padStart(2, '0');
  const mm = String(minuteIst).padStart(2, '0');
  return new Date(`${dateStr}T${hh}:${mm}:00+05:30`).toISOString();
}

export function getIstHourMinute(isoUtc: string): { hour: number; minute: number } {
  const d = new Date(isoUtc);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');
  return { hour, minute };
}

export function isAfterHoursIst(isoOrTime: string): boolean {
  const d = new Date(isoOrTime);
  if (Number.isNaN(d.getTime())) return false;
  const { hour } = getIstHourMinute(d.toISOString());
  // Working hours roughly 09:00–19:00 IST; outside is after-hours
  return hour < 9 || hour >= 19;
}
