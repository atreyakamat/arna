import { useState } from 'react';
import { Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Card, Chip, ChipRow, ErrorBanner, Field, Page, SectionTitle, Title, colors, mono } from '../../components/ui';
import { DepartmentPicker } from '../../components/DepartmentPicker';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useSession } from '../../session';
import { useAsync } from '../../useAsync';

/** One flow: account, work details, department and workplaces. The temporary password is shown once at the end. */
export default function AddPerson() {
  const services = useServices();
  const router = useRouter();
  const { session } = useSession();
  const isAdmin = session?.role === 'admin';
  const places = useAsync(() => services.workplaces.list());

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'employee' | 'super_user'>('employee');
  const [jobTitle, setJobTitle] = useState('');
  const [department, setDepartment] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [joinedOn, setJoinedOn] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; name: string; phone: string; password: string; warnings: string[] } | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { profile, temporaryPassword } = await services.employees.provision({ fullName, phone, role });
      const warnings: string[] = [];
      if (jobTitle || department || employeeCode || joinedOn) {
        try { await services.employees.saveDetails(profile.id, { employeeCode, jobTitle, department, joinedOn, employmentStatus: 'working' }); }
        catch (e) { warnings.push(`Work details not saved: ${errorMessage(e)}`); }
      }
      for (const w of picked) {
        try { await services.workplaces.assign(profile.id, w); } catch (e) { warnings.push(`A workplace was not assigned: ${errorMessage(e)}`); }
      }
      setDone({ id: profile.id, name: profile.fullName, phone: profile.phone, password: temporaryPassword, warnings });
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
          <Text style={{ color: colors.muted, marginTop: 4 }}>Phone {done.phone}</Text>
          <Text style={{ color: colors.muted, marginTop: 8 }}>Temporary password (shown once):</Text>
          <Text selectable style={{ fontFamily: mono, fontSize: 22, color: colors.ink, marginTop: 4 }}>{done.password}</Text>
          <Text style={{ color: colors.muted, marginTop: 8 }}>Share it privately. They must change it at first sign-in.</Text>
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
      <Field label="Phone (+91)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" hint="10-digit Indian mobile number" />
      {isAdmin ? (
        <View style={{ marginBottom: 12 }}>
          <Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 6 }}>Role</Text>
          <ChipRow>
            <Chip label="Employee" selected={role === 'employee'} onPress={() => setRole('employee')} />
            <Chip label="Super User" selected={role === 'super_user'} onPress={() => setRole('super_user')} />
          </ChipRow>
          <Text style={{ color: colors.muted, fontSize: 12 }}>There is one Admin. Super Users all have the same access.</Text>
        </View>
      ) : null}
      <SectionTitle>Work details (optional)</SectionTitle>
      <Field label="Job title" value={jobTitle} onChangeText={setJobTitle} maxLength={80} />
      <DepartmentPicker value={department} onChange={setDepartment} />
      <Field label="Employee code" value={employeeCode} onChangeText={setEmployeeCode} autoCapitalize="characters" maxLength={30} hint="Must be unique, e.g. E-001" />
      <Field label="Date of joining" value={joinedOn} onChangeText={setJoinedOn} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" />
      {role === 'employee' && (places.data ?? []).length > 0 ? (
        <>
          <SectionTitle>Workplaces</SectionTitle>
          <ChipRow>
            {(places.data ?? []).filter((w) => w.isActive).map((w) => (
              <Chip key={w.id} label={w.name} selected={picked.includes(w.id)} onPress={() => setPicked((p) => (p.includes(w.id) ? p.filter((x) => x !== w.id) : [...p, w.id]))} />
            ))}
          </ChipRow>
        </>
      ) : null}
      <Button title="Create account" icon="person-add-outline" onPress={() => void submit()} busy={busy} disabled={!fullName.trim() || !phone.trim()} />
    </Page>
  );
}
