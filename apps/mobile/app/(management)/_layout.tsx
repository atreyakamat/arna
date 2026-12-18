import { useEffect } from 'react';
import { Tabs, useRouter } from 'expo-router';
import { colors, tabIcon as icon, useTabBarStyle } from '../../src/components/ui';
import { routeForNotification, type PushRoute } from '@arna/services';
import { onPushTapped, registerForPush } from '../../src/push';
import { CountsProvider, useCounts } from '../../src/reviewCount';
import { useServices } from '../../src/services';
import { useSession } from '../../src/session';

const goTo = (router: ReturnType<typeof useRouter>, r: PushRoute) => router.navigate({ pathname: r.path, params: r.params });

function ManagementTabs() {
  const { requests, unread } = useCounts();
  const services = useServices();
  const { session } = useSession();
  const router = useRouter();
  const tabBarStyle = useTabBarStyle();
  useEffect(() => {
    void registerForPush(services);
    return onPushTapped((d) => goTo(router, routeForNotification(session?.role === 'admin' ? 'admin' : 'super_user', d.kind, d.entityId)));
  }, [services, router, session?.role]);
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarStyle: tabBarStyle,
    }}>
      <Tabs.Screen name="overview" options={{ title: 'Overview', tabBarIcon: icon('grid') }} />
      <Tabs.Screen name="activity" options={{ title: 'Activity', tabBarIcon: icon('notifications'), tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined }} />
      <Tabs.Screen name="requests" options={{ title: 'Requests', tabBarIcon: icon('document-text'), tabBarBadge: requests > 0 ? requests : undefined }} />
      <Tabs.Screen name="reports" options={{ title: 'Reports', tabBarIcon: icon('bar-chart') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('ellipsis-horizontal-circle') }} />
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
