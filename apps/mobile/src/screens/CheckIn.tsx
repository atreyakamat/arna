import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { decideGps, formatDuration, istDate, summarizeDay } from '@arna/business-logic';
import { ServiceError } from '@arna/services';
import type { AttendanceEvent, BlockedItem, Workplace } from '@arna/validation';
import { Badge, Button, Card, ErrorBanner, Field, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { acquireFix, type Fix } from '../location';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const OUTCOME_TEXT: Record<AttendanceEvent['verification'], string> = {
  verified: 'Verified at your workplace',
  outside_geofence: 'Recorded as an exception: outside the workplace area',
  unverified_gps_unavailable: 'Recorded as unverified: GPS unavailable',
  permission_denied: 'Recorded as unverified: location permission refused',
  manual_correction: 'Manual correction',
};

interface Pending {
  fix: Fix;
  why: string;
  workplaceId: string;
  eventType: 'check_in' | 'check_out';
  key: string;
  /** Set after the server blocked a check-out because required checklist items are pending. */
  blocked?: BlockedItem[];
}

/** Check in / out with GPS. The server makes the final decision; this screen only gathers the fix and the reason. */
export function CheckIn({ workplaces, onChanged }: { workplaces: Workplace[]; onChanged?: () => void }) {
  const { attendance } = useServices();
  const today = istDate();
  const { data: mine, reload } = useAsync(() => attendance.listMine({ from: today, to: today }));
  const last = mine?.[0]; // newest first
  const summary = mine ? summarizeDay(mine, Date.now()) : null;
  const open = last?.eventType === 'check_in';
  const [workplaceId, setWorkplaceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AttendanceEvent | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const attemptKey = useRef<string | null>(null);

  const eventType = open ? 'check_out' : 'check_in';
  const chosen = open && last?.workplaceId ? last.workplaceId : (workplaceId ?? workplaces[0]?.id ?? null);
  const place = workplaces.find((w) => w.id === chosen);

  async function submit(fix: Fix, why: string | null, wpId: string, type: 'check_in' | 'check_out', key: string, exceptionReason: string | null = null) {
    setBusy(true);
    setError(null);
    try {
      const ev = await attendance.record({
        workplaceId: wpId, eventType: type, gpsState: fix.gpsState, latitude: fix.latitude, longitude: fix.longitude,
        accuracyM: fix.accuracyM, reason: why, exceptionReason, idempotencyKey: key,
      });
      attemptKey.current = null;
      setPending(null);
      setReason('');
      setResult(ev);
      await reload();
      onChanged?.();
    } catch (e) {
      if (e instanceof ServiceError && e.blockedItems.length > 0) {
        // Not an error to retry: ask the employee to finish the items, or check out as an exception with a reason.
        setPending({ fix, why: '', workplaceId: wpId, eventType: type, key, blocked: e.blockedItems });
        setReason('');
      } else {
        setError(errorMessage(e)); // the same key is kept, so tapping again is a safe retry
      }
    } finally {
      setBusy(false);
    }
  }

  async function tap() {
    if (!place) return;
    setBusy(true);
    setError(null);
    setResult(null);
    attemptKey.current ??= newKey();
    const key = attemptKey.current;
    try {
      const fix = await acquireFix();
      const d = decideGps({ ...fix, workplace: place });
      if (d.reasonRequired) {
        const why =
          fix.gpsState === 'denied' ? 'Location permission was refused.'
          : fix.gpsState === 'unavailable' ? 'Your location could not be read.'
          : `You are about ${Math.round(d.distanceM ?? 0)} m from ${place.name} (allowed: ${place.geofenceRadiusM} m).`;
        setPending({ fix, why, workplaceId: place.id, eventType, key });
        setBusy(false);
        return;
      }
      await submit(fix, null, place.id, eventType, key);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  if (workplaces.length === 0) {
    return <Card><Text style={{ color: colors.ink }}>No workplace is assigned to you yet. Ask your manager.</Text></Card>;
  }

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
        <Badge text={open ? 'Checked in' : mine && mine.length > 0 ? 'Checked out' : 'Not checked in'} tone={open ? 'ok' : 'neutral'} />
        {summary && summary.workedMinutes > 0 ? <Text style={{ color: colors.ink, fontWeight: '700' }}>{formatDuration(summary.workedMinutes)} today</Text> : null}
      </View>
      {summary?.firstIn ? (
        <Text style={{ color: colors.muted }}>
          In {new Date(summary.firstIn).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}
          {summary.lastOut && !open ? ` · Out ${new Date(summary.lastOut).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}` : ''}
          {summary.late ? ' · Late' : ''}
        </Text>
      ) : null}
      {!open && workplaces.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 }}>
          {workplaces.map((w) => (
            <Button key={w.id} title={w.name} variant={w.id === chosen ? 'primary' : 'secondary'} onPress={() => setWorkplaceId(w.id)} />
          ))}
        </View>
      ) : (
        <Text style={{ fontWeight: '600', color: colors.ink, marginVertical: 6 }}>{place?.name}</Text>
      )}
      <ErrorBanner message={error} />
      {pending?.blocked ? (
        <View>
          <Text style={{ color: colors.danger, fontWeight: '600', marginBottom: 4 }}>Finish your checklist before checking out:</Text>
          {pending.blocked.map((b) => (
            <Text key={b.id} style={{ color: colors.ink }}>• {b.title}</Text>
          ))}
          <Text style={{ color: colors.ink, marginVertical: 8 }}>If you cannot finish them, check out anyway with a reason. Your manager will see it.</Text>
          <Field label="Reason for leaving early" value={reason} onChangeText={setReason} maxLength={500} multiline />
          <Button
            title="Check out as an exception"
            disabled={busy || reason.trim().length < 3}
            onPress={() => void submit(pending.fix, null, pending.workplaceId, pending.eventType, pending.key, reason.trim())}
          />
          <View style={{ height: 8 }} />
          <Button title="Go back to checklist" variant="secondary" disabled={busy} onPress={() => { setPending(null); attemptKey.current = null; }} />
        </View>
      ) : pending ? (
        <View>
          <Text style={{ color: colors.ink, marginBottom: 8 }}>{pending.why} Add a short reason and we will record it for your manager to review.</Text>
          <Field label="Reason" value={reason} onChangeText={setReason} maxLength={500} multiline />
          <Button
            title="Submit with reason"
            disabled={busy || reason.trim().length < 3}
            onPress={() => void submit(pending.fix, reason.trim(), pending.workplaceId, pending.eventType, pending.key)}
          />
          <View style={{ height: 8 }} />
          <Button title="Cancel" variant="secondary" disabled={busy} onPress={() => { setPending(null); attemptKey.current = null; }} />
        </View>
      ) : (
        <Button large variant={open ? 'danger' : 'success'} title={busy ? 'Getting your location…' : open ? 'Check out' : 'Check in'} disabled={busy} onPress={() => void tap()} />
      )}
      {result ? (
        <View style={{ marginTop: 10 }}>
          <Text style={{ color: result.verification === 'verified' ? colors.ok : colors.danger, fontWeight: '600' }}>{OUTCOME_TEXT[result.verification]}</Text>
          {result.isLate ? <Text style={{ color: colors.danger }}>Marked late for the {result.shiftStart} shift.</Text> : null}
        </View>
      ) : null}
    </Card>
  );
}
