import { useState } from 'react';
import { Text } from 'react-native';
import type { AppRole } from '@arna/shared';
import type { Profile } from '@arna/validation';
import { Button, Chip, ChipRow, ErrorBanner, Field, SectionTitle, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

/** Name, mobile number and role, for the Admin. */
export function AccountForm({ person, onSaved }: Readonly<{ person: Profile; onSaved: () => unknown }>) {
  const { employees } = useServices();
  const [fullName, setName] = useState(person.fullName);
  const [phone, setPhone] = useState(person.phone);
  const [role, setRole] = useState<AppRole>(person.role);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function save() {
    setBusy(true);
    setFail(null);
    setSaved(false);
    try {
      const p = await employees.updateAccount(person.id, { fullName, phone, role });
      setName(p.fullName);
      setPhone(p.phone);
      setSaved(true);
      await onSaved();
    } catch (e) {
      setFail(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SectionTitle>Name, number and role</SectionTitle>
      <ErrorBanner message={fail} />
      <Field label="Name" value={fullName} onChangeText={setName} maxLength={120} />
      <Field label="Mobile number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" hint="The password stays the same" />
      {person.role === 'admin' ? null : (
        <ChipRow>
          <Chip label="Employee" selected={role === 'employee'} onPress={() => setRole('employee')} />
          <Chip label="Super User" selected={role === 'super_user'} onPress={() => setRole('super_user')} />
        </ChipRow>
      )}
      <Button title="Save account" busy={busy} disabled={!fullName.trim()} onPress={() => void save()} />
      {saved ? <Text style={{ color: colors.ok, fontWeight: '600', marginVertical: 6 }}>✓ Saved</Text> : null}
    </>
  );
}
