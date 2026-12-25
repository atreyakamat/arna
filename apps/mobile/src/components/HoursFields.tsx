import { useState } from 'react';
import { Text, View } from 'react-native';
import { WEEKDAY_DISPLAY_ORDER, WEEKDAY_NAMES } from '@arna/business-logic';
import type { DayTimes, WeekDraft } from '@arna/services';
import { Chip, ChipRow, Field, colors } from './ui';

/** "9:00" and "900" become "09:00" when the box is left. Anything else is left for the save check to explain. */
const tidy = (v: string) => {
  const m = /^\s*(\d{1,2})[:.]?(\d{2})\s*$/.exec(v);
  return m ? `${m[1]!.padStart(2, '0')}:${m[2]}` : v;
};

export function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <Field label={`${label} (24 hour)`} value={value} onChangeText={onChange} onBlur={() => onChange(tidy(value))} keyboardType="numbers-and-punctuation" placeholder="09:00" maxLength={5} />;
}

/** One person's work days and hours. Nothing to name or pick: just days and times. */
export function HoursFields({ value, onChange }: { value: WeekDraft; onChange: (v: WeekDraft) => void }) {
  const [split, setSplit] = useState(false);
  const showSplit = split || Object.keys(value.own).length > 0;
  const set = (patch: Partial<WeekDraft>) => onChange({ ...value, ...patch });
  const times = (d: number): DayTimes => value.own[d] ?? { start: value.start, end: value.end };
  const setDay = (d: number, patch: Partial<DayTimes>) => set({ own: { ...value.own, [d]: { ...times(d), ...patch } } });

  return (
    <View>
      <ChipRow>
        {WEEKDAY_DISPLAY_ORDER.map((d) => (
          <Chip key={d} label={WEEKDAY_NAMES[d]!.slice(0, 3)} selected={value.days.includes(d)}
            onPress={() => set({ days: value.days.includes(d) ? value.days.filter((x) => x !== d) : [...value.days, d] })} />
        ))}
      </ChipRow>
      <TimeField label="Starts" value={value.start} onChange={(start) => set({ start })} />
      <TimeField label="Ends" value={value.end} onChange={(end) => set({ end })} />
      <Field label="Unpaid break (minutes)" value={value.breakMinutes} onChangeText={(breakMinutes) => set({ breakMinutes })} keyboardType="number-pad" />
      <Field label="Late after (minutes)" value={value.graceMinutes} onChangeText={(graceMinutes) => set({ graceMinutes })} keyboardType="number-pad" />
      <ChipRow>
        <Chip label="Different hours on some days" selected={showSplit} onPress={() => { setSplit(!showSplit); if (showSplit) set({ own: {} }); }} />
      </ChipRow>
      {showSplit && WEEKDAY_DISPLAY_ORDER.filter((d) => value.days.includes(d)).map((d) => (
        <View key={d}>
          <TimeField label={`${WEEKDAY_NAMES[d]} starts`} value={times(d).start} onChange={(start) => setDay(d, { start })} />
          <TimeField label={`${WEEKDAY_NAMES[d]} ends`} value={times(d).end} onChange={(end) => setDay(d, { end })} />
        </View>
      ))}
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>Days not selected are weekly offs.</Text>
    </View>
  );
}
