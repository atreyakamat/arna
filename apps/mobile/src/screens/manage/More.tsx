import { useRouter } from 'expo-router';
import { Header } from '../../components/Header';
import { ListRow, Page, Title } from '../../components/ui';

export default function More() {
  const router = useRouter();
  return (
    <Page header={<Header />}>
      <Title>More</Title>
      <ListRow icon="people-outline" title="Team" detail="Add and edit people, today's status" onPress={() => router.push('/more/team')} />
      <ListRow icon="checkbox-outline" title="Checklists" detail="Daily items employees tick off" onPress={() => router.push('/more/checklists')} />
      <ListRow icon="business-outline" title="Workplaces" detail="Locations and check-in areas" onPress={() => router.push('/more/workplaces')} />
      <ListRow icon="person-circle-outline" title="Profile" detail="Your account and sign out" onPress={() => router.push('/more/profile')} />
    </Page>
  );
}
