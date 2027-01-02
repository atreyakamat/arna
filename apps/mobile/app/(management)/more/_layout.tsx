import { Stack } from 'expo-router';
import { colors } from '../../../src/components/ui';

// A screen opened from elsewhere (a notification, a link) still has the More list underneath it.
export const unstable_settings = { initialRouteName: 'index' };

/** A screen under More: no title of its own, and a back button that names where it goes. */
const sub = (back: string) => ({ title: '', headerBackTitle: back, headerShadowVisible: false });

export default function MoreLayout() {
  return (
    <Stack screenOptions={{ headerTintColor: colors.accent, headerTitleStyle: { color: colors.ink, fontWeight: '700' }, headerStyle: { backgroundColor: colors.card }, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="scorecard" options={sub('More')} />
      <Stack.Screen name="scorecard-levels" options={sub('More')} />
      <Stack.Screen name="team" options={sub('More')} />
      <Stack.Screen name="summary" options={sub('Team')} />
      <Stack.Screen name="person" options={sub('Team')} />
      <Stack.Screen name="add-person" options={sub('Team')} />
      <Stack.Screen name="checklists" options={sub('More')} />
      <Stack.Screen name="own-tasks" options={sub('More')} />
      <Stack.Screen name="leave" options={sub('More')} />
      <Stack.Screen name="setup" options={sub('More')} />
      <Stack.Screen name="pay" options={sub('More')} />
      <Stack.Screen name="written-reports" options={sub('More')} />
      <Stack.Screen name="password-requests" options={sub('More')} />
      <Stack.Screen name="tasks" options={sub('More')} />
      <Stack.Screen name="tickets" options={sub('More')} />
      <Stack.Screen name="workplaces" options={sub('More')} />
      <Stack.Screen name="shifts" options={sub('More')} />
      <Stack.Screen name="holidays" options={sub('More')} />
      <Stack.Screen name="audit" options={sub('More')} />
      <Stack.Screen name="profile" options={sub('More')} />
    </Stack>
  );
}
