import { useRouter } from 'expo-router';
import { Header } from '../../components/Header';
import { ListRow, Page, Title } from '../../components/ui';
import { useSession } from '../../session';

export default function More() {
  const router = useRouter();
  const { session } = useSession();
  return (
    <Page header={<Header />}>
      <Title>More</Title>
      <ListRow icon="rocket-outline" title="Set up" detail="Everything in order, with ticks for what is done" onPress={() => router.push('/more/setup')} />
      <ListRow icon="ribbon-outline" title="Team scorecard" detail="How each person is doing this month" onPress={() => router.push('/more/scorecard')} />
      <ListRow icon="people-outline" title="Team" detail="Add and edit people, today's status" onPress={() => router.push('/more/team')} />
      <ListRow icon="clipboard-outline" title="Tasks" detail="Give a one-time task, follow-up or information" onPress={() => router.push('/more/tasks')} />
      <ListRow icon="calendar-number-outline" title="Leave requests" detail="Approve or decline time off" onPress={() => router.push('/more/leave')} />
      <ListRow icon="cash-outline" title="Pay and leave" detail="Leave allowance, salaries, penalties, month close" onPress={() => router.push('/more/pay')} />
      {session?.role === 'admin' ? <ListRow icon="key-outline" title="Password requests" detail="People who need a new sign-in code (Admin only)" onPress={() => router.push('/more/password-requests')} /> : null}
      <ListRow icon="checkbox-outline" title="Checklists" detail="Daily items employees tick off" onPress={() => router.push('/more/checklists')} />
      <ListRow icon="add-circle-outline" title="Tasks from staff" detail="Approve tasks people add for themselves" onPress={() => router.push('/more/own-tasks')} />
      <ListRow icon="business-outline" title="Workplaces" detail="Locations and check-in areas" onPress={() => router.push('/more/workplaces')} />
      <ListRow icon="speedometer-outline" title="Scorecard levels" detail="What counts as Good and Watch" onPress={() => router.push('/more/scorecard-levels')} />
      <ListRow icon="calendar-outline" title="Holidays and day changes" detail="Days off for everyone or one person" onPress={() => router.push('/more/holidays')} />
      {session?.role === 'admin' ? <ListRow icon="document-text-outline" title="Audit log" detail="Who changed what, and when (Admin only)" onPress={() => router.push('/more/audit')} /> : null}
      <ListRow icon="help-circle-outline" title="How Arna One works" detail="A short guide to everything here" onPress={() => router.push('/welcome')} />
      <ListRow icon="person-circle-outline" title="Profile" detail="Your account and sign out" onPress={() => router.push('/more/profile')} />
    </Page>
  );
}
