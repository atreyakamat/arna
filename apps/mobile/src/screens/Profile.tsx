import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { addDays, formatDateShort, istDate } from '@arna/business-logic';
import { isManagement, themeLabel } from '@arna/shared';
import type { AppRole } from '@arna/shared';
import type { Profile as ProfileType } from '@arna/validation';
import { AppUpdate } from '../components/AppUpdate';
import { Header } from '../components/Header';
import { Avatar, Button, Card, ErrorBanner, InfoLine, ListRow, Loading, Page, Title, colors } from '../components/ui';
import { confirm } from '../confirm';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useTheme } from '../theme';
import { useAsync } from '../useAsync';

const ROLE: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' };
const OFF = { override: 'Day off', holiday: 'Holiday', weekly_off: 'Weekly off' } as const;

/** The next 7 days' shifts (moved here from Today, which now shows what is left to do). */
function WorkWeek({ employeeId }: Readonly<{ employeeId: string }>) {
  const { schedules } = useServices();
  const { data, error } = useAsync(async () => {
    const dates = Array.from({ length: 7 }, (_, i) => addDays(istDate(), i));
    const [shifts, days] = await Promise.all([schedules.listShifts(), Promise.all(dates.map((d) => schedules.resolve(employeeId, d)))]);
    return dates.map((date, i) => {
      const day = days[i]!;
      const shift = day.kind === 'off' ? null : shifts.find((s) => s.id === day.shiftId);
      return { date, text: shift ? `${shift.startTime} – ${shift.endTime}` : day.kind === 'off' ? OFF[day.reason] : 'Working' };
    });
  });
  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 4 }}>My work days</Text>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {data?.map((r) => <InfoLine key={r.date} label={formatDateShort(r.date)} value={r.text} />)}
    </Card>
  );
}

export default function Profile() {
  const { employees } = useServices();
  const { session, signOut } = useSession();
  const router = useRouter();
  const theme = useTheme();
  const { data, error, loading, reload } = useAsync<ProfileType>(() => employees.get(session!.profileId));

  return (
    <Page header={isManagement(session!.role) ? undefined : <Header />}>
      <Title>Profile</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} onRetry={() => void reload()} />
      {loading ? <Loading /> : null}
      {data ? (
        <Card>
          <Avatar name={data.fullName} seed={data.id} size={56} tone={isManagement(data.role) ? 'teal' : 'primary'} />
          <Text style={{ fontSize: 20, fontWeight: '700', color: colors.ink, marginTop: 12, marginBottom: 8 }}>{data.fullName}</Text>
          <InfoLine label="Phone" value={data.phone} />
          <InfoLine label="Role" value={ROLE[data.role]} />
        </Card>
      ) : null}
      {isManagement(session!.role) ? null : <WorkWeek employeeId={session!.profileId} />}
      {isManagement(session!.role) ? null : <ListRow title="Leave" detail="Ask for time off" icon="calendar-outline" onPress={() => router.push('/leave')} />}
      {isManagement(session!.role) ? null : <ListRow title="My pay" detail="Salary, incentives and penalties" icon="wallet-outline" onPress={() => router.push('/pay')} />}
      <ListRow title="How Arna One works" icon="help-circle-outline" onPress={() => router.push('/welcome')} />
      <ListRow title="Email and password" icon="key-outline" onPress={() => router.push('/account')} />
      <ListRow title="Phone permissions" icon="shield-checkmark-outline" onPress={() => router.push('/permissions')} />
      <ListRow icon={theme.mode === 'dark' ? 'moon-outline' : 'sunny-outline'} title="Appearance" detail={`${themeLabel(theme.preference)} · tap to change`} onPress={theme.cycle} />
      <AppUpdate />
      <Button title="Sign out" variant="dangerOutline" icon="log-out-outline"
        onPress={() => confirm('Sign out?', 'You will need your phone number and password to sign in again.', 'Sign out', () => void signOut())} />
    </Page>
  );
}
