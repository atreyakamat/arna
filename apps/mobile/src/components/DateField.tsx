import { useMemo, useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { addDays, istDate } from '@arna/business-logic';
import { Button, Icon, colors } from './ui';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** "2026-12-18" -> "Fri 18 Dec 2026"; anything else is returned unchanged. */
export function prettyDate(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return v;
  const dt = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()]} ${+m[3]!} ${MONTHS[+m[2]! - 1]!.slice(0, 3)} ${m[1]}`;
}

/** The weeks of one month as rows of 7 (null = blank), Monday first. */
export function monthGrid(year: number, month: number): (number | null)[][] {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay(); // 0 = Sunday
  const lead = (first + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const rows: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}

/**
 * A date picker built from plain views (no native module, works on every phone and in the browser preview).
 * value / onChange use "YYYY-MM-DD"; min / max are inclusive and the days outside them cannot be tapped.
 */
export function DateField({ label, value, onChange, min, max, optional, hint, error, disabled }: {
  label: string; value: string; onChange: (v: string) => void; min?: string; max?: string; optional?: boolean;
  hint?: string; error?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const today = istDate();
  const start = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : (max && max < today ? max : today);
  const [view, setView] = useState({ y: +start.slice(0, 4), m: +start.slice(5, 7) - 1 });
  const rows = useMemo(() => monthGrid(view.y, view.m), [view]);
  const shift = (dm: number) => setView((v) => { const t = v.y * 12 + v.m + dm; return { y: Math.floor(t / 12), m: t % 12 }; });
  const inRange = (d: string) => (!min || d >= min) && (!max || d <= max);
  const canPrev = !min || iso(view.y, view.m, 1) > min;
  const lastOfMonth = new Date(Date.UTC(view.y, view.m + 1, 0)).getUTCDate();
  const canNext = !max || iso(view.y, view.m, lastOfMonth) < max;
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 4 }}>{label}{optional ? ' (optional)' : ''}</Text>
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${label}: ${value ? prettyDate(value) : 'not set'}. Tap to choose a date`}
        disabled={disabled} onPress={() => { setView({ y: +start.slice(0, 4), m: +start.slice(5, 7) - 1 }); setOpen(true); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.outline, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: disabled ? colors.subtle : colors.card }}
      >
        <Icon name="calendar-outline" size={20} color={colors.primary} />
        <Text style={{ flex: 1, fontSize: 16, color: value ? colors.ink : colors.muted }}>{value ? prettyDate(value) : 'Choose a date'}</Text>
        {value && optional && !disabled ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={10} onPress={() => onChange('')}><Icon name="close-circle" size={20} color={colors.muted} /></Pressable>
        ) : null}
      </Pressable>
      {hint && !error ? <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>{hint}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ fontSize: 12, color: colors.danger, marginTop: 4 }}>{error}</Text> : null}
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable accessibilityLabel="Close calendar" onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 20 }}>
          <Pressable onPress={() => undefined} style={{ backgroundColor: colors.card, borderRadius: 20, padding: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous year" disabled={!canPrev} onPress={() => shift(-12)} hitSlop={8} style={{ opacity: canPrev ? 1 : 0.3, padding: 6 }}><Icon name="play-back" size={18} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Previous month" disabled={!canPrev} onPress={() => shift(-1)} hitSlop={8} style={{ opacity: canPrev ? 1 : 0.3, padding: 6 }}><Icon name="chevron-back" size={22} /></Pressable>
              <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700', color: colors.ink, minWidth: 140, textAlign: 'center' }}>{MONTHS[view.m]} {view.y}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Next month" disabled={!canNext} onPress={() => shift(1)} hitSlop={8} style={{ opacity: canNext ? 1 : 0.3, padding: 6 }}><Icon name="chevron-forward" size={22} /></Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Next year" disabled={!canNext} onPress={() => shift(12)} hitSlop={8} style={{ opacity: canNext ? 1 : 0.3, padding: 6 }}><Icon name="play-forward" size={18} /></Pressable>
            </View>
            <View style={{ flexDirection: 'row' }}>
              {DOW.map((d) => <Text key={d} style={{ flex: 1, textAlign: 'center', color: colors.muted, fontSize: 12, paddingVertical: 4 }}>{d}</Text>)}
            </View>
            {rows.map((r, i) => (
              <View key={i} style={{ flexDirection: 'row' }}>
                {r.map((d, j) => {
                  if (d === null) return <View key={j} style={{ flex: 1, height: 42 }} />;
                  const ds = iso(view.y, view.m, d);
                  const ok = inRange(ds);
                  const sel = ds === value;
                  return (
                    <Pressable key={j} accessibilityRole="button" accessibilityLabel={prettyDate(ds)} accessibilityState={{ disabled: !ok, selected: sel }}
                      disabled={!ok} onPress={() => { onChange(ds); setOpen(false); }}
                      style={{ flex: 1, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 21, backgroundColor: sel ? colors.primary : 'transparent', borderWidth: ds === today && !sel ? 1.5 : 0, borderColor: colors.primary }}>
                      <Text style={{ color: sel ? colors.onPrimary : ok ? colors.ink : colors.outline, fontWeight: sel ? '700' : '400' }}>{d}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
              {inRange(today) ? <View style={{ flex: 1 }}><Button title="Today" variant="secondary" onPress={() => { onChange(today); setOpen(false); }} /></View> : null}
              <View style={{ flex: 1 }}><Button title="Close" variant="secondary" onPress={() => setOpen(false)} /></View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

export const tomorrowIst = () => addDays(istDate(), 1);
