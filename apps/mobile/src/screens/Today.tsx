import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { RefreshControl, Text, View } from 'react-native';
import { addDays, formatDateLong, formatDateShort, greeting, istDate, type ResolvedDay } from '@arna/business-logic';
import { type Shift } from '@arna/validation';
import { Header, useMe } from '../components/Header';
import { Card, ErrorBanner, Loading, Page, SectionTitle, Title, colors, mono } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync, useReloadOnFocus } from '../useAsync';
import { CheckIn, type TodayPlan } from './CheckIn';
import { Checklist } from './Checklist';
import { MissedDuties } from './MissedDuties';
import { AssignedList } from '../components/AssignedList';
import { SiteRequests } from '../components/SiteRequests';

const DAYS = 7;
const OFF = { override: 'Day off', holiday: 'Holiday', weekly_off: 'Weekly off' } as const;

const planFor = (day: ResolvedDay, shifts: Shift[]): TodayPlan =>
  day.kind === 'off' ? { shift: null, offReason: day.reason } : { shift: shifts.find((s) => s.id === day.shiftId) ?? null, offReason: null };

/** Employee home: today's shift and check-in, the checklist, and the coming week (all in IST). */
export default function Today() {
  const { schedules, workplaces: workplacesSvc } = useServices();
  const { session } = useSession();
  const me = useMe();
  const { data, error, loading, reload } = useAsync(async () => {
    const start = istDate();
    const dates = Array.from({ length: DAYS }, (_, i) => addDays(start, i));
    const [shifts, workplaces, days] = await Promise.all([
      schedules.listShifts(),
      workplacesSvc.listForEmployee(session!.profileId),
      Promise.all(dates.map((d) => schedules.resolve(session!.profileId, d))),
    ]);
    return { shifts, workplaces, rows: dates.map((date, i) => ({ date, day: days[i] as ResolvedDay })) };
  });
  useReloadOnFocus(reload);
  const [version, setVersion] = useState(0); // bumps the checklist after a punch
  const { item: focusItem } = useLocalSearchParams<{ item?: string }>();
  const [refreshKey, setRefreshKey] = useState(0); // pull-to-refresh reloads the check-in card too
  const first = me.name.split(' ')[0];

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => { void reload(); setVersion((v) => v + 1); setRefreshKey((v) => v + 1); }} />}>
      <Title overline={formatDateLong(istDate())}>{greeting(Date.now())}{first ? `, ${first}` : ''}</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <CheckIn refreshKey={refreshKey} workplaces={data.workplaces} plan={planFor(data.rows[0]!.day, data.shifts)} onChanged={() => setVersion((v) => v + 1)} />
          <SiteRequests version={version} focusId={focusItem} />
          <Checklist version={version} />
          <MissedDuties version={version} />
          <AssignedList focusId={focusItem} version={version} onChanged={() => setVersion((v) => v + 1)} />
          <SectionTitle>Coming up</SectionTitle>
          <Card>
            {data.rows.slice(1).map((r, i) => {
              const p = planFor(r.day, data.shifts);
              return (
                <View key={r.date} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.line }}>
                  <Text style={{ color: colors.ink, fontWeight: '600' }}>{formatDateShort(r.date)}</Text>
                  <Text style={{ color: p.shift ? colors.ink : colors.muted, fontFamily: p.shift ? mono : undefined }}>
                    {p.shift ? `${p.shift.startTime} – ${p.shift.endTime}` : p.offReason ? OFF[p.offReason] : 'Working'}
                  </Text>
                </View>
              );
            })}
          </Card>
        </>
      ) : null}
    </Page>
  );
}
