import { useState } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { WEEKDAY_NAMES, addDays, istDate, type ResolvedDay } from '@arna/business-logic';
import { type Shift } from '@arna/validation';
import { Card, ErrorBanner, Loading, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync } from '../useAsync';
import { CheckIn } from './CheckIn';
import { Checklist } from './Checklist';

const DAYS = 7;
const OFF = { override: 'Day off', holiday: 'Holiday', weekly_off: 'Weekly off' } as const;

interface Row {
  date: string;
  day: ResolvedDay;
}

function describe(day: ResolvedDay, shifts: Shift[]): string {
  if (day.kind === 'off') return OFF[day.reason];
  const s = shifts.find((x) => x.id === day.shiftId);
  return s ? `${s.name} · ${s.startTime}–${s.endTime}` : 'Working';
}

/** Employee home: today's shift (Asia/Kolkata date) and the next week. */
export default function Today() {
  const { schedules, workplaces: workplacesSvc } = useServices();
  const { session } = useSession();
  const { data, error, loading, reload } = useAsync(async () => {
    const start = istDate();
    const dates = Array.from({ length: DAYS }, (_, i) => addDays(start, i));
    const [shifts, workplaces, days] = await Promise.all([
      schedules.listShifts(),
      workplacesSvc.listForEmployee(session!.profileId),
      Promise.all(dates.map((d) => schedules.resolve(session!.profileId, d))),
    ]);
    const rows: Row[] = dates.map((date, i) => ({ date, day: days[i] as ResolvedDay }));
    return { shifts, workplaces, rows };
  });

  const [checklistVersion, setChecklistVersion] = useState(0);
  const today = data?.rows[0];
  const weekdayName = (date: string) => WEEKDAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()]!;

  const header = (
    <View>
      <Title>Today</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {today && data ? (
        <Card>
          <Text style={{ color: colors.muted }}>{weekdayName(today.date)}, {today.date}</Text>
          <Text style={{ fontSize: 20, fontWeight: '700', color: colors.ink, marginTop: 4 }}>{describe(today.day, data.shifts)}</Text>
        </Card>
      ) : null}
      {data ? <CheckIn workplaces={data.workplaces} onChanged={() => setChecklistVersion((v) => v + 1)} /> : null}
      {data ? <Checklist version={checklistVersion} /> : null}
      {data ? <Text style={{ fontWeight: '600', marginVertical: 8, color: colors.ink }}>This week</Text> : null}
    </View>
  );

  // The whole screen scrolls (a long checklist must never push the week out of reach).
  return (
    <FlatList
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 20 }}
      ListHeaderComponent={header}
      data={data ? data.rows.slice(1) : []}
      keyExtractor={(r) => r.date}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
      renderItem={({ item }) => (
        <Card>
          <Text style={{ color: colors.muted }}>{weekdayName(item.date).slice(0, 3)} · {item.date}</Text>
          <Text style={{ color: colors.ink, marginTop: 2 }}>{data ? describe(item.day, data.shifts) : ''}</Text>
        </Card>
      )}
    />
  );
}
