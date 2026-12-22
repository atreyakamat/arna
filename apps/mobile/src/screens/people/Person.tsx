import { DateField } from '../../components/DateField';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { WEEKDAY_DISPLAY_ORDER, WEEKDAY_NAMES, addDays, istDate } from '@arna/business-logic';
import { canManageAccount, canManageLogin, isManagement } from '@arna/shared';
import { EMPLOYMENT_STATUSES, EMPLOYMENT_STATUS_LABEL, SCHEDULE_MODES, SCHEDULE_MODE_LABEL, type EmployeeDetails } from '@arna/validation';
import { Badge, Button, Card, Chip, ChipRow, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors, mono } from '../../components/ui';
import { DepartmentPicker } from '../../components/DepartmentPicker';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useSession } from '../../session';
import { useAsync, useReloadOnFocus } from '../../useAsync';

const ROLE = { admin: 'Admin', super_user: 'Super User', employee: 'Employee' } as const;
type Form = { employeeCode: string; jobTitle: string; department: string; joinedOn: string; employmentStatus: EmployeeDetails['employmentStatus']; scheduleMode: NonNullable<EmployeeDetails['scheduleMode']>; contactEmail: string };
const toForm = (d: EmployeeDetails): Form => ({ employeeCode: d.employeeCode ?? '', jobTitle: d.jobTitle ?? '', department: d.department ?? '', joinedOn: d.joinedOn ?? '', employmentStatus: d.employmentStatus, scheduleMode: d.scheduleMode ?? 'fixed', contactEmail: d.contactEmail ?? '' });

