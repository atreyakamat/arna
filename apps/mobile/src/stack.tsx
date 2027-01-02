import { Stack } from 'expo-router';
import { colors } from './components/ui';

/** The screens inside one tab: the first has the app header, the others a back button that says where it goes. */
export function TabStack({ home, screens }: { home: string; screens: readonly (readonly [name: string, back?: string])[] }) {
  return (
    <Stack screenOptions={{ headerTintColor: colors.accent, headerTitleStyle: { color: colors.ink, fontWeight: '700' }, headerStyle: { backgroundColor: colors.card }, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="index" options={{ headerShown: false }} />
      {screens.map(([name, back]) => <Stack.Screen key={name} name={name} options={{ title: '', headerBackTitle: back ?? home, headerShadowVisible: false }} />)}
    </Stack>
  );
}
