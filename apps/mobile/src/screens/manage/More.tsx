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
      <ListRow icon="people-outline" title="Team" detail="Add and edit people, today's status" onPress={() => router.push('/more/team')} />
      <ListRow icon="clipboard-outline" title="Tasks" detail="Give a one-time task, follow-up or information" onPress={() => router.push('/more/tasks')} />
      <ListRow icon="chatbubbles-outline" title="Tickets" detail="Things employees raised for the office" onPress={() => router.push('/more/tickets')} />
      <ListRow icon="document-text-outline" title="Written reports" detail="What employees wrote at end of day" onPress={() => router.push('/more/written-reports')} />
      <ListRow icon="calendar-number-outline" title="Leave requests" detail="Approve or decline time off" onPress={() => router.push('/more/leave')} />
      {session?.role === 'admin' ? <ListRow icon="key-outline" title="Password requests" detail="People who need a new sign-in code (Admin only)" onPress={() => router.push('/more/password-requests')} /> : null}
      <ListRow icon="checkbox-outline" title="Checklists" detail="Daily items employees tick off" onPress={() => router.push('/more/checklists')} />
      <ListRow icon="business-outline" title="Workplaces" detail="Locations and check-in areas" onPress={() => router.push('/more/workplaces')} />
      <ListRow icon="time-outline" title="Shifts" detail="Start and end times, late grace" onPress={() => router.push('/more/shifts')} />
      <ListRow icon="calendar-outline" title="Holidays and day changes" detail="Days off for everyone or one person" onPress={() => router.push('/more/holidays')} />
      <ListRow icon="document-text-outline" title="Audit log" detail="Who changed what, and when" onPress={() => router.push('/more/audit')} />
      <ListRow icon="person-circle-outline" title="Profile" detail="Your account and sign out" onPress={() => router.push('/more/profile')} />
    </Page>
  );
}
