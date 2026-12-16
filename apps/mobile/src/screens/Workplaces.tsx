import { FlatList, Linking, RefreshControl, Text, View } from 'react-native';
import { isManagement } from '@arna/shared';
import { type Workplace } from '@arna/validation';
import { Button, Card, Empty, ErrorBanner, Loading, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync } from '../useAsync';

/** Employees see only the workplaces they are assigned to; management sees all. */
export default function Workplaces() {
  const { workplaces } = useServices();
  const { session } = useSession();
  const manager = isManagement(session!.role);
  const { data, error, loading, reload } = useAsync<Workplace[]>(() => workplaces.list());

  return (
    <View style={{ flex: 1, padding: 20 }}>
      <Title>{manager ? 'Workplaces' : 'My workplaces'}</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? (
        <Empty title="No workplaces" hint={manager ? 'Add workplaces from the web dashboard.' : 'Ask your manager to assign you to a workplace.'} />
      ) : null}
      {data ? (
        <FlatList
          data={data}
          keyExtractor={(w) => w.id}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
          renderItem={({ item }) => (
            <Card>
              <Text style={{ fontWeight: '600', color: colors.ink }}>{item.name}{item.isActive ? '' : ' (inactive)'}</Text>
              {item.address ? <Text style={{ color: colors.muted, marginTop: 2 }}>{item.address}</Text> : null}
              <Text style={{ color: colors.muted, marginTop: 2 }}>Geofence {item.geofenceRadiusM} m</Text>
              <Button title="Open in Maps" variant="secondary"
                onPress={() => void Linking.openURL(`https://www.google.com/maps?q=${item.latitude},${item.longitude}`)} />
            </Card>
          )}
        />
      ) : null}
    </View>
  );
}
