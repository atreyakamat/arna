import { useEffect } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatDateLong, formatDuration, formatTimeIst, istDate } from '@arna/business-logic';
import { loadReviewQueue, loadTeamToday, type TeamStatus } from '@arna/services';
import { Header } from '../../components/Header';
import { Avatar, Badge, Banner, Card, Empty, ErrorBanner, Grid, Loading, Page, SectionTitle, StatCard, Title, colors, mono } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';
import { useReviewCount } from '../../reviewCount';

export const STATUS_TEXT: Record<TeamStatus, string> = { working: 'At work', done: 'Left for the day', not_in: 'Not in yet', off: 'Day off' };
export const STATUS_TONE = { working: 'ok', done: 'info', not_in: 'warn', off: 'neutral' } as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Management home: what needs a decision, and who is in today [SOW 3.5]. */
export default function Overview() {
  const services = useServices();
  const router = useRouter();
  const { data, error, loading, reload } = useAsync(async () => {
    const [team, queue] = await Promise.all([loadTeamToday(services), loadReviewQueue(services)]);
    return { team, queue };
  });
  useReloadOnFocus(reload);
  const { setCount } = useReviewCount();
  const total = data?.queue.total;
  useEffect(() => { if (total !== undefined) setCount(total); }, [total, setCount]);

  const c = data?.team.counts;
  const scheduled = data ? data.team.rows.length - data.team.counts.off : 0;
  const q = data?.queue;
  const parts = q
    ? [
        q.gps.length ? plural(q.gps.length, 'location exception', 'location exceptions') : null,
        q.corrections.length ? plural(q.corrections.length, 'correction request', 'correction requests') : null,
        q.earlyCheckouts.length ? plural(q.earlyCheckouts.length, 'early check-out', 'early check-outs') : null,
      ].filter(Boolean).join(' · ')
    : '';

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <Title overline={formatDateLong(istDate())}>Today</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && c && q ? (
        <>
          {q.total > 0 ? (
            <Banner tone="bad" icon="clipboard-outline" title={`${q.total} waiting for your decision`} detail={parts} onPress={() => router.navigate('/approvals')} />
          ) : (
            <Banner tone="ok" icon="checkmark-done" title="All caught up" detail="Nothing is waiting for your decision." />
          )}
          <Grid>
            <StatCard label="Checked in" value={`${c.working + c.done} / ${scheduled}`} caption={`${c.working} at work now`} tone="ok" />
            <StatCard label="Late" value={c.late} caption="After shift start + grace" tone={c.late > 0 ? 'warn' : 'neutral'} />
          </Grid>
          <Grid>
            <StatCard label="Not in yet" value={c.notIn} caption="Scheduled, no check-in" tone={c.notIn > 0 ? 'bad' : 'neutral'} />
            <StatCard label="Day off" value={c.off} caption="Weekly off or holiday" />
          </Grid>

          <SectionTitle>Who is in</SectionTitle>
          {data.team.rows.length === 0 ? <Empty title="No employees yet" hint="Add employees from the web dashboard." icon="people-outline" /> : null}
          {data.team.rows.map((r) => (
            <Card key={r.employee.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar name={r.employee.fullName} size={36} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontWeight: '700' }}>{r.employee.fullName}</Text>
                  <Text style={{ color: colors.muted, marginTop: 2, fontFamily: r.summary.firstIn ? mono : undefined, fontSize: 13 }}>
                    {r.summary.firstIn
                      ? `In ${formatTimeIst(r.summary.firstIn)}${r.summary.lastOut && r.status === 'done' ? ` · Out ${formatTimeIst(r.summary.lastOut)}` : ''} · ${formatDuration(r.summary.workedMinutes)}`
                      : r.status === 'off' ? 'Not scheduled today' : 'No check-in yet'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Badge text={STATUS_TEXT[r.status]} tone={STATUS_TONE[r.status]} icon={null} />
                  {r.summary.late ? <Badge text="Late" tone="warn" /> : null}
                </View>
              </View>
            </Card>
          ))}
        </>
      ) : null}
    </Page>
  );
}
