import { useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { type ChecklistAssignment, type ChecklistItem, type ChecklistRecurrence } from '@arna/validation';
import { Badge, Button, Card, Chip, ChipRow, Empty, ErrorBanner, Field, Loading, Title, colors, KeyboardScroll } from '../components/ui';
import { PersonTasks, describeRule } from '../components/PersonTasks';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];


/** One person's own repeat days, time and "required" for an item. "As item" = the item's own setting. Starts tomorrow. */
function PersonSettings({ item, employeeId, name, current, onSaved, onClose }: {
  item: ChecklistItem; employeeId: string; name: string; current: ChecklistAssignment | undefined; onSaved: () => Promise<void>; onClose: () => void;
}) {
  const { checklists } = useServices();
  const [rule, setRule] = useState<ChecklistRecurrence | null>(current?.recurrence ?? null);
  const [time, setTime] = useState(current?.targetTime ?? '');
  const [req, setReq] = useState<'item' | 'required' | 'optional'>(current?.isRequired == null ? 'item' : current.isRequired ? 'required' : 'optional');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const days = rule?.kind === 'weekdays' ? rule.days : [];
  const toggle = (d: number) => setRule({ kind: 'weekdays', days: days.includes(d) ? days.filter((x) => x !== d) : [...days, d] });
  async function save() {
    setBusy(true); setFail(null);
    try {
      await checklists.setAssignmentOptions({ itemId: item.id, employeeId, recurrence: rule, targetTime: time.trim() || null, isRequired: req === 'item' ? null : req === 'required' });
      await onSaved();
      onClose();
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <View style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginBottom: 8 }}>
      <Text style={{ color: colors.ink, fontWeight: '700', marginBottom: 6 }}>{name}: own settings</Text>
      <ErrorBanner message={fail} />
      <Text style={{ color: colors.muted, marginBottom: 4 }}>Repeats</Text>
      <ChipRow>
        <Chip label={`As item (${describeRule(item.recurrence)})`} selected={rule === null} onPress={() => setRule(null)} />
        <Chip label="Every working day" selected={rule?.kind === 'daily'} onPress={() => setRule({ kind: 'daily' })} />
        <Chip label="Chosen days" selected={rule?.kind === 'weekdays'} onPress={() => setRule({ kind: 'weekdays', days: [1, 2, 3, 4, 5] })} />
      </ChipRow>
      {rule?.kind === 'weekdays' ? (
        <ChipRow>{DAYS.map((d, i) => <Chip key={d} label={d} selected={days.includes(i)} onPress={() => toggle(i)} />)}</ChipRow>
      ) : null}
      <Field label="Time (optional, 24-hour like 09:30)" hint={item.targetTime ? `Empty = ${item.targetTime}` : 'Empty = none'} value={time} onChangeText={setTime} maxLength={5} keyboardType="numbers-and-punctuation" />
      <Text style={{ color: colors.muted, marginBottom: 4 }}>Required? Managers are told when a required task is left at check-out.</Text>
      <ChipRow>
        <Chip label={`As item (${item.isRequired ? 'required' : 'optional'})`} selected={req === 'item'} onPress={() => setReq('item')} />
        <Chip label="Required" selected={req === 'required'} onPress={() => setReq('required')} />
        <Chip label="Optional" selected={req === 'optional'} onPress={() => setReq('optional')} />
      </ChipRow>
      <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 6 }}>Starts tomorrow. Today's list stays as it is.</Text>
      <Button title="Save" busy={busy} disabled={rule?.kind === 'weekdays' && days.length === 0} onPress={() => void save()} />
      <Button title="Close" variant="ghost" onPress={onClose} />
    </View>
  );
}

