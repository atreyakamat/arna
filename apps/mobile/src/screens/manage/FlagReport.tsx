import { useState } from 'react';
import { Share, Text } from 'react-native';
import { istDate } from '@arna/business-logic';
import { flagReportText, loadFlagReport, type FlagPeriod } from '@arna/services';
import { DateField } from '../../components/DateField';
import { Badge, Button, Card, Empty, ErrorBanner, Loading, Segmented, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync } from '../../useAsync';

/** Who was inside, outside or without location, for a day, a week (Mon to Sun) or a month. */
export function FlagReport() {
  const services = useServices();
  const today = istDate();
  const [period, setPeriod] = useState<FlagPeriod>('day');
  const [date, setDate] = useState(today);
  const q = useAsync(() => loadFlagReport(services, period, date), [period, date]);
  return (
    <>
      <Segmented value={period} onChange={setPeriod} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]} />
      <DateField label="Date" value={date} max={today} onChange={(v) => v && setDate(v)} />
      <ErrorBanner message={q.error ? errorMessage(q.error) : null} />
      {q.loading && !q.data ? <Loading /> : null}
      {q.data && q.data.rows.length === 0 ? <Empty title="Nobody checked in" /> : null}
      {q.data && q.data.rows.length > 0 ? (
        <>
          <Text style={{ color: colors.muted, marginBottom: 8 }}>{q.data.from === q.data.to ? q.data.from : `${q.data.from} to ${q.data.to}`}</Text>
          <Button title="Share report" variant="secondary" icon="share-outline"
            onPress={() => void Share.share({ message: flagReportText(q.data!.from, q.data!.to, q.data!.rows) })} />
          {q.data.rows.map((r) => (
            <Card key={r.employeeId}>
              <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{r.name}</Text>
              <Text style={{ color: colors.muted, marginTop: 4 }}>Days in {r.daysIn} · inside {r.inside} · late {r.late}</Text>
              {r.outside > 0 ? <><Badge text={`Outside ${r.outside}`} tone="bad" /><Text style={{ color: colors.muted }}>{r.outsideDates.join(', ')}</Text></> : null}
              {r.noLocation > 0 ? <><Badge text={`No location ${r.noLocation}`} tone="warn" /><Text style={{ color: colors.muted }}>{r.noLocationDates.join(', ')}</Text></> : null}
              {r.autoOut > 0 ? <Text style={{ color: colors.warn, marginTop: 4 }}>No check-out: {r.autoOut}</Text> : null}
              {r.tasksNotDone.map((t) => <Text key={t.date} style={{ color: colors.danger, marginTop: 4 }}>{t.date} not done: {t.titles.join(', ')}</Text>)}
            </Card>
          ))}
        </>
      ) : null}
    </>
  );
}
