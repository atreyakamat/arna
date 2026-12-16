import { useState } from 'react';
import { Text, View } from 'react-native';
import type { AttendanceEvent } from '@arna/validation';
import { istDate, toIstInstant } from '@arna/business-logic';
import { Button, Card, ErrorBanner, Field, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

/** Ask for a correction to an existing record, or report a missed punch (no record). */
export function CorrectionForm({ event, onDone, onCancel }: { event?: AttendanceEvent; onDone: () => void; onCancel: () => void }) {
  const { attendance } = useServices();
  const [type, setType] = useState<'check_in' | 'check_out'>(event?.eventType ?? 'check_out');
  const [date, setDate] = useState(event?.istDate ?? istDate());
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    const when = toIstInstant(date, time);
    if (!when) { setError('Enter the date as YYYY-MM-DD and the time as HH:MM (24-hour).'); return; }
    setBusy(true);
    setError(null);
    try {
      await attendance.requestCorrection({ attendanceEventId: event?.id ?? null, eventType: type, requestedTime: when, reason });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 6 }}>{event ? 'Request a correction' : 'Report a missed check-in or check-out'}</Text>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
        <Button title="Check-in" variant={type === 'check_in' ? 'primary' : 'secondary'} onPress={() => setType('check_in')} />
        <Button title="Check-out" variant={type === 'check_out' ? 'primary' : 'secondary'} onPress={() => setType('check_out')} />
      </View>
      <Field label="Date (IST)" value={date} onChangeText={setDate} autoCapitalize="none" keyboardType="numbers-and-punctuation" />
      <Field label="Time (24-hour, e.g. 18:30)" value={time} onChangeText={setTime} autoCapitalize="none" keyboardType="numbers-and-punctuation" />
      <Field label="Reason" value={reason} onChangeText={setReason} multiline maxLength={500} />
      <ErrorBanner message={error} />
      <Button title={busy ? 'Sending…' : 'Send request'} disabled={busy || reason.trim().length < 3 || time.length < 4} onPress={() => void send()} />
      <View style={{ height: 8 }} />
      <Button title="Cancel" variant="secondary" disabled={busy} onPress={onCancel} />
    </Card>
  );
}
