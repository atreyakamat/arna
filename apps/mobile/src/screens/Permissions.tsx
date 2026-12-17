import { useCallback, useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { isManagement } from '@arna/shared';
import { Badge, Button, Card, Page, Title, colors, type IconName } from '../components/ui';
import { askLocation, askNotifications, locationState, markSetupDone, notificationState, openPhoneSettings, type PermState } from '../permissions';
import { useSession } from '../session';

interface Item { key: 'location' | 'notifications'; icon: IconName; title: string; why: string; whenNo: string }

const LOCATION: Item = {
  key: 'location', icon: 'location-outline', title: 'Location',
  why: 'Used once, when you check in or out, to confirm you are at your workplace. Never tracked in the background.',
  whenNo: 'You can still check in. It will be marked "No GPS signal" and your manager will see that.',
};
const NOTIFY: Item = {
  key: 'notifications', icon: 'notifications-outline', title: 'Notifications',
  why: 'A message on this phone for every check-in and check-out, and for requests that need your decision.',
  whenNo: 'Nothing is lost. Everything still appears in the Activity tab. You just will not get a buzz.',
};

const NOTIFY_EMPLOYEE: Item = {
  key: 'notifications', icon: 'notifications-outline', title: 'Notifications',
  why: 'A message when your manager gives you a task, and a reminder every 2 hours after you check in if something is still left to do.',
  whenNo: 'Nothing is lost. Everything still appears on your Home screen. You just will not get a buzz.',
};

const TEXT: Record<PermState, { badge: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  ok: { badge: 'Allowed', tone: 'ok' }, ask: { badge: 'Not asked yet', tone: 'warn' }, blocked: { badge: 'Turned off in Settings', tone: 'bad' }, off: { badge: 'Phone location is switched off', tone: 'bad' }, unsupported: { badge: 'Not available here', tone: 'neutral' },
};

/** "Set up your phone": every permission the app will ever need, asked once, up front, with a plain reason and a safe "no". */
export default function Permissions() {
  const router = useRouter();
  const { session } = useSession();
  const items = isManagement(session!.role) ? [LOCATION, NOTIFY] : [LOCATION, NOTIFY_EMPLOYEE];
  const [state, setState] = useState<Record<Item['key'], PermState>>({ location: 'ask', notifications: 'ask' });

  const refresh = useCallback(async () => {
    setState({ location: await locationState(), notifications: await notificationState() });
  }, []);
  useEffect(() => {
    void refresh();
    // coming back from the phone's Settings app: show the new answer
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void refresh(); });
    return () => sub.remove();
  }, [refresh]);

  const allow = async (k: Item['key']) => {
    const next = k === 'location' ? await askLocation() : await askNotifications();
    setState((s) => ({ ...s, [k]: next }));
  };
  const finish = async () => { await markSetupDone(); router.replace('/'); };
  const pending = items.some((i) => state[i.key] === 'ask');

  return (
    <Page>
      <Title overline="One time">Set up your phone</Title>
      <Text style={{ color: colors.muted, marginBottom: 12 }}>Allow these now so nothing interrupts you later. You can change any of them whenever you like.</Text>
      {items.map((i) => (
        <Card key={i.key}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{i.title}</Text>
            <Badge text={TEXT[state[i.key]].badge} tone={TEXT[state[i.key]].tone} icon={null} />
          </View>
          <Text style={{ color: colors.muted }}>{i.why}</Text>
          {state[i.key] === 'ok' ? null : <Text style={{ color: colors.muted, marginTop: 6 }}>If you say no: {i.whenNo}</Text>}
          {state[i.key] === 'ask' ? <Button title={`Allow ${i.title.toLowerCase()}`} icon={i.icon} onPress={() => void allow(i.key)} /> : null}
          {state[i.key] === 'blocked' || state[i.key] === 'off' ? <Button title="Open phone settings" variant="secondary" icon="settings-outline" onPress={openPhoneSettings} /> : null}
        </Card>
      ))}
      <Button title={pending ? 'Continue without allowing' : 'Continue'} variant={pending ? 'secondary' : 'primary'} onPress={() => void finish()} />
    </Page>
  );
}