/** Management on the phone: pick a person and work on their checklist. Shared duties are kept separately. */
export default function ChecklistSetup() {
  const { checklists, employees } = useServices();
  const [showShared, setShowShared] = useState(false);
  const people = useAsync(async () => (await employees.list()).filter((p) => p.role === 'employee' && p.isActive));
  // shared duties are the rarely used part: everybody's lists are only loaded once it is opened
  const shared = useAsync(async () => {
    if (!showShared) return null;
    const [items, assignments] = await Promise.all([checklists.listItems(), checklists.listAssignments()]);
    return { items: items.filter((i) => !i.ownerId), assignments };
  }, [showShared]);
  const data = people.data ? { staff: people.data, items: shared.data?.items ?? [], assignments: shared.data?.assignments ?? [] } : null;
  const error = people.error ?? shared.error;
  const loading = people.loading || shared.loading;
  const reload = shared.reload;
  const [search, setSearch] = useState('');
  const [title, setTitle] = useState('');
  const [required, setRequired] = useState(true);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [tuning, setTuning] = useState<string | null>(null); // `${itemId}|${employeeId}`
  const [person, setPerson] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setFail(null);
    try { await fn(); await reload(); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }
  const add = () => run(async () => {
    await checklists.saveItem({ title, recurrence: { kind: 'daily' }, isRequired: required } as never);
    setTitle('');
  });
  const describe = describeRule;
  const copy = () => run(async () => {
    const n = await checklists.copyAssignments({ fromEmployeeId: from!, toEmployeeId: to! });
    setCopied(n === 0 ? 'Nothing to add: they already have these duties.' : `${n} ${n === 1 ? 'duty' : 'duties'} added, from tomorrow.`);
  });

  return (
    <KeyboardScroll contentContainerStyle={{ padding: 20 }}>
      <Title>Checklists</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {!people.data && people.loading ? <Loading /> : null}
      {data && data.staff.length === 0 ? <Empty title="No active employees yet" hint="Add people under Team, then write their tasks here." /> : null}
      {data && data.staff.length > 0 ? (() => {
        const chosen = data.staff.find((p) => p.id === person);
        return (
          <>
            <Text style={{ color: colors.ink, fontWeight: '600', marginBottom: 6 }}>Choose an employee</Text>
            {data.staff.length > 8 ? <Field label="Find by name" value={search} onChangeText={setSearch} autoCorrect={false} /> : null}
            <ChipRow>{data.staff.filter((p) => p.id === chosen?.id || p.fullName.toLowerCase().includes(search.trim().toLowerCase())).map((p) => <Chip key={p.id} label={p.fullName} selected={chosen?.id === p.id} onPress={() => setPerson(p.id)} />)}</ChipRow>
            {chosen ? <PersonTasks key={chosen.id} employeeId={chosen.id} name={chosen.fullName} /> : null}
          </>
        );
      })() : null}
      <Button title={showShared ? 'Hide shared duties' : 'Extra: duties shared by several people'} variant="ghost" onPress={() => setShowShared((v) => !v)} />
      {showShared ? (<>
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>Add a shared daily duty</Text>
        <Field label="What should be done?" value={title} onChangeText={setTitle} maxLength={120} />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <Text style={{ color: colors.ink }}>Required: managers are told if it is left at check-out</Text>
          <Switch value={required} onValueChange={setRequired} accessibilityLabel="Required task" />
        </View>
        <Button title="Add item" disabled={busy || title.trim().length === 0} onPress={() => void add()} />
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Weekly, monthly and weekday rules are set on the web dashboard.</Text>
      </Card>
      {data && data.staff.length > 1 ? (
        <Card>
          <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>Copy duties to a new person</Text>
          <Text style={{ color: colors.muted, marginBottom: 4 }}>Take the duties of</Text>
          <ChipRow>{data.staff.map((p) => <Chip key={p.id} label={p.fullName} selected={from === p.id} onPress={() => { setFrom(p.id); setCopied(null); if (to === p.id) setTo(null); }} />)}</ChipRow>
          <Text style={{ color: colors.muted, marginBottom: 4 }}>and give them to</Text>
          <ChipRow>{data.staff.filter((p) => p.id !== from).map((p) => <Chip key={p.id} label={p.fullName} selected={to === p.id} onPress={() => { setTo(p.id); setCopied(null); }} />)}</ChipRow>
          {copied ? <Text accessibilityLiveRegion="polite" style={{ color: colors.onOkBg, marginBottom: 6 }}>{copied}</Text> : null}
          <Button title="Copy duties" variant="secondary" disabled={busy || !from || !to} onPress={() => void copy()} />
        </Card>
      ) : null}
      {loading && !shared.data ? <Loading /> : null}
      {shared.data && shared.data.items.length === 0 ? <Empty title="No shared duties" hint="Add one above, then choose who does it." /> : null}
      {data?.items.map((i) => (
        <Card key={i.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{i.title}</Text>
            <Badge text={i.isRequired ? 'Required' : 'Optional'} tone={i.isRequired ? 'info' : 'neutral'} icon={null} />
          </View>
          <Text style={{ color: colors.muted, marginBottom: 6 }}>{describe(i.recurrence)}{i.status === 'paused' ? ' · Paused' : i.status === 'inactive' ? ' · Stopped' : ''}</Text>
          {data.staff.map((p) => {
            const a = data.assignments.find((x) => x.itemId === i.id && x.employeeId === p.id);
            const key = `${i.id}|${p.id}`;
            const own = a ? [a.recurrence ? describeRule(a.recurrence) : null, a.targetTime ? `by ${a.targetTime}` : null, a.isRequired == null ? null : a.isRequired ? 'required' : 'optional'].filter(Boolean).join(' · ') : '';
            return (
              <View key={p.id}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.ink }}>{p.fullName}</Text>
                    {own ? <Text style={{ color: colors.accent, fontSize: 12 }}>{own}</Text> : null}
                    {a ? <Text accessibilityRole="button" onPress={() => setTuning(tuning === key ? null : key)} style={{ color: colors.accent, fontSize: 12, textDecorationLine: 'underline', paddingVertical: 4 }}>Own settings</Text> : null}
                  </View>
                  <Switch value={a !== undefined} disabled={busy} accessibilityLabel={`${p.fullName} does ${i.title}`}
                    onValueChange={(v) => void run(() => checklists.setAssignment({ itemId: i.id, employeeId: p.id, assigned: v }))} />
                </View>
                {tuning === key ? <PersonSettings item={i} employeeId={p.id} name={p.fullName} current={a} onSaved={reload} onClose={() => setTuning(null)} /> : null}
              </View>
            );
          })}
        </Card>
      ))}
      </>) : null}
    </KeyboardScroll>
  );
}
