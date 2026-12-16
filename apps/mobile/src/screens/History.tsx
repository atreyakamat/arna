import { FlatList, RefreshControl, Text, View } from 'react-native';
import { addDays, istDate } from '@arna/business-logic';
import type { AttendanceEvent } from '@arna/validation';
import { Card, Empty, ErrorBanner, Loading, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const LABEL: Record<AttendanceEvent['verification'], string> = {
  verified: 'Verified', outside_geofence: 'Exception (outside area)', unverified_gps_unavailable: 'Unverified (GPS)',
  permission_denied: 'Unverified (permission)', manual_correction: 'Manual correction',
};
export const timeIst = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });

/** Employee: own attendance for the last 30 days [SOW 3.5]. */
export default function History() {
  const { attendance } = useServices();
  const { data, error, loading, reload } = useAsync(() => attendance.listMine({ from: addDays(istDate(), -30) }));
  return (
    <View style={{ flex: 1, padding: 20 }}>
      <Title>History</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No attendance yet" hint="Your check-ins and check-outs appear here." /> : null}
      <FlatList
        data={data ?? []}
        keyExtractor={(e) => e.id}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
        renderItem={({ item }) => (
          <Card>
            <Text style={{ color: colors.muted }}>{item.istDate} · {timeIst(item.occurredAt)}</Text>
            <Text style={{ color: colors.ink, fontWeight: '600', marginTop: 2 }}>
              {item.eventType === 'check_in' ? 'Check-in' : 'Check-out'}{item.isLate ? ' · Late' : ''}
            </Text>
            <Text style={{ color: item.verification === 'verified' ? colors.ok : colors.danger }}>{LABEL[item.verification]}</Text>
            {item.reason ? <Text style={{ color: colors.muted, marginTop: 2 }}>Reason: {item.reason}</Text> : null}
          </Card>
        )}
      />
    </View>
  );
}
