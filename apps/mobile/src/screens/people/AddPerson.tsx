import { DateField } from '../../components/DateField';
import { NewShift } from '../../components/NewShift';
import { NewWorkplace } from '../../components/NewWorkplace';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { WEEKDAY_DISPLAY_ORDER, WEEKDAY_NAMES, istDate } from '@arna/business-logic';
import { onboardEmployee } from '@arna/services';
import { SCHEDULE_MODES, SCHEDULE_MODE_LABEL, type ScheduleMode } from '@arna/validation';
import { Button, Card, Chip, ChipRow, ErrorBanner, Field, Page, PhoneField, SectionTitle, Title, colors, mono } from '../../components/ui';
import { DepartmentPicker } from '../../components/DepartmentPicker';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync } from '../../useAsync';
import { useSession } from '../../session';

/** One flow: account, work details, department and workplaces. The temporary password is shown once at the end. */
export default function AddPerson() {
  const services = useServices();
  const router = useRouter();
  const places = useAsync(() => services.workplaces.list());
  const shifts = useAsync(() => services.schedules.listShifts());

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'employee' | 'super_user'>('employee');
  const isAdmin = useSession().session?.role === 'admin';
  const [jobTitle, setJobTitle] = useState('');
  const [department, setDepartment] = useState('');
  const [joinedOn, setJoinedOn] = useState('');
  const [email, setEmail] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
  const [shiftId, setShiftId] = useState('');
  const [mode, setMode] = useState<ScheduleMode>('fixed');
  const [tasks, setTasks] = useState<string[]>([]);
  const [task, setTask] = useState('');
  const [newPlace, setNewPlace] = useState(false);
  const [newShift, setNewShift] = useState(false);
  const pick = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const shiftList = shifts.data ?? [];
  const chosenShift = shiftId || shiftList[0]?.id || '';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; name: string; phone: string; password: string; code: string; from: string; warnings: string[] } | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await onboardEmployee(services, {
        fullName, phone, role, jobTitle, department, joinedOn, email,
        workplaceIds: role === 'employee' ? picked : [],
        scheduleMode: role === 'employee' ? mode : 'fixed',
        weekly: role === 'employee' && mode === 'fixed' && chosenShift ? days.map((weekday) => ({ weekday, shiftId: chosenShift })) : [],
        tasks: role === 'employee' ? [...tasks, task] : [],
      });
      setDone({ id: r.profile.id, name: r.profile.fullName, phone: r.profile.phone, password: r.temporaryPassword, code: r.details?.employeeCode ?? '', from: r.effectiveFrom, warnings: r.warnings });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Page>
        <Title>Account created</Title>
        <Card tone="primary">
          <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 16 }}>{done.name}</Text>
          <Text style={{ color: colors.muted, marginTop: 4 }}>Phone {done.phone}{done.code ? ` · ID ${done.code}` : ''}</Text>
          <Text style={{ color: colors.muted, marginTop: 8 }}>Temporary password (shown once):</Text>
          <Text selectable style={{ fontFamily: mono, fontSize: 22, color: colors.ink, marginTop: 4 }}>{done.password}</Text>
          <Text style={{ color: colors.muted, marginTop: 8 }}>Work days start on {done.from}; tasks show from today. Share it privately. They must change it at first sign-in.</Text>
        </Card>
        {done.warnings.map((w) => <ErrorBanner key={w} message={`${w}. Open the person to fix it.`} />)}
        <Button title="Open their page" onPress={() => router.replace({ pathname: '/more/person', params: { id: done.id } })} />
        <Button title="Done" variant="secondary" onPress={() => router.back()} />
      </Page>
    );
  }

  return (
    <Page>
      <Title>Add person</Title>
      <ErrorBanner message={error} />
      <Field label="Full name" value={fullName} onChangeText={setFullName} autoCapitalize="words" />
      <PhoneField value={phone} onChange={setPhone} hint="10-digit Indian mobile number; +91 is added for you" />
      {isAdmin && (
        <View style={{ marginBottom: 12 }}>
          <Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 6 }}>Role</Text>
          <ChipRow>
            <Chip label="Employee" selected={role === 'employee'} onPress={() => setRole('employee')} />
            <Chip label="Super User" selected={role === 'super_user'} onPress={() => setRole('super_user')} />
          </ChipRow>
          <Text style={{ color: colors.muted, fontSize: 12 }}>There is one Admin. Super Users have the same access.</Text>
        </View>
      )}
      <SectionTitle>Work details (optional)</SectionTitle>
      <Field label="Job title" value={jobTitle} onChangeText={setJobTitle} maxLength={80} />
      <DepartmentPicker value={department} onChange={setDepartment} />
      <Text style={{ color: colors.muted, marginBottom: 8 }}>Employee ID is assigned automatically.</Text>
      <Field label="Email (optional)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" hint="Used if they forget their password" />
      <DateField label="Date of joining" optional value={joinedOn} onChange={setJoinedOn} max={istDate()} />
      {role === 'employee' ? (
        <>
          <SectionTitle>Workplaces</SectionTitle>
          <ChipRow>
            {(places.data ?? []).filter((w) => w.isActive).map((w) => (
              <Chip key={w.id} label={w.name} selected={picked.includes(w.id)} onPress={() => setPicked((p) => (p.includes(w.id) ? p.filter((x) => x !== w.id) : [...p, w.id]))} />
            ))}
            <Chip label="+ New workplace" selected={newPlace} onPress={() => setNewPlace((v) => !v)} />
          </ChipRow>
          {newPlace ? <NewWorkplace onCancel={() => setNewPlace(false)} onCreated={(w) => { setNewPlace(false); setPicked((p) => [...p, w.id]); void places.reload({ silent: true }); }} /> : null}
        </>
      ) : null}
      {role === 'employee' ? (
        <>
          <SectionTitle>How they work</SectionTitle>
          <ChipRow>
            {SCHEDULE_MODES.map((m) => <Chip key={m} label={SCHEDULE_MODE_LABEL[m]} selected={mode === m} onPress={() => setMode(m)} />)}
          </ChipRow>
          <Text style={{ color: colors.muted, marginBottom: 8 }}>
            {mode === 'fixed' ? 'Follows a shift on set days. Arna checks they arrive on time and are on track.' : 'No schedule: they check in and out when they work, such as managers and reservations. Arna records the hours. They are never marked late or absent.'}
          </Text>
        </>
      ) : null}
      {role === 'employee' && mode === 'fixed' ? (
        <>
          <SectionTitle>Work days</SectionTitle>
          <ChipRow>
            {WEEKDAY_DISPLAY_ORDER.map((d) => <Chip key={d} label={WEEKDAY_NAMES[d]!.slice(0, 3)} selected={days.includes(d)} onPress={() => setDays(pick(days, d))} />)}
          </ChipRow>
          <ChipRow>
            {shiftList.map((s) => <Chip key={s.id} label={`${s.name} ${s.startTime}-${s.endTime}`} selected={chosenShift === s.id} onPress={() => setShiftId(s.id)} />)}
            <Chip label="+ New shift" selected={newShift} onPress={() => setNewShift((v) => !v)} />
          </ChipRow>
          {newShift ? <NewShift onCancel={() => setNewShift(false)} onCreated={(sh) => { setNewShift(false); setShiftId(sh.id); void shifts.reload({ silent: true }); }} /> : null}
          <Text style={{ color: colors.muted, marginBottom: 8 }}>Starts tomorrow.</Text>
        </>
      ) : null}
      {role === 'employee' ? (
        <>
          <SectionTitle>Their daily tasks</SectionTitle>
          {tasks.map((t, n) => (
            <View key={`${n}-${t}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40, gap: 8 }}>
              <Text style={{ color: colors.ink, flex: 1 }}>{t}</Text>
              <Text accessibilityRole="button" accessibilityLabel={`Remove ${t}`} onPress={() => setTasks(tasks.filter((_, x) => x !== n))} style={{ color: colors.accent, textDecorationLine: 'underline', padding: 8 }}>Remove</Text>
            </View>
          ))}
          <Field label="Task" value={task} onChangeText={setTask} maxLength={120} />
          <Button title="Add to list" variant="secondary" disabled={!task.trim()} onPress={() => { setTasks([...tasks, task.trim()]); setTask(''); }} />
          <Text style={{ color: colors.muted, marginBottom: 8 }}>Only this person gets these. Change them any time on their page.</Text>
        </>
      ) : null}
      <Button title="Create account" icon="person-add-outline" onPress={() => void submit()} busy={busy} disabled={!fullName.trim() || !phone.trim()} />
    </Page>
  );
}
