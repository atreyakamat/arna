import { useState } from 'react';
import { STAFF_CAN_ADD_DAILY_TASKS } from '@arna/shared';
import { Text, View } from 'react-native';
import { useReloadOnFocus } from '../useAsync';
import { Checklist } from './Checklist';
import { useTaskLock } from '../components/CheckedOutNotice';
import { AllTasks } from '../components/AllTasks';
import { AssignedList } from '../components/AssignedList';
import { AddMyTask } from '../components/AddMyTask';
import { RefusedTasks } from '../components/MyTaskRequests';
import { SiteRequests } from '../components/SiteRequests';
import { Page, Segmented, colors } from '../components/ui';

type Tab = 'daily' | 'monthly' | 'as_required' | 'one_time';

const TABS: { value: Tab; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'as_required', label: 'As required' },
  { value: 'one_time', label: 'One-time' },
];

/**
 * Everything this person has been given, in one place: every repeating duty, due or not (daily, weekly, monthly,
 * as required), and the one-time jobs a manager sent. Home still shows the whole checklist, because required duties decide
 * whether check-out is allowed; this screen is for looking at one kind of work at a time.
 */
export default function Tasks() {
  const [tab, setTab] = useState<Tab>('daily');
  const [version, setVersion] = useState(0);
  const lock = useTaskLock(version);
  useReloadOnFocus(() => setVersion((v) => v + 1)); // a manager's change shows without pulling down
  return (
    <Page header={<View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 }}>
      <Text style={{ fontSize: 28, fontWeight: '800', color: colors.ink, marginBottom: 12 }}>My work</Text>
      <Segmented value={tab} options={TABS} onChange={setTab} />
    </View>}>
      {tab !== 'one_time' && (
        <>
          {/* what was added shows on the list it was added to */}
          {STAFF_CAN_ADD_DAILY_TASKS && <AddMyTask key={tab} kind={tab} lock={lock} onAdded={(kind) => { if (kind) setTab(kind); setVersion((v) => v + 1); }} />}
          <RefusedTasks version={version} kind={tab} />
        </>
      )}
      {tab === 'daily' && (
        <>
          <Checklist version={version} lock={lock} sources={['schedule', 'as_required', 'monthly']} comingUp={false}
            title="Today" emptyHint="No daily tasks for today." />
          <AllTasks version={version} kinds={['weekly', 'weekdays']} title="Weekly" />
        </>
      )}
      {tab === 'monthly' && (
        <AllTasks version={version} lock={lock} kinds={['monthly']} title="Monthly" emptyHint="No monthly tasks." canTick
          note="Tick a task when it is done, even before its date. It is then done for this month." />
      )}
      {tab === 'as_required' && (
        <AllTasks version={version} lock={lock} kinds={['as_required']} title="As required" emptyHint="No as required tasks." canTick
          note="Tick a task on the day you do it." />
      )}
      {tab === 'one_time' && (
        <>
          <AddMyTask lock={lock} onAdded={() => setVersion((v) => v + 1)} />
          <SiteRequests version={version} />
          <AssignedList emptyText="No one-time tasks" version={version} lock={lock} onChanged={() => setVersion((v) => v + 1)} />
        </>
      )}
    </Page>
  );
}
