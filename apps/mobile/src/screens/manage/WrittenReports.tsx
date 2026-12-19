import { useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { addDays, istDate } from '@arna/business-logic';
import { reportFilesDeletionDay } from '@arna/validation';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Page, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/** Management: what each employee wrote in their daily report, with pictures [SOW 6.1]. */
export default function WrittenReports() {
  const { employeeReports } = useServices();
  const today = istDate();
  const [date, setDate] = useState(today);
  const { data, error, loading, reload } = useAsync(() => employeeReports.listForDate(date), [date]);
  useReloadOnFocus(reload);
  const [fail, setFail] = useState<string | null>(null);
  const open = async (path: string) => { setFail(null); try { await Linking.openURL(await employeeReports.fileUrl(path)); } catch (e) { setFail(errorMessage(e)); } };

  return (
    <Page>
      <Title overline={date === today ? 'Today' : date}>Written reports</Title>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
        <View style={{ flex: 1 }}><Button title="Previous day" variant="secondary" onPress={() => setDate(addDays(date, -1))} /></View>
        <View style={{ flex: 1 }}><Button title="Next day" variant="secondary" disabled={date >= today} onPress={() => setDate(addDays(date, 1))} /></View>
      </View>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No written reports for this day" icon="document-text-outline" /> : null}
      {(data ?? []).map((r) => (
        <Card key={r.id}>
          <Text style={{ fontWeight: '700', color: colors.ink }}>{r.employeeName ?? 'Employee'}</Text>
          <Text style={{ color: colors.ink, marginTop: 6 }}>{r.workDone}</Text>
          {r.issues ? <Text style={{ color: colors.muted, marginTop: 6 }}>Problems: {r.issues}</Text> : null}
          {r.remarks ? <Text style={{ color: colors.muted, marginTop: 6 }}>Remarks: {r.remarks}</Text> : null}
          {r.attachments.length > 0 ? (
            <View style={{ marginTop: 8, gap: 6 }}>
              {r.attachments.map((f) => <Button key={f.id} title={f.name} variant="secondary" onPress={() => void open(f.path)} />)}
              <Badge text={`${r.attachments.length} file${r.attachments.length === 1 ? '' : 's'}`} />
              <Text style={{ color: colors.muted, fontSize: 12 }}>Pictures are deleted on {reportFilesDeletionDay(r.attachments)}. Open and save the ones you need to keep.</Text>
            </View>
          ) : null}
        </Card>
      ))}
    </Page>
  );
}
