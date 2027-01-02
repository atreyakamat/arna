import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatDateShort, istDate, SCORECARD_COLOUR_LABEL, SCORECARD_LABEL, SCORECARD_MEASURES, type ScorecardColour, type ScorecardMeasure, type ScorecardVerdict } from '@arna/business-logic';
import { loadScorecard, type ScorecardRow } from '@arna/services';
import { Header } from '../../components/Header';
import { Avatar, Badge, Chip, ChipRow, Empty, ErrorBanner, Loading, Page, Shortcuts, Title, colors, styles, tones, type Tone } from '../../components/ui';
import { errorMessage } from '../../errors';
import { recentMonths, shortMonth } from '../../months';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

export const COLOUR_TONE: Record<ScorecardColour, Tone> = { green: 'ok', amber: 'warn', red: 'bad', none: 'neutral' };
export const VERDICT_TONE: Record<ScorecardVerdict, Tone> = { good: 'ok', between: 'warn', watch: 'bad' };

const SHORT_LABEL: Record<ScorecardMeasure, string> = { attendance: 'Came in', onTime: 'On time', tasks: 'Tasks', checklist: 'Checklist', hours: 'Hours' };

/** Everyone's month on one screen: five plain numbers each, and a colour that says who to talk to. Tap a person for their month. */
export default function Scorecard() {
  const services = useServices();
  const router = useRouter();
  const months = recentMonths(istDate());
  const [month, setMonth] = useState(months[0]!);
  // pull down to refresh: it reads a whole month for everyone, so it does not poll
  const { data, error, loading, reload } = useAsync(() => loadScorecard(services, { month }), [month]);
  const waiting = useAsync(async () => (await services.leave.list({ status: 'pending' })).length);
  useReloadOnFocus(waiting.reload);
  return (
    <Page header={<Header />} refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <Title overline={data ? `${formatDateShort(data.month)} to ${formatDateShort(data.upto)}` : undefined}>People</Title>
      <Shortcuts items={[
        { label: 'Team', icon: 'people-outline', onPress: () => router.push('/people/team') },
        { label: 'Leave', icon: 'calendar-number-outline', count: waiting.data ?? undefined, onPress: () => router.push('/people/leave') },
        { label: 'Attendance', icon: 'finger-print-outline', onPress: () => router.push('/people/attendance') },
      ]} />
      <ChipRow>{months.map((m) => <Chip key={m} label={shortMonth(m)} selected={m === month} onPress={() => setMonth(m)} />)}</ChipRow>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.rows.length === 0 ? <Empty title="No employees yet" hint="People appear here once they are added." icon="people-outline" /> : null}
      {data?.rows.map((r) => <PersonCard key={r.employeeId} row={r} onPress={() => router.push({ pathname: '/people/summary', params: { id: r.employeeId, month } })} />)}
      {data && data.rows.length > 0 ? (
        <Text style={{ color: colors.muted, fontSize: 12 }}>
          Approved leave and weekly offs never count against anyone. A public holiday is an ordinary working day unless they took leave. Today’s checklist and hours count from tomorrow. Checklist shows when items were ticked, not when the work was done.
        </Text>
      ) : null}
    </Page>
  );
}

/** One person in a few lines: the colour, the main reason and the five numbers. Everything else is behind the tap. */
function PersonCard({ row, onPress }: { row: ScorecardRow; onPress: () => void }) {
  const { card } = row;
  const label = SCORECARD_COLOUR_LABEL[card.colour];
  const [main, ...others] = card.reasons;
  const shown = SCORECARD_MEASURES.filter((m) => !card.flexible || card.numbers[m].percent !== null);
  return (
    <Pressable accessibilityRole="button" accessibilityHint="Opens their month" onPress={onPress}
      accessibilityLabel={[`${row.fullName}: ${label}`, ...card.reasons, ...shown.map((m) => `${SCORECARD_LABEL[m]} ${card.numbers[m].percent === null ? 'nothing yet' : `${card.numbers[m].percent}%`}`)].join('. ')}
      style={({ pressed }) => [styles.card, { padding: 14, marginBottom: 10 }, pressed && { opacity: 0.85 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Avatar name={row.fullName} seed={row.employeeId} size={34} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ fontWeight: '700', fontSize: 16, color: colors.ink }}>{row.fullName}</Text>
          <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{main ? `${main}${others.length > 0 ? `, +${others.length} more` : ''}` : card.flexible ? 'Flexible hours' : row.jobTitle ?? ' '}</Text>
        </View>
        <Badge text={label} tone={COLOUR_TONE[card.colour]} icon={null} />
      </View>
      <View style={{ flexDirection: 'row', marginTop: 10 }}>
        {shown.map((m) => {
          const n = card.numbers[m];
          return (
            <View key={m} style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ fontWeight: '800', fontSize: 15, color: n.verdict ? tones()[VERDICT_TONE[n.verdict]].strong : colors.muted }}>{n.percent === null ? '–' : `${n.percent}%`}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 11 }}>{SHORT_LABEL[m]}</Text>
            </View>
          );
        })}
      </View>
    </Pressable>
  );
}
