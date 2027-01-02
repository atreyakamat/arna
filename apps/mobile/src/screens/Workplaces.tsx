import { useState } from 'react';
import { Linking, RefreshControl, Text } from 'react-native';
import { useRouter } from 'expo-router';
import { isManagement } from '@arna/shared';
import { type Workplace } from '@arna/validation';
import { NewWorkplace } from '../components/NewWorkplace';
import { PropertySettings } from '../components/PropertySettings';
import { BackLink, Button, Card, Empty, ErrorBanner, Loading, Page, Title, colors, mono } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useSession } from '../session';
import { useAsync } from '../useAsync';

/** Employees see only the workplaces they are assigned to; management sees all. */
export default function Workplaces() {
  const { workplaces } = useServices();
  const { session } = useSession();
  const router = useRouter();
  const manager = isManagement(session!.role);
  const { data, error, loading, reload } = useAsync<Workplace[]>(() => workplaces.list());
  const [adding, setAdding] = useState(false);

  return (
    <Page refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      {manager ? null : <BackLink onPress={() => router.back()} />}
      <Title>{manager ? 'Workplaces' : 'My workplaces'}</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} onRetry={() => void reload()} />
      {manager ? (adding
        ? <NewWorkplace onCreated={() => { setAdding(false); void reload({ silent: true }); }} onCancel={() => setAdding(false)} />
        : <Button title="Add a workplace" icon="add-circle-outline" onPress={() => setAdding(true)} />) : null}
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? (
        <Empty title="No workplaces" icon="business-outline" hint={manager ? 'Add one above.' : 'Ask your manager to assign you to a workplace.'} />
      ) : null}
      {data?.map((item) => (
        <Card key={item.id}>
          <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink }}>{item.name}{item.isActive ? '' : ' (inactive)'}</Text>
          {item.address ? <Text style={{ color: colors.muted, marginTop: 2 }}>{item.address}</Text> : null}
          {manager ? <PropertySettings workplace={item} onChanged={() => void reload({ silent: true })} /> : null}
          {manager ? (
            <Text style={{ color: colors.muted, marginTop: 6 }}>
              Check-in works within <Text style={{ fontFamily: mono, color: colors.ink }}>{item.geofenceRadiusM} m</Text> of this place.
            </Text>
          ) : null}
          <Button title="Open in Maps" variant="secondary" icon="navigate-outline"
            onPress={() => void Linking.openURL(`https://www.google.com/maps?q=${item.latitude},${item.longitude}`)} />
        </Card>
      ))}
    </Page>
  );
}
