import { Text } from 'react-native';
import { useRouter } from 'expo-router';
import { isManagement, themeLabel } from '@arna/shared';
import type { AppRole } from '@arna/shared';
import type { Profile as ProfileType } from '@arna/validation';
import { Header } from '../components/Header';
import { Avatar, Button, Card, ErrorBanner, InfoLine, ListRow, Loading, Page, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useTheme } from '../theme';
import { useAsync } from '../useAsync';

const ROLE: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' };

export default function Profile() {
  const { employees } = useServices();
  const { session, signOut } = useSession();
  const router = useRouter();
  const theme = useTheme();
  const { data, error, loading } = useAsync<ProfileType>(() => employees.get(session!.profileId));

  return (
    <Page header={isManagement(session!.role) ? undefined : <Header />}>
      <Title>Profile</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading ? <Loading /> : null}
      {data ? (
        <Card>
          <Avatar name={data.fullName} seed={data.id} size={56} tone={isManagement(data.role) ? 'teal' : 'primary'} />
          <Text style={{ fontSize: 20, fontWeight: '700', color: colors.ink, marginTop: 12, marginBottom: 8 }}>{data.fullName}</Text>
          <InfoLine label="Phone" value={data.phone} />
          <InfoLine label="Role" value={ROLE[data.role]} />
        </Card>
      ) : null}
      {isManagement(session!.role) ? null : <Button title="Daily report" variant="secondary" icon="document-text-outline" onPress={() => router.push('/report')} />}
      {isManagement(session!.role) ? null : <Button title="Leave" variant="secondary" icon="calendar-outline" onPress={() => router.push('/leave')} />}
      {isManagement(session!.role) ? null : <Button title="My pay" variant="secondary" icon="wallet-outline" onPress={() => router.push('/pay')} />}
      {isManagement(session!.role) ? null : <Button title="Tickets" variant="secondary" icon="chatbubbles-outline" onPress={() => router.push('/tickets')} />}
      <Button title="Email and password" variant="secondary" icon="key-outline" onPress={() => router.push('/account')} />
      <Button title="Phone permissions" variant="secondary" icon="shield-checkmark-outline" onPress={() => router.push('/permissions')} />
      <ListRow icon={theme.mode === 'dark' ? 'moon-outline' : 'sunny-outline'} title="Appearance" detail={`${themeLabel(theme.preference)} · tap to change`} onPress={theme.cycle} />
      <Button title="Sign out" variant="dangerOutline" icon="log-out-outline" onPress={() => void signOut()} />
    </Page>
  );
}
