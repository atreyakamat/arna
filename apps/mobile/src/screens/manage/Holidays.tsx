import { DateField, prettyDate } from '../../components/DateField';
import { istDate } from '@arna/business-logic';
import { hoursLabel, newWeek, shiftForHours, weekFromSchedule } from '@arna/services';
import { TimeField } from '../../components/TimeField';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button, Card, Chip, ChipRow, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../../components/ui';
import { confirm } from '../../confirm';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/** Holidays for everyone, and one-off day changes (day off or different hours) for one person. */
export default function Holidays() {
  const { schedules, employees } = useServices();
  const { data, error, loading, reload } = useAsync(async () => {
    const [holidays, shifts, people] = await Promise.all([schedules.listHolidays(), schedules.listShifts(), employees.list()]);
    return { holidays, shifts, staff: people.filter((p) => p.role === 'employee' && p.isActive) };
  });
  useReloadOnFocus(reload);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [who, setWho] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [dayDate, setDayDate] = useState('');
  const [choice, setChoice] = useState<'off' | 'hours'>('off');
  const [start, setStart] = useState(newWeek().start);
  const [end, setEnd] = useState(newWeek().end);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const run = async (what: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(what); setFail(null); setNote(null);
    try { await fn(); setNote(ok); await reload({ silent: true }); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  };
  const person = who || data?.staff[0]?.id || '';
  const changes = useAsync(async () => (person ? schedules.listOverrides(person) : []), [person]);
  useReloadOnFocus(changes.reload);
  const upcoming = (changes.data ?? []).filter((o) => o.date >= istDate()).sort((a, b) => a.date.localeCompare(b.date));

  const hours = (id: string | null) => { const s = data?.shifts.find((x) => x.id === id); return s ? hoursLabel(s) : 'other hours'; };

  return (
    <Page>
      <Title>Holidays and day changes</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {note ? <Text accessibilityRole="alert" style={{ color: colors.ok, marginBottom: 8 }}>{note}</Text> : null}
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>{editing ? 'Change this holiday' : 'Add a holiday (for everyone)'}</Text>
        <DateField label="Date" value={date} onChange={setDate} />
        <Field label="Name" value={name} onChangeText={setName} maxLength={100} />
        <Button title={editing ? 'Save changes' : 'Add holiday'} busy={busy === 'h'} disabled={!date.trim() || !name.trim()}
          onPress={() => void run('h', async () => {
            if (editing) await schedules.updateHoliday(editing, { date: date.trim(), name }); else await schedules.addHoliday({ date: date.trim(), name });
            setDate(''); setName(''); setEditing(null);
          }, editing ? 'Holiday changed' : 'Holiday added')} />
        {editing ? <Button title="Cancel" variant="secondary" onPress={() => { setEditing(null); setDate(''); setName(''); }} /> : null}
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Importing a whole list from a CSV file is on the web dashboard (Admin).</Text>
      </Card>
      {loading && !data ? <Loading /> : null}
      {data && data.holidays.length === 0 ? <Empty title="No holidays yet" /> : null}
      {data?.holidays.map((h) => (
        <Card key={h.date}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.ink, flex: 1 }}><Text style={{ fontWeight: '700' }}>{h.name}</Text>{'\n'}{prettyDate(h.date)}</Text>
            <Button title="Edit" variant="secondary" onPress={() => { setEditing(h.date); setDate(h.date); setName(h.name); setNote(null); setFail(null); }} />
            <Button title="Remove" variant="secondary" onPress={() => confirm(`Remove ${h.name}?`, `${prettyDate(h.date)} becomes a working day again for everyone who normally works that day.`, 'Remove', () => void run(`r${h.date}`, () => schedules.removeHoliday(h.date), 'Holiday removed'))} busy={busy === `r${h.date}`} />
          </View>
        </Card>
      ))}

      <SectionTitle>One-off change for one person</SectionTitle>
      {data && data.staff.length > 0 ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 6 }}>Person</Text>
          <ChipRow>{data.staff.map((p) => <Chip key={p.id} label={p.fullName} selected={person === p.id} onPress={() => setWho(p.id)} />)}</ChipRow>
          <DateField label="Date" value={dayDate} onChange={setDayDate} />
          <ChipRow>
            <Chip label="Day off" selected={choice === 'off'} onPress={() => setChoice('off')} />
            <Chip label="Different hours" selected={choice === 'hours'} onPress={() => setChoice('hours')} />
          </ChipRow>
          {choice === 'hours' ? (
            <>
              <TimeField label="From" value={start} onChange={setStart} />
              <TimeField label="To" value={end} onChange={setEnd} />
            </>
          ) : null}
          <Button title="Save change" busy={busy === 'o'} disabled={!dayDate.trim() || !person}
            onPress={() => void run('o', async () => {
              let shiftId: string | null = null;
              if (choice === 'hours') {
                // the same unpaid break and late minutes as their usual week
                const usual = weekFromSchedule(await schedules.listWeekly(person), data.shifts);
                shiftId = await shiftForHours(schedules, { startTime: start, endTime: end, breakMinutes: Number(usual.breakMinutes), graceMinutes: Number(usual.graceMinutes) });
              }
              await schedules.setOverride({ employeeId: person, date: dayDate.trim(), isOff: choice === 'off', shiftId });
              setDayDate('');
              await changes.reload({ silent: true });
            }, 'Change saved')} />
          {upcoming.map((o) => (
            <View key={o.date} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <Text style={{ color: colors.ink, flex: 1 }}>{prettyDate(o.date)}: {o.isOff ? 'Day off' : `Works ${hours(o.shiftId)}`}</Text>
              <Button title="Undo" variant="secondary" busy={busy === `o${o.date}`} onPress={() => void run(`o${o.date}`, async () => { await schedules.removeOverride(person, o.date); await changes.reload({ silent: true }); }, 'Change removed')} />
            </View>
          ))}
        </Card>
      ) : <Empty title="No active employees yet" />}
    </Page>
  );
}
