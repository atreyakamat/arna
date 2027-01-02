import { useState } from 'react';
import { Text, View } from 'react-native';
import { Page, Segmented, colors } from '../components/ui';
import { LeaveBody } from './Leave';
import { PayBody } from './Pay';

type Side = 'leave' | 'pay';
const SIDES: { value: Side; label: string }[] = [{ value: 'leave', label: 'Leave' }, { value: 'pay', label: 'Incentives and penalties' }];

/** Employee tab: ask for time off, and see incentives and penalties. */
export default function LeavePay() {
  const [side, setSide] = useState<Side>('leave');
  return (
    <Page header={<View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
      <Text accessibilityRole="header" style={{ fontSize: 28, fontWeight: '800', color: colors.ink, marginBottom: 12 }}>Leave</Text>
      <Segmented value={side} options={SIDES} onChange={setSide} />
    </View>}>
      {side === 'leave' ? <LeaveBody /> : <PayBody />}
    </Page>
  );
}
