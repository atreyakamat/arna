import { Tabs } from 'expo-router';
import { colors, tabIcon as icon } from '../../src/components/ui';
import { ReviewCountProvider, useReviewCount } from '../../src/reviewCount';


function ManagementTabs() {
  const { count } = useReviewCount();
  return (
    <Tabs screenOptions={{
      headerShown: false, tabBarActiveTintColor: colors.primary, tabBarInactiveTintColor: colors.muted,
      tabBarLabelStyle: { fontSize: 12, fontWeight: '600' }, tabBarStyle: { height: 64, paddingTop: 6 },
    }}>
      <Tabs.Screen name="overview" options={{ title: 'Overview', tabBarIcon: icon('grid') }} />
      <Tabs.Screen name="approvals" options={{ title: 'Approvals', tabBarIcon: icon('clipboard'), tabBarBadge: count > 0 ? count : undefined }} />
      <Tabs.Screen name="reports" options={{ title: 'Reports', tabBarIcon: icon('bar-chart') }} />
      <Tabs.Screen name="team" options={{ title: 'Team', tabBarIcon: icon('people') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('ellipsis-horizontal-circle') }} />
    </Tabs>
  );
}

export default function Layout() {
  return (
    <ReviewCountProvider>
      <ManagementTabs />
    </ReviewCountProvider>
  );
}
