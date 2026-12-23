import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { Workplace } from '@arna/validation';
import { Button, ErrorBanner, Segmented, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/** Admin and Super Users: is this place a property or an office, and who receives a property's requests. */
export function PropertySettings({ workplace, onChanged }: { workplace: Workplace; onChanged: () => void }) {
  const { workplaces, requests, employees } = useServices();
  const property = workplace.kind !== 'office';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const { data, error, reload } = useAsync(async () => {
    const [people, managers] = await Promise.all([employees.list(), requests.managers()]);
    return {
      staff: people.filter((p) => p.role === 'employee' && p.isActive),
      tagged: new Set(managers.filter((m) => m.workplaceId === workplace.id).map((m) => m.employeeId)),
    };
  }, [workplace.id]);

  async function run(work: () => Promise<unknown>) {
    setBusy(true); setFail(null);
    try { await work(); await reload({ silent: true }); onChanged(); }
    catch (e) { setFail(errorMessage(e)); }
    finally { setBusy(false); }
  }

  const names = data?.staff.filter((p) => data.tagged.has(p.id)).map((p) => p.fullName) ?? [];
  return (
    <View style={{ marginTop: 8 }}>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      <Segmented value={property ? 'property' : 'office'} options={[{ value: 'property', label: 'Hotel property' }, { value: 'office', label: 'Office' }]}
        onChange={(kind) => { if (!busy) void run(() => workplaces.update(workplace.id, { kind })); }} />
      {property && data ? (
        <>
          <Text style={{ color: colors.muted }}>Requests go to {names.join(', ') || 'nobody yet'}</Text>
          <Button title={open ? 'Close' : 'Choose office people'} variant="ghost" icon="people-outline" onPress={() => setOpen(!open)} />
          {open ? data.staff.map((p) => {
            const on = data.tagged.has(p.id);
            return (
              <Pressable key={p.id} accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: busy }} disabled={busy}
                onPress={() => void run(() => (on ? requests.untag(workplace.id, p.id) : requests.tag(workplace.id, p.id)))}
                style={{ paddingVertical: 10, flexDirection: 'row', gap: 10 }}>
                <Text style={{ color: on ? colors.accent : colors.muted, fontSize: 16 }}>{on ? '☑' : '☐'}</Text>
                <Text style={{ color: colors.ink, fontSize: 16 }}>{p.fullName}</Text>
              </Pressable>
            );
          }) : null}
        </>
      ) : null}
    </View>
  );
}
