/** This month and the two before, newest first, as YYYY-MM. */
export function recentMonths(today: string, count = 3): string[] {
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - i);
    return d.toISOString().slice(0, 7);
  });
}
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2026-12" -> "December 2026". Written out because not every phone's JavaScript engine has month names. */
export const monthName = (m: string): string => `${NAMES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
/** "2026-12" -> "Dec 2026". */
export const shortMonth = (m: string): string => `${NAMES[Number(m.slice(5, 7)) - 1]!.slice(0, 3)} ${m.slice(0, 4)}`;
