import { Tabs } from 'expo-router';
import { colors } from '../../src/components/ui';

export default function Layout() {
  return (
    <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: colors.ink, tabBarInactiveTintColor: colors.muted, tabBarLabelStyle: { fontSize: 13 }, tabBarIcon: () => null }}>
      <Tabs.Screen name="employees" options={{ title: 'Employees' }} />
      <Tabs.Screen name="attendance" options={{ title: 'Attendance' }} />
      <Tabs.Screen name="checklists" options={{ title: 'Checklists' }} />
      <Tabs.Screen name="workplaces" options={{ title: 'Workplaces' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}
