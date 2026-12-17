import { Tabs } from 'expo-router';
import { colors, tabIcon as icon, useTabBarStyle } from '../../src/components/ui';


export default function Layout() {
  const tabBarStyle = useTabBarStyle();
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarStyle: tabBarStyle,
    }}>
      <Tabs.Screen name="today" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="history" options={{ title: 'Attendance', tabBarIcon: icon('finger-print') }} />
      <Tabs.Screen name="workplaces" options={{ title: 'Workplaces', tabBarIcon: icon('location') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('person') }} />
    </Tabs>
  );
}
