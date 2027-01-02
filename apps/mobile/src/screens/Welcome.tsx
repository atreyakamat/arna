import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { greeting } from '@arna/business-logic';
import { isManagement, type AppRole } from '@arna/shared';
import { useMe } from '../components/Header';
import { CompanyLogo } from '../components/Logo';
import { Button, Card, Icon, Page, colors, type IconName } from '../components/ui';
import { markWelcomeSeen } from '../permissions';
import { useSession } from '../session';

type Step = [icon: IconName, title: string, text: string];

const EMPLOYEE: Step[] = [
  ['log-in-outline', 'Start your day', 'Tap Check in on Home when you reach work, and Check out when you leave.'],
  ['checkmark-done-outline', 'See your work', 'Your tasks and daily list are on Home and under My work. Tick them off as you go.'],
  ['chatbubbles-outline', 'Ask, right here', 'Stuck on a task? Send your manager a message or a photo from the task itself.'],
  ['megaphone-outline', 'Report a problem', 'Checked in at a property? Use Report to office and the right person is told.'],
  ['calendar-outline', 'Leave', 'Ask for leave, and see your incentives and penalties, under Leave.'],
];

const MANAGER: Step[] = [
  ['grid-outline', 'Today: your day at a glance', 'Who is in, who is late, and what is waiting for you. The bell shows every check-in.'],
  ['add-circle-outline', 'Tasks', 'Pick people, say what needs doing, and send. Checklists and the work report are here too.'],
  ['people-outline', 'People', 'How each person is doing this month. Tap a name for the whole month. Add people and answer leave here too.'],
  ['cash-outline', 'Pay', 'The month’s salary sheet, penalties and incentives.'],
  ['settings-outline', 'Settings', 'The gear at the top: workplaces, holidays and rules. Mark each workplace as a hotel property or office, and tag who receives a property’s requests.'],
];

const ADMIN_EXTRA: Step = ['key-outline', 'Admin only', 'Password requests and the audit log are in Settings.'];

const intro = (role: AppRole) =>
  isManagement(role)
    ? 'Arna One keeps your team’s attendance, tasks, leave and requests in one place. Here is where everything is.'
    : 'We are glad you are here. Everything for your work day is in this one app.';

/** The first thing a new person sees, and again from "How Arna One works". */
export default function Welcome() {
  const router = useRouter();
  const { session } = useSession();
  const me = useMe();
  const role = session!.role;
  const steps = !isManagement(role) ? EMPLOYEE : role === 'admin' ? [...MANAGER, ADMIN_EXTRA] : MANAGER;
  const first = me.name.split(' ')[0];

  const done = async () => {
    await markWelcomeSeen(session!.profileId);
    if (router.canGoBack()) router.back(); else router.replace('/');
  };

  return (
    <Page>
      <View style={{ marginVertical: 12 }}><CompanyLogo /></View>
      <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '800', color: colors.ink }}>{greeting(Date.now())}{first ? `, ${first}` : ''}</Text>
      <Text style={{ color: colors.muted, fontSize: 16, marginTop: 6, marginBottom: 16 }}>{intro(role)}</Text>
      <Card>
        {steps.map(([icon, title, text], i) => (
          <View key={title} style={{ flexDirection: 'row', gap: 14, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderTopColor: colors.line }}>
            <Icon name={icon} size={24} color={colors.accent} />
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 16 }}>{title}</Text>
              <Text style={{ color: colors.muted, marginTop: 2 }}>{text}</Text>
            </View>
          </View>
        ))}
      </Card>
      <Button title="Let’s get started" large onPress={() => void done()} />
    </Page>
  );
}
