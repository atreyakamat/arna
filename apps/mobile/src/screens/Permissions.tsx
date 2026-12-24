import { useCallback, useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { isManagement } from '@arna/shared';
import { Badge, Button, Card, Page, Title, colors, type IconName } from '../components/ui';
import { askCamera, askLocation, askNotifications, cameraState, locationState, markSetupDone, notificationState, openLocationSettings, openPhoneSettings, type PermState } from '../permissions';
import { useSession } from '../session';

interface Item { key: 'location' | 'notifications' | 'camera'; icon: IconName; title: string; why: string; whenNo: string }

const LOCATION: Item = {
  key: 'location', icon: 'location-outline', title: 'Location',
  why: 'Location is recorded at check-in and check-out. It is never tracked in the background.',
  whenNo: 'You can still check in and out.',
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

const LOCATION_EMPLOYEE: Item = {
  key: 'location', icon: 'location-outline', title: 'Location',
  why: 'Needed when you check in and out. It is never used in the background.',
  whenNo: 'You can still check in and out, but your manager may ask you about it.',
};

const CAMERA: Item = {
  key: 'camera', icon: 'camera-outline', title: 'Camera',
  why: 'To add a photo to a task or a report to the office. Used only when you tap Take photo.',
  whenNo: 'You can pick a photo from your gallery instead.',
};

const ASK = { location: askLocation, notifications: askNotifications, camera: askCamera };

const TEXT: Record<PermState, { badge: string; tone: 'ok' | 'warn' | 'bad' | 'neutral' }> = {
  ok: { badge: 'Allowed', tone: 'ok' }, ask: { badge: 'Not asked yet', tone: 'warn' }, blocked: { badge: 'Turned off in Settings', tone: 'bad' }, off: { badge: 'Phone location is switched off', tone: 'bad' }, unsupported: { badge: 'Not available here', tone: 'neutral' },
};

/** "Set up your phone": every permission the app will ever need, asked once, up front, with a plain reason and a safe "no". */
export default function Permissions() {
  const router = useRouter();
  const { session } = useSession();
  const items = isManagement(session!.role) ? [LOCATION, NOTIFY, CAMERA] : [LOCATION_EMPLOYEE, NOTIFY_EMPLOYEE, CAMERA];
  const [state, setState] = useState<Record<Item['key'], PermState>>({ location: 'ask', notifications: 'ask', camera: 'ask' });
  const [asking, setAsking] = useState(false);

  const refresh = useCallback(async () => {
    setState({ location: await locationState(), notifications: await notificationState(), camera: await cameraState() });
  }, []);
  useEffect(() => {
    void refresh();
    // coming back from the phone's Settings app: show the new answer
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void refresh(); });
    return () => sub.remove();
  }, [refresh]);

  const allow = async (k: Item['key']) => {
    const next = await ASK[k]();
    setState((s) => ({ ...s, [k]: next }));
  };
  // one tap: the phone's own questions come one after another
  const allowAll = async () => {
    setAsking(true);
    for (const i of items) if (state[i.key] === 'ask') await allow(i.key);
    setAsking(false);
  };
  const finish = async () => { await markSetupDone(); if (router.canGoBack()) router.back(); else router.replace('/'); };
  const pending = items.some((i) => state[i.key] === 'ask');

  return (
    <Page>
      <Title overline="One time">Set up your phone</Title>
      <Text style={{ color: colors.muted, marginBottom: 12 }}>Allow these now so nothing interrupts you later. You can change any of them whenever you like.</Text>
      {pending ? <Button title="Allow all" large icon="shield-checkmark-outline" busy={asking} onPress={() => void allowAll()} /> : null}
      <View style={{ height: 12 }} />
      {items.map((i) => (
        <Card key={i.key}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{i.title}</Text>
            <Badge text={TEXT[state[i.key]].badge} tone={TEXT[state[i.key]].tone} icon={null} />
          </View>
          <Text style={{ color: colors.muted }}>{i.why}</Text>
          {state[i.key] === 'ok' ? null : <Text style={{ color: colors.muted, marginTop: 6 }}>If you say no: {i.whenNo}</Text>}
          {state[i.key] === 'ask' ? <Button title={`Allow ${i.title.toLowerCase()}`} variant="secondary" icon={i.icon} disabled={asking} onPress={() => void allow(i.key)} /> : null}
          {state[i.key] === 'blocked' ? <Button title="Open phone settings" variant="secondary" icon="settings-outline" onPress={openPhoneSettings} /> : null}
          {state[i.key] === 'off' ? <Button title="Switch phone location on" variant="secondary" icon="location-outline" onPress={openLocationSettings} /> : null}
        </Card>
      ))}
      <Button title={pending ? 'Continue without allowing' : 'Continue'} variant={pending ? 'secondary' : 'primary'} onPress={() => void finish()} />
    </Page>
  );
}
