import { useRouter } from 'expo-router';
import { Header } from '../../components/Header';
import { ListRow, Page, SectionTitle, Title } from '../../components/ui';
import { useSession } from '../../session';

/** Everything that is set once and rarely touched, kept away from the four daily tabs. Opened with the gear. */
export default function Settings() {
  const router = useRouter();
  const admin = useSession().session?.role === 'admin';
  return (
    <Page header={<Header />}>
      <Title>Settings</Title>
      <ListRow icon="rocket-outline" title="Set up" detail="Everything in order, with ticks for what is done" onPress={() => router.push('/more/setup')} />
      <SectionTitle>Work</SectionTitle>
      <ListRow icon="business-outline" title="Workplaces" detail="Locations and check-in areas" onPress={() => router.push('/more/workplaces')} />
      <ListRow icon="calendar-outline" title="Holidays and day changes" detail="Holidays, and changes to one person's days" onPress={() => router.push('/more/holidays')} />
      <ListRow icon="checkbox-outline" title="Checklists" detail="Daily items employees tick off" onPress={() => router.push('/work/checklists')} />
      <SectionTitle>Rules</SectionTitle>
      <ListRow icon="cash-outline" title="Leave and pay rules" detail="Leave allowance, penalty amount, a day's pay" onPress={() => router.push({ pathname: '/salary', params: { tab: 'rules' } })} />
      <ListRow icon="speedometer-outline" title="Scorecard levels" detail="What counts as Good and Watch" onPress={() => router.push('/more/scorecard-levels')} />
      <SectionTitle>Account</SectionTitle>
      {admin ? <ListRow icon="key-outline" title="Password requests" detail="People who need a new sign-in code (Admin only)" onPress={() => router.push('/more/password-requests')} /> : null}
      {admin ? <ListRow icon="document-text-outline" title="Audit log" detail="Who changed what, and when (Admin only)" onPress={() => router.push('/more/audit')} /> : null}
      <ListRow icon="help-circle-outline" title="How Arna One works" detail="A short guide to everything here" onPress={() => router.push('/welcome')} />
      <ListRow icon="person-circle-outline" title="Profile" detail="Your account and sign out" onPress={() => router.push('/more/profile')} />
    </Page>
  );
}