/** Everything about one person, editable on the phone: details, department, workplaces, work days, account. */
export default function Person() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const services = useServices();
  const router = useRouter();
  const { session } = useSession();
  const { data, error, loading, reload } = useAsync(async () => {
    const [profile, details, mine, all, shifts, weekly, items, assigned] = await Promise.all([
      services.employees.get(id), services.employees.getDetails(id), services.workplaces.listForEmployee(id), services.workplaces.list(),
      services.schedules.listShifts(), services.schedules.listWeekly(id), services.checklists.listItems(), services.checklists.listAssignments(),
    ]);
    return { profile, details, mine: mine.map((w) => w.id), all, shifts, weekly: weekly.filter((r) => r.validTo === null), items: items.filter((i) => i.status === 'active'), duties: assigned.filter((a) => a.employeeId === id).map((a) => a.itemId) };
  }, [id]);
  useReloadOnFocus(reload);

  const [form, setForm] = useState<Form | null>(null);
  const [days, setDays] = useState<Record<number, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [temp, setTemp] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Where the last result belongs, so "Saved" or an error shows right under the button that was pressed. */
  const [where, setWhere] = useState<string | null>(null);

  // load the form once per person; later background refreshes must not overwrite what is being typed
  const [loadedFor, setLoadedFor] = useState('');
  useEffect(() => {
    if (data && loadedFor !== id) {
      setForm(toForm(data.details));
      setDays(Object.fromEntries(data.weekly.map((r) => [r.weekday, r.shiftId])));
      setLoadedFor(id);
    }
  }, [data, id, loadedFor]);

  const run = async (what: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(what); setProblem(null); setNote(null); setWhere(what);
    try { await fn(); setNote(ok); await reload({ silent: true }); } catch (e) { setProblem(errorMessage(e)); } finally { setBusy(null); }
  };

  if (!data || !form) return <Page>{error ? <ErrorBanner message={errorMessage(error)} /> : loading ? <Loading /> : null}</Page>;
  const p = data.profile;
  const canEdit = !!session && canManageAccount(session.role, p.role);
  const isSelf = p.id === session?.profileId;
  const set = (k: keyof Form) => (v: string) => setForm({ ...form, [k]: v } as Form);
  /** The result of the last action, placed under its own button (the top of the page may be scrolled out of sight). */
  const result = (...keys: string[]) => (where && keys.includes(where) ? (
    problem ? <Text accessibilityRole="alert" style={{ color: colors.danger, marginVertical: 6 }}>{problem}</Text>
    : note ? <Text accessibilityRole="alert" style={{ color: colors.ok, fontWeight: '600', marginVertical: 6 }}>✓ {note}</Text> : null
  ) : null);

  return (
    <Page>
      <Title>{p.fullName}</Title>
      <Card>
        <Text style={{ color: colors.muted }}>{ROLE[p.role]} · {p.phone}</Text>
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
          <Badge text={p.isActive ? 'Active' : 'Deactivated'} tone={p.isActive ? 'ok' : 'bad'} icon={null} />
          {p.mustChangePassword ? <Badge text="Password not changed yet" tone="warn" icon={null} /> : null}
        </View>
      </Card>

      <SectionTitle>Work details (job, department, email, joining date)</SectionTitle>
      <Field label="Job title" value={form.jobTitle} onChangeText={set('jobTitle')} editable={canEdit} maxLength={80} />
      <DepartmentPicker value={form.department} onChange={set('department')} disabled={!canEdit} />
      <Field label="Employee code" value={form.employeeCode} onChangeText={set('employeeCode')} editable={canEdit} autoCapitalize="characters" maxLength={30} />
      <Field label="Email" value={form.contactEmail} onChangeText={set('contactEmail')} editable={canEdit} keyboardType="email-address" autoCapitalize="none" hint="Used if they forget their password" />
      <DateField label="Date of joining" optional value={form.joinedOn} onChange={set('joinedOn')} max={istDate()} disabled={!canEdit} />
      <ChipRow>
        {EMPLOYMENT_STATUSES.map((s) => <Chip key={s} label={EMPLOYMENT_STATUS_LABEL[s]} selected={form.employmentStatus === s} onPress={() => canEdit && set('employmentStatus')(s)} />)}
      </ChipRow>
      {data?.profile.role === 'employee' ? (
        <>
          <Text style={{ fontWeight: '600', color: colors.ink, marginTop: 8 }}>How they work</Text>
          <ChipRow>
            {SCHEDULE_MODES.map((m) => <Chip key={m} label={SCHEDULE_MODE_LABEL[m]} selected={form.scheduleMode === m} onPress={() => canEdit && set('scheduleMode')(m)} />)}
          </ChipRow>
          <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>Flexible: no schedule, Arna records the hours. Once someone has attendance, only the Admin can change this.</Text>
        </>
      ) : null}
      {canEdit ? <Button title="Save work details" onPress={() => void run('details', () => services.employees.saveDetails(id, form), 'Work details saved')} busy={busy === 'details'} /> : <Text style={{ color: colors.muted }}>Only the Admin can edit the Admin account.</Text>}
      {result('details')}

      {p.role === 'employee' ? (
        <>
          <SectionTitle>Workplaces</SectionTitle>
          <ChipRow>
            {data.all.filter((w) => w.isActive).map((w) => {
              const on = data.mine.includes(w.id);
              return <Chip key={w.id} label={w.name} selected={on} onPress={() => canEdit && void run('wp', () => (on ? services.workplaces.unassign(id, w.id) : services.workplaces.assign(id, w.id)), on ? 'Removed' : 'Assigned')} />;
            })}
          </ChipRow>
          {result('wp')}

          <SectionTitle>Work days</SectionTitle>
          <Text style={{ color: colors.muted, marginBottom: 8 }}>Pick the shift for each day, or Off. Applies from tomorrow.</Text>
          {WEEKDAY_DISPLAY_ORDER.map((wd) => (
            <View key={wd} style={{ marginBottom: 4 }}>
              <Text style={{ fontWeight: '600', color: colors.ink }}>{WEEKDAY_NAMES[wd]}</Text>
              <ChipRow>
                <Chip label="Off" selected={!days[wd]} onPress={() => canEdit && setDays((d) => { const n = { ...d }; delete n[wd]; return n; })} />
                {data.shifts.map((s) => <Chip key={s.id} label={`${s.name} ${s.startTime}-${s.endTime}`} selected={days[wd] === s.id} onPress={() => canEdit && setDays((d) => ({ ...d, [wd]: s.id }))} />)}
              </ChipRow>
            </View>
          ))}
          {data.shifts.length === 0 ? <Text style={{ color: colors.muted }}>No shifts yet. Create one under More, Workplaces and shifts on the web dashboard.</Text> : null}
          {canEdit ? <Button title="Save work days (from tomorrow)" onPress={() => void run('days', () => services.schedules.setWeekly(id, Object.entries(days).map(([w, shiftId]) => ({ weekday: Number(w), shiftId })), addDays(istDate(), 1)), 'Work days saved. They apply from tomorrow')} busy={busy === 'days'} /> : null}
          {result('days')}

          <SectionTitle>Daily duties</SectionTitle>
          <Text style={{ color: colors.muted, marginBottom: 8 }}>Tap to give or take away a duty. Changes made today apply from tomorrow.</Text>
          {data.items.length === 0 ? <Text style={{ color: colors.muted }}>No duties yet. Create them under Checklists.</Text> : (
            <ChipRow>
              {data.items.map((i) => {
                const on = data.duties.includes(i.id);
                return <Chip key={i.id} label={i.title} selected={on} onPress={() => canEdit && void run('duty', () => services.checklists.setAssignment({ itemId: i.id, employeeId: id, assigned: !on }), on ? 'Duty removed' : 'Duty added (from tomorrow)')} />;
              })}
            </ChipRow>
          )}
          {result('duty')}
          <Button title="Manage checklists" variant="secondary" icon="checkbox-outline" onPress={() => router.push('/more/checklists')} />
        </>
      ) : null}

      {canEdit && !isSelf ? (
        <>
          <SectionTitle>Account</SectionTitle>
          {result('pw', 'mfa', 'active')}
          {temp ? (
            <Card tone="primary">
              <Text style={{ color: colors.muted }}>New temporary password (shown once):</Text>
              <Text selectable style={{ fontFamily: mono, fontSize: 22, color: colors.ink, marginTop: 4 }}>{temp}</Text>
            </Card>
          ) : null}
          {p.isActive && session?.role === 'admin' ? <Button title="Reset password" variant="secondary" icon="key-outline" busy={busy === 'pw'} onPress={() => void run('pw', async () => { setTemp((await services.employees.resetPassword(id)).temporaryPassword); }, 'New password created')} /> : null}
          {isManagement(p.role) && session?.role === 'admin' ? <Button title="Reset two-step sign-in" variant="secondary" icon="phone-portrait-outline" busy={busy === 'mfa'} onPress={() => void run('mfa', () => services.employees.resetMfa(id), 'They will set up two-step sign-in again')} /> : null}
          {session && canManageLogin(session.role, p.role) && p.id !== session.profileId ? <Button title={p.isActive ? 'Deactivate' : 'Reactivate'} variant={p.isActive ? 'dangerOutline' : 'primary'} busy={busy === 'active'} onPress={() => void run('active', () => services.employees.setActive(id, !p.isActive), p.isActive ? 'Deactivated' : 'Reactivated')} /> : null}
        </>
      ) : null}
    </Page>
  );
}
