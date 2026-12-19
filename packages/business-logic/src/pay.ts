// Money and time formatting for pay screens. The hours and salary rules themselves live in hours.ts (mirrors 0043).

const inr = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
/** ₹1,23,456 or ₹1,234.50 (Indian grouping; paise shown only when there are any). Negative amounts get a minus sign. */
export function formatRupees(paise: number): string {
  const sign = paise < 0 ? '−' : '';
  const abs = Math.abs(paise);
  const text = abs % 100 === 0 ? inr.format(abs / 100) : new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(abs / 100);
  return `${sign}₹${text}`;
}

/** 1020 -> "17 h", 1050 -> "17 h 30 min", 45 -> "45 min". */
export function formatHours(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
