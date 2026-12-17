import { useState } from 'react';
import { Text } from 'react-native';
import type { AttendanceEvent } from '@arna/validation';
import { addDays, dayLabel, formatDateShort, formatTimeIst, istDate, toIstInstant } from '@arna/business-logic';
import { Button, Card, Chip, ChipRow, ErrorBanner, Field, Segmented, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';

const PICKABLE_DAYS = 14;

/** Ask for a correction to an existing record, or report a missed punch (no record). Manager approves or rejects. */
export function CorrectionForm({ event, onDone, onCancel }: { event?: AttendanceEvent; onDone: () => void; onCancel: () => void }) {
  const { attendance } = useServices();
  const today = istDate();
  const [type, setType] = useState<'check_in' | 'check_out'>(event?.eventType ?? 'check_out');
  const [date, setDate] = useState(event?.istDate ?? today);
  const [time, setTime] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    const when = toIstInstant(date, time.trim());
    if (!when) { setError('Enter the time as HH:MM in 24-hour format, for example 18:30.'); return; }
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
    <Card tone="primary">
      <Text style={{ fontWeight: '700', fontSize: 16, color: colors.ink, marginBottom: 4 }}>
        {event ? 'Fix this time' : 'Forgot to check in or out?'}
      </Text>
      <Text style={{ color: colors.muted, marginBottom: 12 }}>
        {event
          ? `Your ${event.eventType === 'check_in' ? 'check-in' : 'check-out'} on ${formatDateShort(event.istDate)} shows ${formatTimeIst(event.occurredAt)}. Tell us the right time.`
          : 'Tell your manager the time you actually arrived or left. They approve or reject it.'}
      </Text>
      {event ? null : (
        <>
          <Segmented value={type} onChange={setType} options={[{ value: 'check_in', label: 'Check-in' }, { value: 'check_out', label: 'Check-out' }]} />
          <Text style={{ fontWeight: '600', color: colors.ink, marginBottom: 6 }}>Day</Text>
          <ChipRow>
            {Array.from({ length: PICKABLE_DAYS }, (_, i) => addDays(today, -i)).map((d) => (
              <Chip key={d} label={dayLabel(d, today)} selected={d === date} onPress={() => setDate(d)} />
            ))}
          </ChipRow>
        </>
      )}
      <Field label="Correct time (24-hour)" placeholder="18:30" value={time} onChangeText={setTime} autoCapitalize="none" keyboardType="numbers-and-punctuation" maxLength={5} />
      <Field label="Reason" placeholder="For example: phone battery died" value={reason} onChangeText={setReason} multiline maxLength={500} />
      <ErrorBanner message={error} />
      <Button title="Send to manager" icon="send-outline" busy={busy} disabled={reason.trim().length < 3 || time.trim().length < 4} onPress={() => void send()} />
      <Button title="Cancel" variant="ghost" disabled={busy} onPress={onCancel} />
    </Card>
  );
}
