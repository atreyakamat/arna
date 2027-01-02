import { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { addDays, formatDateShort, formatDuration, formatPercent, formatRupees, formatTimeIst, istDate, payPeriodTitle, SCORECARD_COLOUR_LABEL, SCORECARD_LABEL, SCORECARD_MEASURES, scorecardMeaning } from '@arna/business-logic';
import { FLAG_LABEL, loadPersonMonth, payText, salaryWarnings, unpaidWhy, type PersonDay } from '@arna/services';
import { Avatar, Badge, Button, Card, ErrorBanner, InfoLine, Loading, Page, SectionTitle, Title, colors, tones, type Tone } from '../../components/ui';
import { errorMessage } from '../../errors';
import { monthName } from '../../months';
import { COLOUR_TONE, VERDICT_TONE } from '../manage/Scorecard';
import { useServices } from '../../services';
import { useAsync } from '../../useAsync';

const TASK_TONE = { good: 'ok', bad: 'bad', plain: 'neutral' } as const;
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const prev = (m: string) => `${addDays(m, -1).slice(0, 7)}-01`;
const next = (m: string) => `${addDays(`${m.slice(0, 8)}28`, 4).slice(0, 7)}-01`;

/**
 * One person's month for an Admin or Super User: the numbers on the statement, day by day, hours and lateness,
 * checklists and tasks, leave left, and the last months. Pull down to refresh; it does not poll, because it reads
 * several months at once and a cheap phone should not do that every half minute.
 */
export default function Summary() {
  const { id = '', month: asked } = useLocalSearchParams<{ id: string; month?: string }>();
  const services = useServices();
  const router = useRouter();
  const thisMonth = `${istDate().slice(0, 7)}-01`;
  const [month, setMonth] = useState(asked && /^\d{4}-\d{2}$/.test(asked) ? `${asked}-01` : thisMonth);
  const [allFlags, setAllFlags] = useState(false);
  const [day, setDay] = useState(''); // '' = the whole month
  const { data, error, loading, reload } = useAsync(() => loadPersonMonth(services, { employeeId: id, month }), [id, month]);

  const header = (
    <>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        <View style={{ flex: 1 }}><Button title="Earlier" variant="secondary" icon="chevron-back" onPress={() => setMonth(prev(month))} /></View>
        <View style={{ flex: 1 }}><Button title="Later" variant="secondary" icon="chevron-forward" disabled={month >= thisMonth} onPress={() => setMonth(next(month))} /></View>
      </View>
    </>
  );

  if (loading && !data) return <Page><Title>Month summary</Title><Loading /></Page>;
  if (!data) return <Page><Title>Month summary</Title><ErrorBanner message={error ? errorMessage(error) : 'Nothing to show.'} />{header}</Page>;

  const { person, summary: s, trend, leave, flagged, openDays, card, levels, days, tasks, adjustments, salary, salaryFinal, payPeriod, payPeriodOver } = data;
  const flagDays = new Set([...flagged.map((f) => f.event.istDate), ...openDays]);
  const picked = flagDays.has(day) ? day : '';
  const t = s.totals;

  return (
    <Page refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 4 }}>
        <Avatar name={person.fullName} seed={person.employeeId} size={48} />
        <View style={{ flex: 1 }}>
          <Title>{person.fullName}</Title>
          <Text style={{ color: colors.muted }}>{[person.jobTitle, person.workplaceName].filter(Boolean).join(' · ') || 'No job title yet'}</Text>
        </View>
      </View>
      {person.employmentStatus !== 'working' ? <Badge text={person.employmentStatus === 'left' ? 'Left' : 'On leave'} tone="warn" icon={null} /> : null}
      <Text style={{ fontWeight: '700', color: colors.ink, marginVertical: 8 }}>{monthName(month)}</Text>
      {header}
      <ErrorBanner message={error ? errorMessage(error) : null} />

      {card && levels ? (
        <Card>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
            <Badge text={SCORECARD_COLOUR_LABEL[card.colour]} tone={COLOUR_TONE[card.colour]} icon={null} />
            {card.flexible ? <Badge text="Flexible hours" tone="info" icon={null} /> : null}
          </View>
          {SCORECARD_MEASURES.filter((m) => !card.flexible || card.numbers[m].percent !== null).map((m) => {
            const x = card.numbers[m];
            return (
              <View key={m} accessible style={{ paddingVertical: 7, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.ink, fontWeight: '600' }}>{SCORECARD_LABEL[m]}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>{scorecardMeaning(m, x, levels, card.flexible)}</Text>
                </View>
                <Text style={{ fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'], color: x.verdict ? tones()[VERDICT_TONE[x.verdict]].strong : colors.muted }}>{x.percent === null ? '–' : `${x.percent}%`}</Text>
              </View>
            );
          })}
        </Card>
      ) : null}

      <SectionTitle>Every day</SectionTitle>
      <Card>
        <Text style={{ color: colors.muted, marginBottom: 10 }}>
          {s.stats ? `${formatDuration(s.stats.workedMinutes)} worked${month === thisMonth ? ', today included' : ''}, ${formatDuration(s.stats.avgMinutesPerPresentDay)} on a usual day. ` : ''}Each box shows the hours worked. Outlined days have a flag: tap one to see it.
        </Text>
        <DayGrid days={days} flagDays={flagDays} picked={picked} onPick={(d) => setDay(picked === d ? '' : d)} />
        {picked ? (
          <View accessibilityRole="alert" style={{ marginTop: 8 }}>
            {openDays.includes(picked) ? <Text style={{ color: colors.ink }}>{formatDateShort(picked)}: never checked out</Text> : null}
            {flagged.filter((f) => f.event.istDate === picked).map((f) => <Text key={f.event.id} style={{ color: colors.ink }}>{formatDateShort(picked)}, {f.event.eventType === 'check_in' ? 'in' : 'out'} {formatTimeIst(f.event.occurredAt)}: {f.flags.map((k) => FLAG_LABEL[k]).join(', ')}{f.notCounted ? ', not counted' : ''}{f.notDone.length > 0 ? `. Not done: ${f.notDone.join(', ')}` : ''}</Text>)}
          </View>
        ) : null}
        <View style={{ marginTop: 10 }}>
          <InfoLine label={s.flexible ? 'Days worked' : 'Present days'} value={`${n(t.presentDays)} of ${s.employedDays}`} />
          {s.flexible ? null : <InfoLine label="Absent" value={s.absentDates.length > 0 ? `${s.absentDates.length} (on ${s.absentDates.map((d) => Number(d.slice(8))).join(', ')})` : '0'} />}
          {s.flexible ? null : <InfoLine label="Half days" value={String(s.halfDays)} />}
          {s.flexible ? null : <InfoLine label="Late arrivals" value={s.stats ? String(s.stats.lateDays) : '–'} />}
          <InfoLine label="Days flagged for a look" value={s.stats ? `${s.stats.exceptionDays} ${s.stats.exceptionDays === 1 ? 'day' : 'days'}` : '–'} />
          {s.flexible ? null : <InfoLine label="Days counted for pay" value={`${n(t.workingDaysConsidered)} of ${t.totalDays}`} />}
        </View>
      </Card>

      <SectionTitle>Tasks and checklist</SectionTitle>
      <Card>
        {s.report ? <InfoLine label="Checklist done" value={s.report.checklistDue > 0 ? `${s.report.checklistDone} of ${s.report.checklistDue} (${formatPercent(s.checklistShare)})` : 'Nothing due'} /> : null}
        {s.report && s.report.checklistMissed > 0 ? <InfoLine label="Checklist missed" value={String(s.report.checklistMissed)} /> : null}
        {tasks.length === 0 ? <Text style={{ color: colors.muted }}>No one-time tasks given this month.</Text> : tasks.map((x, i) => (
          <View key={`${x.title}-${i}`} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink }}>{x.title}</Text>
              {x.dueDate ? <Text style={{ color: colors.muted, fontSize: 12 }}>Due {formatDateShort(x.dueDate)}</Text> : null}
            </View>
            <Badge text={x.word} tone={TASK_TONE[x.tone]} icon={null} />
          </View>
        ))}
      </Card>

      <SectionTitle>Penalties and incentives</SectionTitle>
      <Card>
        {adjustments.length === 0 ? <Text style={{ color: colors.muted }}>None this month.</Text> : adjustments.map((a) => (
          <View key={a.id} style={{ flexDirection: 'row', gap: 10, paddingVertical: 8 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink }}>{a.kind === 'penalty' ? 'Penalty' : 'Incentive'}: {a.reason}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{formatDateShort(a.workDate)} · {a.word}{a.counts ? '' : ', not counted in pay'}</Text>
            </View>
            <Text style={{ color: a.counts ? colors.ink : colors.muted, fontWeight: '600', textDecorationLine: a.counts ? 'none' : 'line-through' }}>{a.kind === 'penalty' ? '−' : '+'}{formatRupees(a.amountPaise)}</Text>
          </View>
        ))}
      </Card>

      <SectionTitle>{`Pay, ${payPeriodTitle(payPeriod.start, payPeriod.end)}`}</SectionTitle>
      <Card>
        {salary === null ? <Text style={{ color: colors.muted }}>Not on this salary sheet.</Text> : (
          <>
            <InfoLine label={payText(salary.basis, salary.amountPaise)} value={formatRupees(salary.basis === 'monthly' ? salary.basePaise + salary.deductionPaise : salary.basePaise)} />
            {salary.deductionPaise > 0 ? <InfoLine label={`Unpaid: ${unpaidWhy(salary)}`} value={`−${formatRupees(salary.deductionPaise)}`} /> : null}
            {salary.incentivePaise > 0 ? <InfoLine label="Incentives" value={`+${formatRupees(salary.incentivePaise)}`} /> : null}
            {salary.penaltyPaise > 0 ? <InfoLine label="Penalties they signed for" value={`−${formatRupees(salary.penaltyPaise)}`} /> : null}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderTopColor: colors.line, marginTop: 6, paddingTop: 8 }}>
              <Text style={{ color: colors.ink, fontWeight: '700' }}>{salaryFinal ? 'Final pay' : 'Pay so far'}</Text>
              <Text style={{ color: colors.ink, fontWeight: '800' }}>{formatRupees(salary.totalPaise)}</Text>
            </View>
            {!salaryFinal && salary.basis === 'monthly' && !payPeriodOver ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 4 }}>A full salary, less the days missed until today.</Text> : null}
            {salaryWarnings(salary).map((w) => <Text key={w} style={{ color: colors.warn, fontSize: 12, marginTop: 4 }}>{w}</Text>)}
          </>
        )}
      </Card>

      <SectionTitle>Leave</SectionTitle>
      <Card>
        <InfoLine label="Unpaid leave this month" value={String(s.unpaidLeaveDays)} />
        <InfoLine label="Casual / sick this month" value={`${t.leavesCL} / ${t.leavesSL}`} />
        {leave.map((b) => <InfoLine key={b.leaveType} label={b.leaveType === 'any' ? 'Left this year' : `${b.leaveType === 'casual' ? 'Casual' : 'Sick'} left this year`} value={`${n(b.remaining)} of ${n(b.allowance)}`} />)}
      </Card>

      <SectionTitle>Last months</SectionTitle>
      <Card>
        {trend.length === 0 ? <Text style={{ color: colors.muted }}>No earlier months yet.</Text> : trend.map((x) => (
          <InfoLine key={x.month} label={monthName(x.month)} value={`${n(x.presentDays)} present${x.absentDays > 0 ? `, ${n(x.absentDays)} absent` : ''}`} />
        ))}
      </Card>

      <SectionTitle>Flags</SectionTitle>
      <Card>
        {picked ? <Button title={`Showing ${formatDateShort(picked)}. Show the whole month`} variant="ghost" onPress={() => setDay('')} /> : null}
        {flagDays.size === 0 ? <Text style={{ color: colors.muted }}>Nothing flagged this month.</Text> : null}
        {openDays.filter((d) => !picked || d === picked).map((d) => <InfoLine key={`open-${d}`} label={formatDateShort(d)} value="Never checked out" />)}
        {(picked ? flagged.filter((f) => f.event.istDate === picked) : allFlags ? flagged : flagged.slice(0, 4)).map((f) => (
          <View key={f.event.id} style={{ paddingVertical: 6 }}>
            <Text style={{ color: colors.ink }}>{formatDateShort(f.event.istDate)} · {f.event.eventType === 'check_in' ? 'In' : 'Out'} {formatTimeIst(f.event.occurredAt)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {f.flags.map((k) => <Badge key={k} text={FLAG_LABEL[k]} tone="warn" icon={null} />)}
              {f.notCounted ? <Badge text="Not counted" tone="bad" icon={null} /> : null}
            </View>
            {f.notDone.length > 0 ? <Text style={{ color: colors.muted, marginTop: 2 }}>Not done: {f.notDone.join(', ')}</Text> : null}
          </View>
        ))}
        {!picked && !allFlags && flagged.length > 4 ? <Button title={`Show all ${flagged.length}`} variant="ghost" onPress={() => setAllFlags(true)} /> : null}
      </Card>

      <Button title="Edit details" variant="secondary" icon="create-outline" onPress={() => router.push({ pathname: '/people/person', params: { id } })} />
    </Page>
  );
}

