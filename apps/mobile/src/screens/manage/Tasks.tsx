import { useEffect, useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Header } from '../../components/Header';
import { Switch, Text, View } from 'react-native';
import { formatDateShort, istDate, splitTaskText } from '@arna/business-logic';
import { EditTask } from '../../components/EditTask';
import { FollowUpPanel } from '../../components/FollowUpPanel';
import { TaskChat } from '../../components/TaskChat';
import { ASSIGNED_ITEM_KIND_LABEL, ASSIGNED_ITEM_STATUS_LABEL, isItemActive, isItemUnfinished, type AssignedItem, type AssignedItemKind } from '@arna/validation';
import { Badge, Button, Card, Chip, ChipRow, Empty, ErrorBanner, Field, Loading, Page, Segmented, Shortcuts, Title, colors } from '../../components/ui';
import { SubtaskEditor, SubtaskList } from '../../components/Subtasks';
import { DateField } from '../../components/DateField';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

const PAGE = 20;

const HELP: Record<AssignedItemKind, string> = {
  task: 'A one-time job. If not finished when they check out on the day it is due, you are told.',
  follow_up: 'Something to chase and report back on. Same rule as a task.',
  info: 'Something to read. The person taps "Got it". Never blocks check-out.',
};
function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const STATUS_TONE = { open: 'warn', accepted: 'info', in_progress: 'info', submitted: 'warn', changes_requested: 'bad', done: 'ok', cancelled: 'neutral' } as const;

/** Management on the phone: give a task, follow-up or information to people, and see who has what. */
function tabFor(x: AssignedItem): 'approve' | 'open' | 'done' {
  if (x.status === 'submitted') return 'approve';
  return isItemActive(x.status) ? 'open' : 'done';
}

