import { useState } from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatDateLong, formatDuration, formatTimeIst, istDate } from '@arna/business-logic';
import { loadDashboard, type AttentionKey, type TeamStatus } from '@arna/services';
import { Header } from '../../components/Header';
import { Avatar, Badge, Banner, Button, Card, Chip, ChipRow, Empty, ErrorBanner, Grid, Loading, Page, SectionTitle, StatCard, Title, colors, mono } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

export const STATUS_TEXT: Record<TeamStatus, string> = { working: 'At work', done: 'Left for the day', not_in: 'Not in yet', off: 'Day off', on_leave: 'On leave', flexible: 'Flexible hours' };
export const STATUS_TONE = { working: 'ok', done: 'info', not_in: 'warn', off: 'neutral', on_leave: 'info', flexible: 'info' } as const;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const ATTENTION_ICON: Record<AttentionKey, Parameters<typeof Banner>[0]['icon']> = {
  corrections: 'document-text-outline', leave: 'calendar-outline', own_tasks: 'add-circle-outline', approvals: 'checkmark-done-outline', disputes: 'scale-outline',
  reset_requests: 'key-outline', not_in: 'time-outline', overdue: 'alarm-outline', flagged: 'flag-outline',
};

/** Management home: a Give a task button, what needs attention (most urgent first), and who is in [SOW 3.5]. */
export default function Overview() {
  const services = useServices();
  const router = useRouter();
  const { data, error, loading, reload } = useAsync(() => loadDashboard(services));
  const [dept, setDept] = useState<string | null>(null);
  useReloadOnFocus(reload);

  const c = data?.team.counts;
  const scheduled = data ? data.team.rows.length - data.team.counts.off - data.team.counts.onLeave : 0;

  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <Title overline={formatDateLong(istDate())}>Today</Title>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && c ? (
        <>
          <Button title="Give a task" icon="add-circle-outline" large onPress={() => router.navigate({ pathname: '/work', params: { tab: 'give' } })} />
          <View style={{ height: 12 }} />
          <SectionTitle>Needs your attention</SectionTitle>
          {data.attention.length === 0 ? (
            <Banner tone="ok" icon="checkmark-done" title="All clear" detail="Nothing is waiting for you right now." />
          ) : null}
          {data.attention.map((a) => (
            <Banner key={a.key} tone={a.tone} icon={ATTENTION_ICON[a.key]} title={a.title}
              detail={a.mobile ? a.detail : `${a.detail}. Open it on the web.`}
              onPress={a.mobile ? () => router.navigate(a.mobile as never) : undefined} />
          ))}
          <Grid>
            <StatCard label="Checked in" value={`${c.working + c.done} / ${scheduled}`} caption={`${c.working} at work now`} tone="ok" />
            <StatCard label="Late" value={c.late} caption="After their start time and the minutes allowed" tone={c.late > 0 ? 'warn' : 'neutral'} />
          </Grid>
          <Grid>
            <StatCard label="Not in yet" value={c.notIn} caption="Scheduled, no check-in" tone={c.notIn > 0 ? 'warn' : 'neutral'} />
            <StatCard label="On leave" value={c.onLeave} caption="Approved leave" tone={c.onLeave > 0 ? 'info' : 'neutral'} />
          </Grid>
          <Grid>
            <StatCard label="Day off" value={c.off} caption="Weekly off or holiday" />
          </Grid>

          <SectionTitle>Last 7 days</SectionTitle>
          <Grid>
            <StatCard label="Average time worked" value={data.week.presentDays ? formatDuration(data.week.avgMinutesPerPresentDay) : '—'} caption="Per person, on days in" />
            <StatCard label="On time" value={data.week.punctualityRate === null ? '—' : `${Math.round(data.week.punctualityRate * 100)}%`} caption={plural(data.week.lateDays, 'late day', 'late days')} tone={data.week.lateDays > 0 ? 'warn' : 'neutral'} />
          </Grid>
          <Grid>
            <StatCard label="Attendance" value={data.week.attendanceRate === null ? '—' : `${Math.round(data.week.attendanceRate * 100)}%`} caption={plural(data.week.absentDays, 'missed day', 'missed days')} tone={data.week.attendanceRate !== null && data.week.attendanceRate < 0.75 ? 'bad' : 'neutral'} />
          </Grid>
          {data.week.people.map((p) => (
            <Card key={p.employeeId}>
              <Text style={{ color: colors.ink, fontWeight: '700' }}>{p.name}</Text>
              <Text style={{ color: colors.muted }}>
                {plural(p.presentDays, 'day in', 'days in')} · {p.lateDays} late · {p.absentDays} missed · {p.presentDays ? `${formatDuration(p.avgMinutesPerPresentDay)} a day` : 'no hours yet'}
              </Text>
            </Card>
          ))}

          <SectionTitle>Who is in</SectionTitle>
          {data.groups.length > 1 ? (
            <ChipRow>
              <Chip label="All" selected={dept === null} onPress={() => setDept(null)} />
              {data.groups.map((g) => (
                <Chip key={g.department} label={`${g.department || 'No department'} ${g.counts.in}/${g.counts.total}`} selected={dept === g.department} onPress={() => setDept(g.department)} />
              ))}
            </ChipRow>
          ) : null}
          {data.team.rows.length === 0 ? <Empty title="No employees yet" hint="Add people from People, then Team." icon="people-outline" /> : null}
          {data.groups.filter((g) => dept === null || g.department === dept).flatMap((g) => g.rows).map((r) => (
            <Card key={r.employee.id}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar name={r.employee.fullName} seed={r.employee.id} size={36} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontWeight: '700' }}>{r.employee.fullName}</Text>
                  <Text style={{ color: colors.muted, marginTop: 2, fontFamily: r.summary.firstIn ? mono : undefined, fontSize: 13 }}>
                    {r.summary.firstIn
                      ? `In ${formatTimeIst(r.summary.firstIn)}${r.summary.lastOut && r.status === 'done' ? ` · Out ${formatTimeIst(r.summary.lastOut)}` : ''} · ${formatDuration(r.summary.workedMinutes)}`
                      : r.status === 'on_leave' ? 'On approved leave' : r.status === 'off' ? 'Not scheduled today' : 'No check-in yet'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Badge text={STATUS_TEXT[r.status]} tone={STATUS_TONE[r.status]} icon={null} />
                  {r.summary.late ? <Badge text="Late" tone="warn" /> : null}
                </View>
              </View>
            </Card>
          ))}

          <SectionTitle>Live activity</SectionTitle>
          {data.feed.length === 0 ? <Text style={{ color: colors.muted }}>No check-ins yet today. They appear here the moment they happen.</Text> : null}
          {data.feed.map(({ event, name }) => (
            <Card key={event.id}>
              <Text style={{ color: colors.ink }}>
                <Text style={{ fontWeight: '700' }}>{name}</Text> {event.eventType === 'check_in' ? 'checked in' : 'checked out'}
              </Text>
              <Text style={{ color: colors.muted, fontFamily: mono, fontSize: 13, marginTop: 2 }}>
                {formatTimeIst(event.occurredAt)}{event.verification !== 'verified' ? ' · flagged' : ''}
              </Text>
            </Card>
          ))}
        </>
      ) : null}
    </Page>
  );
}