const DAY_TONE: Record<PersonDay['tone'], Tone> = { good: 'ok', warn: 'warn', bad: 'bad', leave: 'info', plain: 'neutral', empty: 'neutral' };

/** The month as a calendar, Monday first. Each box: the date, the hours worked, and a word when the day was not an ordinary one. */
function DayGrid({ days, flagDays, picked, onPick }: { days: PersonDay[]; flagDays: Set<string>; picked: string; onPick: (date: string) => void }) {
  const lead = days[0] ? (new Date(`${days[0].date}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const cells: (PersonDay | null)[] = [...Array.from({ length: lead }, () => null), ...days];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  return (
    <View accessibilityLabel="Every day" style={{ gap: 4 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => <Text key={w} style={{ flex: 1, textAlign: 'center', fontSize: 11, color: colors.muted }}>{w}</Text>)}
      </View>
      {weeks.map((week, wi) => (
        <View key={wi} style={{ flexDirection: 'row', gap: 4 }}>
          {week.map((d, i) => {
            if (!d) return <View key={`gap-${i}`} style={{ flex: 1 }} />;
            const flagged = flagDays.has(d.date);
            const tone = tones()[DAY_TONE[d.tone]];
            const word = d.hours === null || d.code !== 'P' || d.tone === 'warn' ? d.word : '';
            return (
              <Pressable key={d.date} accessible disabled={!flagged} onPress={() => onPick(d.date)}
                accessibilityLabel={`${Number(d.date.slice(8))}: ${[d.word, d.hours ? `${d.hours} hours` : ''].filter(Boolean).join(', ') || 'nothing yet'}${flagged ? '. Flagged, show it' : ''}`}
                style={{ flex: 1, minHeight: 50, borderRadius: 8, paddingVertical: 4, alignItems: 'center', backgroundColor: d.tone === 'empty' ? 'transparent' : tone.bg, borderWidth: picked === d.date ? 2 : 1, borderColor: flagged ? colors.warn : 'transparent' }}>
                <Text style={{ fontSize: 10, color: colors.muted }}>{Number(d.date.slice(8))}</Text>
                {d.hours ? <Text style={{ fontSize: 12, fontWeight: '700', color: tone.fg, fontVariant: ['tabular-nums'] }}>{d.hours}</Text> : null}
                {word ? <Text style={{ fontSize: 9, color: tone.fg, textAlign: 'center' }}>{word}</Text> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}