export default function Tasks() {
  const { assigned, checklists, employees } = useServices();
  const router = useRouter();
  const params = useLocalSearchParams<{ item?: string; tab?: string }>();
  const startTab = (['give', 'approve', 'open', 'done'] as const).find((t) => t === params.tab) ?? 'give';
  const [tab, setTab] = useState<'give' | 'approve' | 'open' | 'done'>(startTab);
  useEffect(() => { if (params.tab === 'give' || params.tab === 'approve' || params.tab === 'open' || params.tab === 'done') setTab(params.tab); }, [params.tab]);
  const { data, error, loading, reload } = useAsync(async () => {
    const [items, people, asked] = await Promise.all([assigned.list(), employees.list(), checklists.listOwnTaskRequests({ status: 'pending' })]);
    return { items, fromStaff: asked.length, staff: people.filter((p) => p.role === 'employee' && p.isActive) };
  });
  useReloadOnFocus(reload);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [tab]);

  const [kind, setKind] = useState<AssignedItemKind>('task');
  // one box: typed, or spoken with the keyboard's microphone (Wispr Flow works the same way); the first sentence is the title
  const [text, setText] = useState('');
  const { title, details } = splitTaskText(text);
  const [due, setDue] = useState('');
  const [steps, setSteps] = useState<string[]>([]);
  const [priority, setPriority] = useState<'normal' | 'high'>('normal');
  const [approval, setApproval] = useState(false);
  const [changesFor, setChangesFor] = useState<string | null>(null);
  const [changesNote, setChangesNote] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [followId, setFollowId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(params.item ?? null);
  useEffect(() => { if (params.item) setChatId(params.item); }, [params.item]);

  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  async function send() {
    setBusy(true); setFail(null); setSent(null);
    try {
      const made = await assigned.create({ kind, title, details, assigneeIds: chosen, dueDate: due || null, isRequired: kind !== 'info', priority, requiresApproval: kind !== 'info' && approval, steps: kind === 'info' ? [] : steps });
      setSent(`${ASSIGNED_ITEM_KIND_LABEL[kind]} sent to ${made.length} ${made.length === 1 ? 'person' : 'people'}. They have been notified.`);
      setText(''); setSteps([]); setDue(''); setChosen([]); setPriority('normal'); setApproval(false);
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }
  async function cancel(x: AssignedItem) {
    setBusy(true); setFail(null);
    try { await assigned.cancel(x.id); setConfirm(null); await reload({ silent: true }); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  async function decide(x: AssignedItem, approve: boolean, note: string | null) {
    setBusy(true); setFail(null);
    try { await assigned.decide({ id: x.id, approve, note }); setChangesFor(null); setChangesNote(''); await reload({ silent: true }); }
    catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  // a tapped notification lands on the tab that holds that task, once per tap
  const shown = useRef<string | null>(null);
  useEffect(() => { if (params.item) { shown.current = null; void reload({ silent: true }); } }, [params.item]);
  useEffect(() => {
    const x = data?.items.find((i) => i.id === params.item);
    if (!x || shown.current === x.id) return;
    shown.current = x.id;
    setTab(tabFor(x));
  }, [data, params.item]);

  const today = istDate();
  const waiting = data?.items.filter((x) => x.status === 'submitted') ?? [];
  const open = (data?.items.filter((x) => isItemActive(x.status)) ?? []).sort((a, b) =>
    Number(b.dueDate !== null && b.dueDate < today) - Number(a.dueDate !== null && a.dueDate < today) || Number(b.priority === 'high') - Number(a.priority === 'high'));
  const done = data?.items.filter((x) => x.status === 'done') ?? [];
  const picked = tab === 'approve' ? waiting : tab === 'open' ? open : done;
  const list = params.item ? [...picked].sort((a, b) => Number(b.id === params.item) - Number(a.id === params.item)) : picked;

  return (
    <Page header={<Header />}>
      <Title>Tasks</Title>
      <Shortcuts items={[
        { label: 'Checklists', icon: 'list-outline', onPress: () => router.push('/work/checklists') },
        { label: 'From staff', icon: 'add-circle-outline', count: data?.fromStaff, onPress: () => router.push('/work/own-tasks') },
        { label: 'Work report', icon: 'bar-chart-outline', onPress: () => router.push('/work/reports') },
      ]} />
      <Segmented value={tab} onChange={setTab} options={[{ value: 'give', label: 'Give' }, { value: 'approve', label: `Approve (${waiting.length})` }, { value: 'open', label: `Open (${open.length})` }, { value: 'done', label: `Done (${done.length})` }]} />
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}

      {tab === 'give' && data ? (
        <Card>
          <Segmented value={kind} onChange={(k) => { setKind(k); setSent(null); }} options={[{ value: 'task', label: 'Task' }, { value: 'follow_up', label: 'Follow-up' }, { value: 'info', label: 'Information' }]} />
          <Text style={{ color: colors.muted, marginBottom: 10 }}>{HELP[kind]}</Text>
          <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>Who? ({chosen.length} chosen)</Text>
          <ChipRow>
            <Chip label="Everyone" selected={chosen.length === data.staff.length && data.staff.length > 0} onPress={() => setChosen(data.staff.map((p) => p.id))} />
            <Chip label="Nobody" selected={chosen.length === 0} onPress={() => setChosen([])} />
          </ChipRow>
          {data.staff.length === 0 ? <Text style={{ color: colors.muted }}>No active employees yet.</Text> : null}
          {/* one tap per person: quicker than a long list of switches */}
          <ChipRow>
            {data.staff.map((p) => (
              <Chip key={p.id} label={p.fullName} selected={chosen.includes(p.id)} onPress={() => toggle(p.id)} />
            ))}
          </ChipRow>
          <Field label="What needs doing?" value={text} onChangeText={(t) => { setText(t); setSent(null); }} maxLength={1000} multiline
            hint="Type it, or tap the microphone on your keyboard (or use Wispr Flow) and say it. The first sentence becomes the title." />
          {title ? <Text style={{ color: colors.muted, marginTop: -6, marginBottom: 10 }}>Title: {title}</Text> : null}
          {kind !== 'info' ? <SubtaskEditor value={steps} onChange={setSteps} /> : null}
          <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>Deadline (optional)</Text>
          <ChipRow>
            {([['Today', 0], ['Tomorrow', 1], ['In 3 days', 3], ['In a week', 7]] as const).map(([label, n]) => {
              const d = addDays(today, n);
              return <Chip key={label} label={label} selected={due === d} onPress={() => setDue(due === d ? '' : d)} />;
            })}
          </ChipRow>
          <DateField label="Or pick a date" value={due} onChange={setDue} min={today} optional hint="If it is not done that day, they can still check out. You are told, and it carries forward." />
          <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>How important?</Text>
          <Segmented value={priority} onChange={setPriority} options={[{ value: 'normal', label: 'Normal' }, { value: 'high', label: 'Urgent' }]} />
          {kind !== 'info' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <Text style={{ color: colors.ink, flex: 1 }}>Needs my approval when done</Text>
              <Switch value={approval} onValueChange={setApproval} accessibilityLabel="Needs approval when done" />
            </View>
          ) : null}
          {sent ? <Text accessibilityLiveRegion="polite" style={{ color: colors.onOkBg, backgroundColor: colors.okBg, padding: 10, borderRadius: 10, marginTop: 8 }}>{sent}</Text> : null}
          <View style={{ height: 8 }} />
          <Button title={chosen.length > 1 ? `Send to ${chosen.length} people` : 'Send'} busy={busy} disabled={title.trim().length === 0 || chosen.length === 0} onPress={() => void send()} />
        </Card>
      ) : null}

      {tab !== 'give' && data && list.length === 0 ? <Empty title={tab === 'approve' ? 'Nothing to approve' : tab === 'open' ? 'Nothing open' : 'Nothing finished yet'} hint={tab === 'open' ? 'Everything given out has been dealt with.' : undefined} /> : null}
      {tab !== 'give' ? list.slice(0, limit).map((x) => {
        const overdue = isItemActive(x.status) && x.dueDate !== null && x.dueDate < today;
        const unfinished = isItemUnfinished(x.status);
        return (
          <Card key={x.id}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
              <Badge text={ASSIGNED_ITEM_KIND_LABEL[x.kind]} tone="neutral" icon={null} />
              <Badge text={x.status === 'done' && x.kind === 'info' ? 'Read' : ASSIGNED_ITEM_STATUS_LABEL[x.status]} tone={STATUS_TONE[x.status]} icon={null} />
              {x.isRequired && unfinished ? <Badge text="Required" tone="bad" icon={null} /> : null}
              {x.priority === 'high' && unfinished ? <Badge text="Urgent" tone="bad" icon={null} /> : null}
              {overdue ? <Badge text="Overdue" tone="bad" icon={null} /> : null}
            </View>
            <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 16 }}>{x.title}</Text>
            <Text style={{ color: colors.muted }}>For {x.sourceWorkplaceId && x.status === 'open' ? 'the office people' : (x.assigneeName ?? 'employee')}{x.dueDate ? ` · due ${formatDateShort(x.dueDate)}` : ''}{x.sourceWorkplaceId ? ` · site request from ${x.assignedByName ?? 'staff'}` : ''}{x.assignedById === x.assigneeId ? ' · added by them' : ''}</Text>
            {x.details ? <Text style={{ color: colors.muted, fontSize: 12 }}>{x.details}</Text> : null}
            <SubtaskList steps={x.steps ?? []} done={x.stepsDone} />
            {(x.status === 'done' || x.status === 'submitted') && x.completedNote ? <Text style={{ color: colors.ink, marginTop: 4 }}>“{x.completedNote}”</Text> : null}
            {x.status === 'changes_requested' && x.decisionNote ? <Text style={{ color: colors.danger, marginTop: 4 }}>Changes asked: “{x.decisionNote}”</Text> : null}
            {x.status === 'submitted' ? (
              changesFor === x.id ? (
                <View style={{ marginTop: 8 }}>
                  <Field label="What needs to change?" value={changesNote} onChangeText={setChangesNote} maxLength={500} multiline />
                  <Button title="Send back" busy={busy} disabled={changesNote.trim().length === 0} onPress={() => void decide(x, false, changesNote)} />
                  <Button title="Never mind" variant="ghost" onPress={() => setChangesFor(null)} />
                </View>
              ) : (
                <View style={{ marginTop: 8 }}>
                  <Button title="Approve" icon="checkmark-done" busy={busy} onPress={() => void decide(x, true, null)} />
                  <Button title="Ask for changes" variant="secondary" onPress={() => { setChangesFor(x.id); setChangesNote(''); }} />
                </View>
              )
            ) : null}
            {!x.sourceWorkplaceId && isItemActive(x.status) && x.status !== 'submitted' ? (
              editId === x.id
                ? <EditTask item={x} onDone={(saved) => { setEditId(null); if (saved) void reload({ silent: true }); }} />
                : <View style={{ marginTop: 8 }}><Button title="Edit" icon="create-outline" variant="secondary" onPress={() => setEditId(x.id)} /></View>
            ) : null}
            {x.kind !== 'info' && isItemActive(x.status) ? (
              <View style={{ marginTop: 8 }}><Button title="Mark done myself" variant="secondary" busy={busy} onPress={() => void decide(x, true, 'Marked done by management')} /></View>
            ) : null}
            <View style={{ marginTop: 8 }}>
              <Button title={chatId === x.id ? 'Hide chat and photos' : 'Chat and photos'} icon="chatbubble-outline" variant="ghost" onPress={() => setChatId(chatId === x.id ? null : x.id)} />
            </View>
            <View style={{ marginTop: 4 }}>
              <Button title={followId === x.id ? 'Hide follow-up' : 'Follow-up and reminders'} icon="alarm-outline" variant="ghost" onPress={() => setFollowId(followId === x.id ? null : x.id)} />
            </View>
            {followId === x.id ? <FollowUpPanel item={x} onChanged={() => void reload({ silent: true })} /> : null}
            {chatId === x.id ? <TaskChat itemId={x.id} open={x.status !== 'cancelled'} /> : null}
            {unfinished ? (
              confirm === x.id ? (
                <View style={{ marginTop: 8 }}>
                  <Text style={{ color: colors.ink, marginBottom: 6 }}>Take this back from {x.assigneeName ?? 'them'}?</Text>
                   <Button title="Yes, close it" variant="danger" busy={busy} onPress={() => void cancel(x)} />
                  <Button title="No" variant="ghost" onPress={() => setConfirm(null)} />
                </View>
              ) : <View style={{ marginTop: 8 }}> <Button title="Close this task" variant="secondary" onPress={() => setConfirm(x.id)} /></View>
            ) : null}
          </Card>
        );
      }) : null}
      {tab !== 'give' && list.length > limit ? <Button title={`Show more (${list.length - limit} left)`} variant="secondary" onPress={() => setLimit((n) => n + PAGE)} /> : null}
    </Page>
  );
}
