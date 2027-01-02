import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { formatDateShort, istDate, SCORECARD_COLOUR_LABEL, SCORECARD_LABEL, SCORECARD_MEASURES, scorecardCount, type ScorecardColour, type ScorecardVerdict } from '@arna/business-logic';
import { loadScorecard, type ScorecardRow } from '@arna/services';
import { Avatar, Badge, Chip, ChipRow, Empty, ErrorBanner, Icon, Loading, Page, Title, colors, styles, tones, type Tone } from '../../components/ui';
import { errorMessage } from '../../errors';
import { recentMonths, shortMonth } from '../../months';
import { useServices } from '../../services';
import { useAsync } from '../../useAsync';

export const COLOUR_TONE: Record<ScorecardColour, Tone> = { green: 'ok', amber: 'warn', red: 'bad', none: 'neutral' };
export const VERDICT_TONE: Record<ScorecardVerdict, Tone> = { good: 'ok', between: 'warn', watch: 'bad' };

/** Everyone's month on one screen: five plain numbers each, and a colour that says who to talk to. Tap a person for their month. */
export default function Scorecard() {
  const services = useServices();
  const router = useRouter();
  const months = recentMonths(istDate());
  const [month, setMonth] = useState(months[0]!);
  // pull down to refresh: it reads a whole month for everyone, so it does not poll
  const { data, error, loading, reload } = useAsync(() => loadScorecard(services, { month }), [month]);
  return (
    <Page refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <Title overline={data ? `${formatDateShort(data.month)} to ${formatDateShort(data.upto)}` : undefined}>People</Title>
      <ChipRow>{months.map((m) => <Chip key={m} label={shortMonth(m)} selected={m === month} onPress={() => setMonth(m)} />)}</ChipRow>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.rows.length === 0 ? <Empty title="No employees yet" hint="People appear here once they are added." icon="people-outline" /> : null}
      {data?.rows.map((r) => <PersonCard key={r.employeeId} row={r} onPress={() => router.push({ pathname: '/more/summary', params: { id: r.employeeId, month } })} />)}
      {data && data.rows.length > 0 ? (
        <Text style={{ color: colors.muted, fontSize: 12 }}>
          Approved leave and weekly offs never count against anyone. A public holiday is an ordinary working day unless they took leave. Today’s checklist and hours count from tomorrow. Checklist shows when items were ticked, not when the work was done.
        </Text>
      ) : null}
    </Page>
  );
}

function PersonCard({ row, onPress }: { row: ScorecardRow; onPress: () => void }) {
  const { card } = row;
  const label = SCORECARD_COLOUR_LABEL[card.colour];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${row.fullName}: ${label}. ${card.reasons.join('. ')}`} accessibilityHint="Opens their month" onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar name={row.fullName} seed={row.employeeId} size={40} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink }}>{row.fullName}</Text>
          <Badge text={label} tone={COLOUR_TONE[card.colour]} icon={card.colour === 'amber' ? 'eye-outline' : undefined} />
        </View>
        <Icon name="chevron-forward" color={colors.muted} />
      </View>
      {card.reasons.length > 0 ? (
        <View style={{ marginTop: 10, gap: 2 }}>{card.reasons.map((r) => <Text key={r} style={{ color: colors.ink, fontSize: 13 }}>{r}</Text>)}</View>
      ) : null}
      <View style={{ marginTop: 12, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 }}>
        {SCORECARD_MEASURES.filter((m) => !card.flexible || card.numbers[m].percent !== null).map((m) => {
          const n = card.numbers[m];
          return (
            <View key={m} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 4 }}>
              <Text style={{ flex: 1, color: colors.muted, fontSize: 14 }}>{SCORECARD_LABEL[m]}</Text>
              <Text style={{ color: colors.muted, fontSize: 12, marginRight: 10 }}>{scorecardCount(m, n)}</Text>
              <Text style={{ width: 52, textAlign: 'right', fontWeight: '800', fontSize: 16, color: n.verdict ? tones()[VERDICT_TONE[n.verdict]].strong : colors.muted }}>{n.percent === null ? '–' : `${n.percent}%`}</Text>
            </View>
          );
        })}
      </View>
      {card.flexible ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>Flexible hours: attendance and shift hours are not judged.</Text> : null}
      {card.openDays > 0 ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>{card.openDays} {card.openDays === 1 ? 'day' : 'days'} never checked out, left out of the hours.</Text> : null}
    </Pressable>
  );
}
