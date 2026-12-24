import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { RefreshControl, Text, View } from 'react-native';
import { formatDateLong, greeting, istDate, type ResolvedDay } from '@arna/business-logic';
import { type Shift } from '@arna/validation';
import { Header, useMe } from '../components/Header';
import { ErrorBanner, Loading, Page, Title } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync, useReloadOnFocus } from '../useAsync';
import { CheckIn, type TodayPlan } from './CheckIn';
import { Checklist } from './Checklist';
import { MissedDuties } from './MissedDuties';
import { ComingUpToday } from '../components/ComingUpToday';
import { AssignedList } from '../components/AssignedList';
import { SiteRequests } from '../components/SiteRequests';
import { LocationNeeded } from '../components/LocationNeeded';
import { UpdateReady } from '../components/AppUpdate';

const planFor = (day: ResolvedDay, shifts: Shift[]): TodayPlan =>
  day.kind === 'off' ? { shift: null, offReason: day.reason } : { shift: shifts.find((s) => s.id === day.shiftId) ?? null, offReason: null };

/** Employee home: today's shift and check-in, the checklist, and what is still to do today (all in IST). */
export default function Today() {
  const { schedules, workplaces: workplacesSvc } = useServices();
  const { session } = useSession();
  const me = useMe();
  const { data, error, loading, reload } = useAsync(async () => {
    const start = istDate();
    const [shifts, workplaces, today] = await Promise.all([
      schedules.listShifts(),
      workplacesSvc.listForEmployee(session!.profileId),
      schedules.resolve(session!.profileId, start),
    ]);
    return { shifts, workplaces, today };
  });
  const [version, setVersion] = useState(0); // bumps the checklist after a punch, a tick or a live change
  // a manager's change to the checklist shows without pulling down
  useReloadOnFocus((opts) => { void reload(opts); setVersion((v) => v + 1); });
  const { item: focusItem } = useLocalSearchParams<{ item?: string }>();
  const [refreshKey, setRefreshKey] = useState(0); // pull-to-refresh reloads the check-in card too
  const first = me.name.split(' ')[0];

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => { void reload(); setVersion((v) => v + 1); setRefreshKey((v) => v + 1); }} />}>
      <Title overline={formatDateLong(istDate())}>{greeting(Date.now())}{first ? `, ${first}` : ''}</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} onRetry={() => void reload()} />
      <UpdateReady />
      <LocationNeeded />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <CheckIn refreshKey={refreshKey} workplaces={data.workplaces} plan={planFor(data.today, data.shifts)} onChanged={() => setVersion((v) => v + 1)} />
          <SiteRequests version={version} focusId={focusItem} />
          <Checklist version={version} onChanged={() => setVersion((v) => v + 1)} />
          <MissedDuties version={version} />
          <AssignedList focusId={focusItem} version={version} onChanged={() => setVersion((v) => v + 1)} />
          <ComingUpToday version={version} onChanged={() => setVersion((v) => v + 1)} />
        </>
      ) : null}
    </Page>
  );
}
