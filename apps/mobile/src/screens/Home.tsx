import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { mobileTabsFor, type MobileTab } from '@arna/shared';
import { Screen, colors } from '../components/ui';
import { useSession } from '../session';
import Employees from './Employees';
import Profile from './Profile';
import Today from './Today';
import Workplaces from './Workplaces';

const LABELS: Record<MobileTab, string> = { today: 'Today', employees: 'Employees', workplaces: 'Workplaces', profile: 'Profile' };

function renderTab(tab: MobileTab) {
  switch (tab) {
    case 'employees':
      return <Employees />;
    case 'today':
      return <Today />;
    case 'workplaces':
      return <Workplaces />;
    case 'profile':
      return <Profile />;
  }
}

/** Role-based tabs. Which tabs exist comes from shared `mobileTabsFor`, so it is unit tested. */
export default function Home() {
  const { session } = useSession();
  const tabs = mobileTabsFor(session!.role);
  const [tab, setTab] = useState<MobileTab>(tabs[0]!);

  return (
    <Screen>
      <View style={{ flex: 1 }}>
        {renderTab(tab)}
      </View>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: colors.line, backgroundColor: '#fff' }}>
        {tabs.map((t) => (
          <Pressable key={t} accessibilityRole="tab" accessibilityState={{ selected: t === tab }} onPress={() => setTab(t)}
            style={{ flex: 1, paddingVertical: 14, alignItems: 'center' }}>
            <Text style={{ fontWeight: t === tab ? '700' : '400', color: t === tab ? colors.ink : colors.muted }}>{LABELS[t]}</Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
