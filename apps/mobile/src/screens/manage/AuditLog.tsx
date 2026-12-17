import { Text, View } from 'react-native';
import { Card, Empty, ErrorBanner, Loading, Page, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

/** Every privileged change, newest first. Read-only: entries cannot be edited or deleted. */
export default function AuditLog() {
  const { audit } = useServices();
  const { data, error, loading, reload } = useAsync(() => audit.list());
  useReloadOnFocus(reload);
  return (
    <Page>
      <Title>Audit log</Title>
      <Text style={{ color: colors.muted, marginBottom: 8 }}>Every important change, newest first. Times are India time.</Text>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="Nothing recorded yet" /> : null}
      {data?.slice(0, 200).map((e) => (
        <Card key={e.id}>
          <View>
            <Text style={{ color: colors.ink, fontWeight: '700' }}>{e.summary}</Text>
            <Text style={{ color: colors.muted, marginTop: 2 }}>{e.actorName} · {fmt.format(new Date(e.at))}</Text>
          </View>
        </Card>
      ))}
      {data && data.length > 200 ? <Text style={{ color: colors.muted }}>Showing the latest 200. The web dashboard shows everything.</Text> : null}
    </Page>
  );
}
