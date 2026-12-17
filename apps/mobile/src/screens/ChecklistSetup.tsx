import { useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Management on the phone: see items, who does them, and add a simple daily item. Weekly/monthly rules are set on the web. */
export default function ChecklistSetup() {
  const { checklists, employees } = useServices();
  const { data, error, loading, reload } = useAsync(async () => {
    const [items, assignments, people] = await Promise.all([checklists.listItems(), checklists.listAssignments(), employees.list()]);
    return { items, assignments, staff: people.filter((p) => p.role === 'employee' && p.isActive) };
  });
  const [title, setTitle] = useState('');
  const [required, setRequired] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setFail(null);
    try { await fn(); await reload(); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }
  const add = () => run(async () => {
    await checklists.saveItem({ title, recurrence: { kind: 'daily' }, isRequired: required } as never);
    setTitle('');
  });
  const describe = (r: NonNullable<typeof data>['items'][number]['recurrence']) =>
    r.kind === 'daily' ? 'Every working day' : r.kind === 'weekdays' ? r.days.map((d) => DAYS[d]).join(', ')
      : r.kind === 'weekly' ? `Every ${DAYS[r.day]}` : `Monthly, day ${r.day}`;

  return (
    <ScrollView contentContainerStyle={{ padding: 20 }}>
      <Title>Checklists</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>Add a daily item</Text>
        <Field label="What should be done?" value={title} onChangeText={setTitle} maxLength={120} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <Text style={{ color: colors.ink }}>Must be done before check-out</Text>
          <Switch value={required} onValueChange={setRequired} accessibilityLabel="Required before check-out" />
        </View>
        <Button title="Add item" disabled={busy || title.trim().length === 0} onPress={() => void add()} />
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Weekly, monthly and weekday rules are set on the web dashboard.</Text>
      </Card>
      {loading && !data ? <Loading /> : null}
      {data && data.items.length === 0 ? <Empty title="No checklist items yet" hint="Add one above, then choose who does it." /> : null}
      {data?.items.map((i) => (
        <Card key={i.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{i.title}</Text>
            <Badge text={i.isRequired ? 'Required' : 'Optional'} tone={i.isRequired ? 'info' : 'neutral'} icon={null} />
          </View>
          <Text style={{ color: colors.muted, marginBottom: 6 }}>{describe(i.recurrence)}{i.status === 'paused' ? ' · Paused' : i.status === 'inactive' ? ' · Stopped' : ''}</Text>
          {data.staff.map((p) => {
            const on = data.assignments.some((a) => a.itemId === i.id && a.employeeId === p.id);
            return (
              <View key={p.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
                <Text style={{ color: colors.ink }}>{p.fullName}</Text>
                <Switch value={on} disabled={busy} accessibilityLabel={`${p.fullName} does ${i.title}`}
                  onValueChange={(v) => void run(() => checklists.setAssignment({ itemId: i.id, employeeId: p.id, assigned: v }))} />
              </View>
            );
          })}
        </Card>
      ))}
    </ScrollView>
  );
}
