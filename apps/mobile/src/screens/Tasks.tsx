import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Checklist } from './Checklist';
import { AssignedList } from '../components/AssignedList';
import { Button, Card, Page, Segmented, colors } from '../components/ui';

type Tab = 'daily' | 'as_required' | 'monthly' | 'one_time';

const TABS: { value: Tab; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'as_required', label: 'As required' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'one_time', label: 'One-time' },
];

/**
 * Everything this person has been given, in one place: the duties that repeat (daily, monthly, as required)
 * and the one-time jobs a manager sent. Home still shows the whole checklist, because required duties decide
 * whether check-out is allowed; this screen is for looking at one kind of work at a time.
 */
export default function Tasks() {
  const [tab, setTab] = useState<Tab>('daily');
  const [version, setVersion] = useState(0);
  const router = useRouter();
  return (
    <Page header={<View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 }}>
      <Text style={{ fontSize: 24, fontWeight: '700', color: colors.ink, marginBottom: 12 }}>My work</Text>
      <Segmented value={tab} options={TABS} onChange={setTab} />
    </View>}>
      {tab === 'daily' && (
        <Checklist version={version} sources={['schedule']} comingUp={false}
          title="Every working day" emptyHint="No daily duties for today." />
      )}
      {tab === 'as_required' && (
        <Checklist version={version} sources={['as_required']} comingUp={false}
          title="As required" emptyHint="Nothing sent for today. These arrive when a manager sends them." />
      )}
      {tab === 'monthly' && (
        <Checklist version={version} sources={['monthly']}
          title="Monthly" emptyHint="No monthly duty due today. Anything due in the next week shows below." />
      )}
      {tab === 'one_time' && (
        <>
          <AssignedList version={version} onChanged={() => setVersion((v) => v + 1)} />
          <Card>
            <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>Need an answer?</Text>
            <Text style={{ color: colors.muted, marginTop: 4, marginBottom: 10 }}>
              Ask the office about a job: a price to approve, a question, something to fix. They reply on your phone.
            </Text>
            <Button title="Ask the office" onPress={() => router.navigate('/tickets')} />
          </Card>
        </>
      )}
    </Page>
  );
}
