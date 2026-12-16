import { FlatList, RefreshControl, Text, View } from 'react-native';
import type { AppRole } from '@arna/shared';
import type { Profile } from '@arna/validation';
import { Card, Empty, ErrorBanner, Loading, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const ROLE: Record<AppRole, string> = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' };

/** Read-only on mobile in Sprint 1; creating and editing accounts happens on web. */
export default function Employees() {
  const { employees } = useServices();
  const { data, error, loading, reload } = useAsync<Profile[]>(() => employees.list());

  return (
    <View style={{ flex: 1, padding: 20 }}>
      <Title>Employees</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No employees yet" hint="Add employees from the web dashboard." /> : null}
      {data ? (
        <FlatList
          data={data}
          keyExtractor={(p) => p.id}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
          renderItem={({ item }) => (
            <Card>
              <Text style={{ fontWeight: '600', color: colors.ink }}>{item.fullName}</Text>
              <Text style={{ color: colors.muted, marginTop: 2 }}>{item.phone} · {ROLE[item.role]}</Text>
              {!item.isActive ? <Text style={{ color: colors.danger, marginTop: 4 }}>Deactivated</Text> : null}
              {item.mustChangePassword ? <Text style={{ color: '#92400e', marginTop: 4 }}>Password change pending</Text> : null}
            </Card>
          )}
        />
      ) : null}
    </View>
  );
}
