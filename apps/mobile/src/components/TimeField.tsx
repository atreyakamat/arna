import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { Button, Icon, colors } from './ui';

const pad = (n: number) => String(n).padStart(2, '0');
const parse = (v: string) => { const m = /^([01]\d|2[0-3]):([0-5]\d)/.exec(v); return m ? { h: +m[1]!, m: +m[2]! } : null; };
/** "18:30" -> "6:30 PM"; anything else is returned unchanged. */
export function prettyTime(v: string): string {
  const t = parse(v);
  return t ? `${t.h % 12 === 0 ? 12 : t.h % 12}:${pad(t.m)} ${t.h < 12 ? 'AM' : 'PM'}` : v;
}
const HOURS = [[12, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]];
const MINUTES = [[0, 5, 10, 15], [20, 25, 30, 35], [40, 45, 50, 55]];

/**
 * A time picker built from plain views, like DateField (no native module, so no new app to install).
 * value / onChange use "HH:MM" in 24 hours; people see and tap AM and PM.
 */
export function TimeField({ label, value, onChange, optional, hint }: {
  label: string; value: string; onChange: (v: string) => void; optional?: boolean; hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const t = parse(value) ?? { h: 9, m: 0 };
  const set = (h: number, m: number) => onChange(`${pad(h)}:${pad(m)}`);
  const pm = t.h >= 12;
  const step = (by: number) => { const all = (t.h * 60 + t.m + by + 1440) % 1440; set(Math.floor(all / 60), all % 60); };
  const cell = (text: string, name: string, on: boolean, press: () => void) => (
    <Pressable key={name} accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ selected: on }} onPress={press}
      style={{ flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: on ? colors.primary : colors.subtle }}>
      <Text style={{ color: on ? colors.onPrimary : colors.ink, fontWeight: on ? '700' : '500', fontSize: 16 }}>{text}</Text>
    </Pressable>
  );
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontSize: 13, fontWeight: '600', color: colors.ink, marginBottom: 4 }}>{label}{optional ? ' (optional)' : ''}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value ? prettyTime(value) : 'not set'}. Tap to choose a time`}
        onPress={() => { if (!parse(value)) set(9, 0); setOpen(true); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: colors.outline, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: colors.card }}>
        <Icon name="time-outline" size={20} color={colors.accent} />
        <Text style={{ flex: 1, fontSize: 16, color: value ? colors.ink : colors.muted }}>{value ? prettyTime(value) : 'Choose a time'}</Text>
        {value && optional ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Clear ${label}`} hitSlop={10} onPress={() => onChange('')}><Icon name="close-circle" size={20} color={colors.muted} /></Pressable>
        ) : null}
      </Pressable>
      {hint ? <Text style={{ fontSize: 12, color: colors.muted, marginTop: 4 }}>{hint}</Text> : null}
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable accessibilityLabel="Close time picker" onPress={() => setOpen(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'center', padding: 20 }}>
          <Pressable onPress={() => undefined} style={{ backgroundColor: colors.card, borderRadius: 20, padding: 16, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Pressable accessibilityRole="button" accessibilityLabel="One minute earlier" hitSlop={8} onPress={() => step(-1)} style={{ padding: 10 }}><Icon name="remove" size={22} /></Pressable>
              <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={{ fontSize: 28, fontWeight: '800', color: colors.ink }}>{prettyTime(`${pad(t.h)}:${pad(t.m)}`)}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="One minute later" hitSlop={8} onPress={() => step(1)} style={{ padding: 10 }}><Icon name="add" size={22} /></Pressable>
            </View>
            <View style={{ flexDirection: 'row', gap: 6 }}>{cell('AM', 'AM', !pm, () => set(t.h % 12, t.m))}{cell('PM', 'PM', pm, () => set((t.h % 12) + 12, t.m))}</View>
            <Text style={{ color: colors.muted, fontSize: 12 }}>Hour</Text>
            {HOURS.map((r) => <View key={r[0]} style={{ flexDirection: 'row', gap: 6 }}>{r.map((h) => cell(String(h), `${h} o’clock`, t.h % 12 === h % 12, () => set((h % 12) + (pm ? 12 : 0), t.m)))}</View>)}
            <Text style={{ color: colors.muted, fontSize: 12 }}>Minutes</Text>
            {MINUTES.map((r) => <View key={r[0]} style={{ flexDirection: 'row', gap: 6 }}>{r.map((m) => cell(pad(m), `${m} minutes`, t.m === m, () => set(t.h, m)))}</View>)}
            <Button title="Done" onPress={() => setOpen(false)} />
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}
