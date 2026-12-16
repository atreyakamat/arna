import { Text, View } from 'react-native';
import type { AppRole } from '@arna/shared';
import type { Profile as ProfileType } from '@arna/validation';
import { Button, Card, ErrorBanner, Loading, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync } from '../useAsync';

const ROLE: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' };

export default function Profile() {
  const { employees } = useServices();
  const { session, signOut } = useSession();
  const { data, error, loading } = useAsync<ProfileType>(() => employees.get(session!.profileId));

  return (
    <View style={{ flex: 1, padding: 20 }}>
      <Title>Profile</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading ? <Loading /> : null}
      {data ? (
        <Card>
          <Text style={{ fontSize: 18, fontWeight: '600', color: colors.ink }}>{data.fullName}</Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>{data.phone}</Text>
          <Text style={{ color: colors.muted, marginTop: 2 }}>{ROLE[data.role]}</Text>
        </Card>
      ) : null}
      <Button title="Sign out" variant="secondary" onPress={() => void signOut()} />
    </View>
  );
}
