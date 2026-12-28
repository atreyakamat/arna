import { useState } from 'react';
import { STAFF_CAN_ADD_DAILY_TASKS } from '@arna/shared';
import { Text, View } from 'react-native';
import { useReloadOnFocus } from '../useAsync';
import { Checklist } from './Checklist';
import { AssignedList } from '../components/AssignedList';
import { AddMyTask } from '../components/AddMyTask';
import { SiteRequests } from '../components/SiteRequests';
import { Page, Segmented, colors } from '../components/ui';

type Tab = 'daily' | 'monthly' | 'one_time';

const TABS: { value: Tab; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'one_time', label: 'One-time' },
];

/**
 * Everything this person has been given, in one place: the duties that repeat (daily with as required, and monthly)
 * and the one-time jobs a manager sent. Home still shows the whole checklist, because required duties decide
 * whether check-out is allowed; this screen is for looking at one kind of work at a time.
 */
export default function Tasks() {
  const [tab, setTab] = useState<Tab>('daily');
  const [version, setVersion] = useState(0);
  useReloadOnFocus(() => setVersion((v) => v + 1)); // a manager's change shows without pulling down
  return (
    <Page header={<View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 }}>
      <Text style={{ fontSize: 24, fontWeight: '700', color: colors.ink, marginBottom: 12 }}>My work</Text>
      <Segmented value={tab} options={TABS} onChange={setTab} />
    </View>}>
      {tab === 'daily' && (
        <>
          {STAFF_CAN_ADD_DAILY_TASKS && <AddMyTask daily onAdded={() => setVersion((v) => v + 1)} />}
          <Checklist version={version} sources={['schedule', 'as_required', 'monthly']} comingUp={false}
            title="Today" emptyHint="No daily tasks for today." />
        </>
      )}
      {tab === 'monthly' && (
        <Checklist version={version} sources={['monthly']}
          title="Monthly" emptyHint="No monthly duty due today. Anything due in the next week shows below." />
      )}
      {tab === 'one_time' && (
        <>
          <AddMyTask onAdded={() => setVersion((v) => v + 1)} />
          <SiteRequests version={version} />
          <AssignedList emptyText="No one-time tasks" version={version} onChanged={() => setVersion((v) => v + 1)} />
        </>
      )}
    </Page>
  );
}
