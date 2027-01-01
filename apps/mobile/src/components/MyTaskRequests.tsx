import { Text, View } from 'react-native';
import { describeTaskRule } from '@arna/services';
import type { ChecklistRecurrence } from '@arna/validation';
import { useServices } from '../services';
import { useAsync } from '../useAsync';
import { Badge, Card, Icon, colors } from './ui';

const REASON_SHOWN_MS = 7 * 86_400_000;

/** Tasks this person added that still wait for a manager (0083), as lines of the list they will be on. They cannot be ticked and are not counted. */
export function WaitingTasks({ version, kinds }: Readonly<{ version: number; kinds: readonly ChecklistRecurrence['kind'][] }>) {
  const { checklists } = useServices();
  const { data } = useAsync(() => checklists.listMyOwnTaskRequests(), [version]);
  const waiting = data?.filter((r) => r.status === 'pending' && kinds.includes(r.recurrence.kind)) ?? [];
  return <>{waiting.map((r) => (
    <View key={r.id} accessible accessibilityLabel={`${r.title}, not approved yet`}
      style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, gap: 12, minHeight: 48, borderTopWidth: 1, borderTopColor: colors.line }}>
      <View style={{ width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderStyle: 'dashed', borderColor: colors.outline, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="time-outline" color={colors.muted} size={16} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: colors.muted }}>{r.title}</Text>
        {r.instructions ? <Text style={{ color: colors.muted, fontSize: 12 }}>{r.instructions}</Text> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Badge text="Not approved yet" tone="warn" icon={null} />
          {r.recurrence.kind === 'monthly' ? <Text style={{ color: colors.muted, fontSize: 12 }}>{describeTaskRule(r.recurrence)}</Text> : null}
        </View>
      </View>
    </View>
  ))}</>;
}

/** What a manager said no to in the last week, with the reason. */
export function RefusedTasks({ version, kind }: Readonly<{ version: number; kind: ChecklistRecurrence['kind'] }>) {
  const { checklists } = useServices();
  const { data } = useAsync(() => checklists.listMyOwnTaskRequests(), [version]);
  const refused = data?.filter((r) => r.status === 'rejected' && r.recurrence.kind === kind && r.decidedAt !== null
    && Date.now() - Date.parse(r.decidedAt) < REASON_SHOWN_MS) ?? [];
  if (refused.length === 0) return null;
  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>Not approved</Text>
      {refused.map((r) => (
        <View key={r.id} style={{ paddingVertical: 8 }}>
          <Text style={{ color: colors.ink }}>{r.title}</Text>
          <Text style={{ color: colors.muted, marginTop: 2 }}>“{r.decisionNote}”</Text>
        </View>
      ))}
    </Card>
  );
}
