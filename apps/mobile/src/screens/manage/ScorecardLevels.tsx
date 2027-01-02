import { useState } from 'react';
import { Text, View } from 'react-native';
import { SCORECARD_LABEL, SCORECARD_LEVEL_HELP, SCORECARD_MEASURES, type ScorecardLevels as Levels, type ScorecardMeasure } from '@arna/business-logic';
import { Button, Card, ErrorBanner, Field, Loading, Page, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync } from '../../useAsync';

type Key = `${ScorecardMeasure}.${'good' | 'watch'}`;

/** What counts as Good and Watch on the scorecard. One set for everyone. */
export default function ScorecardLevels() {
  const { reports } = useServices();
  const { data, error, loading, reload } = useAsync(() => reports.scorecardLevels());
  const [draft, setDraft] = useState<Partial<Record<Key, string>>>({});
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  async function save(now: Levels) {
    setBusy(true); setFail(null); setSaved(false);
    const level = (m: ScorecardMeasure, k: 'good' | 'watch') => { const v = draft[`${m}.${k}`]; return v === undefined ? now[m][k] : v.trim() === '' ? NaN : Number(v); };
    try {
      await reports.setScorecardLevels(Object.fromEntries(SCORECARD_MEASURES.map((m) => [m, { good: level(m, 'good'), watch: level(m, 'watch') }])) as Levels);
      await reload({ silent: true });
      setDraft({}); setSaved(true);
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Page>
      <Title>Scorecard levels</Title>
      <Text style={{ color: colors.muted, marginBottom: 12 }}>What counts as Good and what to Watch, for everyone. Green means every number is good. Red means two to watch, or an absence with no leave.</Text>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          {SCORECARD_MEASURES.map((m) => (
            <Card key={m}>
              <Text style={{ color: colors.ink, fontWeight: '700' }}>{SCORECARD_LABEL[m]}</Text>
              <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 10 }}>{SCORECARD_LEVEL_HELP[m]}</Text>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                {(['good', 'watch'] as const).map((k) => (
                  <View key={k} style={{ flex: 1 }}>
                    <Field label={m === 'hours' ? (k === 'good' ? 'Good: at most % short' : 'Watch: % short or more') : k === 'good' ? 'Good: % or more' : 'Watch: under %'}
                      accessibilityLabel={`${SCORECARD_LABEL[m]}, ${k}`} keyboardType="number-pad" maxLength={3}
                      value={draft[`${m}.${k}`] ?? String(data[m][k])} onChangeText={(v) => { setSaved(false); setDraft({ ...draft, [`${m}.${k}`]: v }); }} />
                  </View>
                ))}
              </View>
            </Card>
          ))}
          {saved ? <Text accessibilityRole="alert" style={{ color: colors.ok, fontWeight: '600', marginBottom: 8 }}>✓ Levels saved</Text> : null}
          <Button title="Save levels" busy={busy} disabled={Object.keys(draft).length === 0} onPress={() => void save(data)} />
        </>
      ) : null}
    </Page>
  );
}
