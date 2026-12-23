import { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { colors, tabIcon as icon, useTabBarStyle } from '../../src/components/ui';
import { routeForNotification, type PushRoute } from '@arna/services';
import { onPushTapped, registerForPush } from '../../src/push';
import { useServices } from '../../src/services';


const goTo = (router: ReturnType<typeof useRouter>, r: PushRoute) => router.navigate({ pathname: r.path, params: r.params });

export default function Layout() {
  const tabBarStyle = useTabBarStyle();
  const services = useServices();
  const router = useRouter();
  useEffect(() => {
    void registerForPush(services);
    return onPushTapped((d) => goTo(router, routeForNotification('employee', d.kind, d.entityId)));
  }, [services, router]);
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: colors.accent, tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarStyle: tabBarStyle,
    }}>
      <Tabs.Screen name="today" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen name="tasks" options={{ title: 'My work', tabBarIcon: icon('checkmark-done') }} />
      <Tabs.Screen name="history" options={{ title: 'Attendance', tabBarIcon: icon('finger-print') }} />
      <Tabs.Screen name="workplaces" options={{ title: 'Workplaces', tabBarIcon: icon('business') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('person') }} />
    </Tabs>
  );
}
