import { Stack } from 'expo-router';
import { colors } from '../../../src/components/ui';

export default function MoreLayout() {
  return (
    <Stack screenOptions={{ headerTintColor: colors.accent, headerTitleStyle: { color: colors.ink, fontWeight: '700' }, headerStyle: { backgroundColor: colors.card }, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      <Stack.Screen name="team" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="person" options={{ title: '', headerBackTitle: 'Team', headerShadowVisible: false }} />
      <Stack.Screen name="add-person" options={{ title: '', headerBackTitle: 'Team', headerShadowVisible: false }} />
      <Stack.Screen name="checklists" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="leave" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="written-reports" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="password-requests" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="tasks" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="tickets" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="workplaces" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="shifts" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="holidays" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="audit" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
      <Stack.Screen name="profile" options={{ title: '', headerBackTitle: 'More', headerShadowVisible: false }} />
    </Stack>
  );
}
