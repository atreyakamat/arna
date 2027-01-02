import { useEffect } from 'react';
import { Tabs, useRouter, type Href } from 'expo-router';
import { colors, tabIcon as icon, useTabBarStyle } from '../../src/components/ui';
import { routeForNotification, type PushRoute } from '@arna/services';
import { onPushTapped, registerForPush } from '../../src/push';
import { CountsProvider } from '../../src/reviewCount';
import { useServices } from '../../src/services';
import { useSession } from '../../src/session';

const goTo = (router: ReturnType<typeof useRouter>, r: PushRoute) => router.navigate({ pathname: r.path, params: r.params });

function ManagementTabs() {
  const services = useServices();
  const { session } = useSession();
  const router = useRouter();
  const tabBarStyle = useTabBarStyle();
  useEffect(() => {
    void registerForPush(services);
    return onPushTapped((d) => goTo(router, routeForNotification(session?.role === 'admin' ? 'admin' : 'super_user', d.kind, d.entityId)));
  }, [services, router, session?.role]);
  // Tapping a tab always shows its first screen. Without this it reopens on the last screen you were in.
  const first = (to: Href) => ({ tabPress: () => router.navigate(to) });
  return (
    <Tabs backBehavior="history" screenOptions={{
      headerShown: false, tabBarActiveTintColor: colors.accent, tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarStyle: tabBarStyle,
    }}>
      <Tabs.Screen name="overview" options={{ title: 'Today', tabBarIcon: icon('today') }} />
      <Tabs.Screen name="work" options={{ title: 'Tasks', tabBarIcon: icon('checkbox') }} listeners={first('/work')} />
      <Tabs.Screen name="people" options={{ title: 'People', tabBarIcon: icon('people') }} listeners={first('/people')} />
      <Tabs.Screen name="salary" options={{ title: 'Pay', tabBarIcon: icon('cash') }} listeners={first({ pathname: '/salary', params: { tab: 'month' } })} />
      {/* Opened from the header on Today: the bell (activity) and the gear (settings). */}
      <Tabs.Screen name="activity" options={{ href: null }} />
      <Tabs.Screen name="more" options={{ href: null }} />
      {/* Old addresses. */}
      <Tabs.Screen name="reports" options={{ href: null }} />
      <Tabs.Screen name="requests" options={{ href: null }} />
    </Tabs>
  );
}

export default function Layout() {
  return (
    <CountsProvider>
      <ManagementTabs />
    </CountsProvider>
  );
}
