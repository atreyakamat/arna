// Phone push: register this phone's Expo push token, show pushes while the app is open, and open the right tab when
// one is tapped. Management gets check-in/out alerts; employees get new tasks and the 2-hour check-in prompt.
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import type { Services } from '@arna/services';

Notifications.setNotificationHandler({
  // while the app is open our own pop-up (LiveToasts) shows it, so the system banner would only repeat it
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

let registered: string | null = null;

/** The EAS project ID baked into the build (app.json extra.eas.projectId). Without it there is no push token. */
const projectId = (): string | undefined =>
  (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ?? Constants.easConfig?.projectId;

export type PushSetup = 'on' | 'denied' | 'unsupported' | 'not_configured' | 'failed';

/**
 * Android: the two notification channels. Made before any permission question, because some Android versions show no
 * notification prompt until the app has a channel. Safe to call again: an existing channel is left as the person set it.
 */
export async function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('attendance', {
    name: 'Check-ins and check-outs',
    importance: Notifications.AndroidImportance.HIGH,
  });
  await Notifications.setNotificationChannelAsync('reminders', {
    name: 'Reminders and tasks',
    importance: Notifications.AndroidImportance.HIGH,
  });
}

/** Asks for permission once and saves the token for the signed-in person. Safe to call on every app start. */
export async function registerForPush(services: Services): Promise<PushSetup> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return 'unsupported';
  if (!Device.isDevice) return 'unsupported';
  try {
    await ensureChannels();
    let perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') perm = await Notifications.requestPermissionsAsync();
    if (perm.status !== 'granted') return 'denied';
    const id = projectId();
    if (!id) return 'not_configured';
    const token = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
    await services.notifications.registerPushToken(token, Platform.OS);
    registered = token;
    return 'on';
  } catch {
    return 'failed';
  }
}

/** Called at sign-out so this phone stops getting the previous person's pushes. */
export async function unregisterPush(services: Services): Promise<void> {
  if (!registered) return;
  const token = registered;
  registered = null;
  await services.notifications.unregisterPushToken(token).catch(() => undefined);
}

/** Runs `open` when a push is tapped (also for the push that launched the app). Returns a cleanup. */
export function onPushTapped(open: (data: { kind?: unknown; entityId?: unknown }) => void): () => void {
  const dataOf = (r: Notifications.NotificationResponse) => (r.notification.request.content.data ?? {}) as { kind?: unknown; entityId?: unknown };
  void Notifications.getLastNotificationResponseAsync().then((r) => { if (r) open(dataOf(r)); }).catch(() => undefined);
  const sub = Notifications.addNotificationResponseReceivedListener((r) => open(dataOf(r)));
  return () => sub.remove();
}
