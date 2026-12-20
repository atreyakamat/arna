import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  VERIFICATION_LABEL, addMinutesToTime, decideGps, formatDuration, formatTimeIst, istDate, lateExplanation, summarizeDay,
} from '@arna/business-logic';
import { latestTap, ServiceError, type KnownTap } from '@arna/services';
import type { AttendanceEvent, BlockedItem, RecordAttendanceInput, Shift, Workplace } from '@arna/validation';
import { Badge, Button, Card, ErrorBanner, Field, Icon, InfoLine, colors, mono } from '../components/ui';
import { errorMessage } from '../errors';
import { acquireFix, type Fix } from '../location';
import { useOfflineCheckIns } from '../offline';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const OUTCOME_TEXT: Record<AttendanceEvent['verification'], string> = {
  verified: 'Location confirmed at your workplace.',
  outside_geofence: 'Saved and counted. You were outside the work area, so it is flagged and your reason is shared with your manager.',
  unverified_gps_unavailable: 'Saved and counted without location. It is flagged and your reason is shared with your manager.',
  permission_denied: 'Saved and counted without location. It is flagged and your reason is shared with your manager.',
  manual_correction: 'Corrected by your manager.',
};
const OFF_TEXT = { override: 'You have the day off', holiday: 'Holiday', weekly_off: 'Weekly day off' } as const;

interface Pending {
  fix: Fix;
  why: string;
  workplaceId: string;
  eventType: 'check_in' | 'check_out';
  key: string;
  /** Set after the server blocked a check-out because required checklist items are pending. */
  blocked?: BlockedItem[];
}

export interface TodayPlan {
  shift: Shift | null;
  offReason: keyof typeof OFF_TEXT | null;
}

/** Check in / out with GPS. The server makes the final decision; this card only gathers the fix and the reason. */
export function CheckIn({ workplaces, plan, onChanged, refreshKey = 0 }: { workplaces: Workplace[]; plan: TodayPlan; onChanged?: () => void; refreshKey?: number }) {
  const services = useServices();
  const { attendance } = services;
  const today = istDate();
  const { data: mine, error: loadError, reload } = useAsync(() => attendance.listMine({ from: today, to: today }), [refreshKey]);
  const offline = useOfflineCheckIns(() => { void reload(); onChanged?.(); });
  // with no signal, the last records seen today (kept on the phone) still tell whether this person is checked in
  const [known, setKnown] = useState<KnownTap[] | null>(null);
  const { rememberToday, lastKnown } = offline;
  useEffect(() => {
    if (mine) void rememberToday(today, mine);
    else if (loadError) void lastKnown(today).then(setKnown);
  }, [mine, loadError, today, rememberToday, lastKnown]);
  const last = latestTap(mine ?? known, offline.waiting); // a tap waiting to be sent counts as the newest
  const firstIn = mine ? [...mine].reverse().find((e) => e.eventType === 'check_in') : undefined;
  const summary = mine ? summarizeDay(mine, Date.now()) : null;
  const open = last?.eventType === 'check_in';
  const [savedOnPhone, setSavedOnPhone] = useState(false);
  const [workplaceId, setWorkplaceId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AttendanceEvent | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [closing, setClosing] = useState(false);
  const attemptKey = useRef<string | null>(null);

  const eventType = open ? 'check_out' : 'check_in';
  const chosen = open && last?.workplaceId ? last.workplaceId : (workplaceId ?? workplaces[0]?.id ?? null);
  const place = workplaces.find((w) => w.id === chosen);
  const shift = plan.shift;
  const deadline = shift ? addMinutesToTime(shift.startTime, shift.graceMinutes) : null;

  function clearForm() {
    attemptKey.current = null;
    setPending(null);
    setReason('');
    setNote('');
    setClosing(false);
  }

  /** No signal: keep the tap (time and location) on the phone; it is sent with the same key when back online. */
  async function keepOnPhone(input: RecordAttendanceInput) {
    await offline.save({ ...input, capturedAt: new Date().toISOString() });
    clearForm();
    setResult(null);
    setSavedOnPhone(true);
  }

  async function submit(fix: Fix, why: string | null, wpId: string, type: 'check_in' | 'check_out', key: string, exceptionReason: string | null = null) {
    setBusy(true);
    setError(null);
    setSavedOnPhone(false);
    const input: RecordAttendanceInput = {
      workplaceId: wpId, eventType: type, gpsState: fix.gpsState, latitude: fix.latitude, longitude: fix.longitude,
      accuracyM: fix.accuracyM, mocked: fix.mocked, reason: why, exceptionReason, idempotencyKey: key,
      note: type === 'check_out' && note.trim() ? note.trim() : null,
    };
    try {
      // taps saved earlier go first, so the server sees them in the order they happened
      if (offline.waiting.length > 0 && !(await offline.sync())) {
        await keepOnPhone(input);
        return;
      }
      let ev: AttendanceEvent;
      try {
        ev = await attendance.record(input);
      } catch (e) {
        if (e instanceof ServiceError && e.code === 'OFFLINE') {
          await keepOnPhone(input);
          return;
        }
        throw e;
      }
      clearForm();
      setResult(ev);
      void services.notifications.dispatchPush(); // tell management now; best effort, never blocks the employee
      await reload();
      onChanged?.();
    } catch (e) {
      if (e instanceof ServiceError && e.blockedItems.length > 0) {
        // Not an error to retry: ask the employee to finish the items, or check out early with a reason.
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
          fix.gpsState === 'denied' ? 'Location is turned off for this app, so we cannot confirm where you are.'
          : fix.gpsState === 'unavailable' ? 'Your phone could not find your location.'
          : `You are about ${Math.round(d.distanceM ?? 0)} m from ${place.name}. Check-in works within ${place.geofenceRadiusM} m.`;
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
    return (
      <Card>
        <Text style={{ color: colors.ink, fontWeight: '700' }}>No workplace yet</Text>
        <Text style={{ color: colors.muted, marginTop: 4 }}>You can check in once your manager assigns you to a workplace.</Text>
      </Card>
    );
  }

  const status = open ? { text: 'Checked in', tone: 'ok' as const } : last ? { text: 'Checked out', tone: 'info' as const } : { text: 'Not checked in', tone: 'warn' as const };

  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <View>
          <Text style={{ color: colors.muted, fontWeight: '600', fontSize: 13, marginBottom: 6 }}>Attendance</Text>
          <Badge text={status.text} tone={status.tone} icon={open ? 'checkmark-circle' : null} />
        </View>
        {!open && !summary?.firstIn && deadline ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>On time until</Text>
            <Text style={{ fontFamily: mono, fontSize: 18, color: colors.ink, fontWeight: '700' }}>{deadline}</Text>
          </View>
        ) : summary && summary.workedMinutes > 0 ? (
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{open ? 'Working for' : 'Worked today'}</Text>
            <Text style={{ fontFamily: mono, fontSize: 18, color: colors.ink, fontWeight: '700' }}>{formatDuration(summary.workedMinutes)}</Text>
          </View>
        ) : null}
      </View>

      <View style={{ backgroundColor: colors.subtle, borderRadius: 14, padding: 14, marginTop: 14, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
        <Icon name="briefcase-outline" color={colors.accent} size={24} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{shift ? shift.name : plan.offReason ? OFF_TEXT[plan.offReason] : 'No shift today'}</Text>
          <Text style={{ color: colors.muted, marginTop: 2 }}>
            {shift ? `${shift.startTime} – ${shift.endTime}${place ? ` · ${place.name}` : ''}` : 'Working anyway? You can still check in.'}
          </Text>
        </View>
      </View>

      {summary?.firstIn ? (
        <View style={{ marginTop: 12 }}>
          <InfoLine label="Checked in" value={formatTimeIst(summary.firstIn)} />
          {summary.lastOut && !open ? <InfoLine label="Checked out" value={formatTimeIst(summary.lastOut)} /> : null}
          {firstIn?.isLate ? <Text style={{ color: colors.warn, marginTop: 4 }}>Late. {lateExplanation(firstIn.shiftStart, firstIn.graceMinutes)}</Text> : null}
        </View>
      ) : null}

      {!open && !pending && workplaces.length > 1 ? (
        <View style={{ marginTop: 12, gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Workplace">
          {workplaces.map((w) => {
            const on = w.id === chosen;
            return (
              <Pressable key={w.id} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setWorkplaceId(w.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? colors.accent : colors.outline }}>
                <Icon name={on ? 'radio-button-on' : 'radio-button-off'} color={on ? colors.accent : colors.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.ink }}>{w.name}</Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>Check-in area {w.geofenceRadiusM} m</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={{ height: 14 }} />
      <ErrorBanner message={error} />
      {offline.waiting.length > 0 ? (
        <View style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginBottom: 12, gap: 4 }} accessibilityLiveRegion="polite">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="cloud-offline-outline" color={colors.primary} size={20} />
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>
              {savedOnPhone ? 'Saved on your phone' : 'Waiting for signal'}
            </Text>
          </View>
          <Text style={{ color: colors.muted }}>
            No internet right now. Your {offline.waiting.length === 1 ? 'tap is' : `${offline.waiting.length} taps are`} kept with the time and
            location, and sent by itself when you are back online. Your manager sees it marked as sent later.
          </Text>
          {offline.waiting.map((w) => (
            <Text key={w.input.idempotencyKey} style={{ color: colors.ink, fontFamily: mono, fontSize: 12 }}>
              {w.input.eventType === 'check_in' ? 'Check-in' : 'Check-out'} at {formatTimeIst(w.input.capturedAt ?? w.savedAt)}
            </Text>
          ))}
          <Button title="Try sending now" variant="ghost" onPress={() => void offline.sync()} />
        </View>
      ) : null}
      {offline.failed.map((f) => (
        <View key={f.item.input.idempotencyKey} style={{ borderColor: colors.danger, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12, gap: 4 }}>
          <Text style={{ color: colors.danger, fontWeight: '700' }}>
            {f.item.input.eventType === 'check_in' ? 'Check-in' : 'Check-out'} at {formatTimeIst(f.item.input.capturedAt ?? f.item.savedAt)} was not saved
          </Text>
          <Text style={{ color: colors.ink }}>{f.message}</Text>
          <Text style={{ color: colors.muted }}>Ask your manager to add it as a correction.</Text>
          <Button title="OK, remove this" variant="ghost" onPress={() => void offline.dismiss(f.item.input.idempotencyKey)} />
        </View>
      ))}
      {pending?.blocked ? (
        <View>
          <Text style={{ color: colors.danger, fontWeight: '700', marginBottom: 4 }}>Finish what is left before checking out</Text>
          {pending.blocked.map((b) => (
            <Text key={b.id} style={{ color: colors.ink, marginBottom: 2 }}>• {b.title}{b.type === 'task' ? ' (task from your manager)' : ''}</Text>
          ))}
          <Text style={{ color: colors.muted, marginVertical: 8 }}>Can't finish them today? Check out and say why. It still counts; your manager is told.</Text>
          <Field label="Why are you leaving early?" value={reason} onChangeText={setReason} maxLength={500} multiline />
          <Button title="Check out and give a reason" variant="danger" busy={busy} disabled={reason.trim().length < 3}
            onPress={() => void submit(pending.fix, null, pending.workplaceId, pending.eventType, pending.key, reason.trim())} />
          <Button title="Back to my list" variant="ghost" disabled={busy} onPress={() => { setPending(null); attemptKey.current = null; }} />
        </View>
      ) : pending ? (
        <View>
          <Text style={{ color: colors.ink, marginBottom: 8 }}>{pending.why}</Text>
          <Field label="Reason (your manager sees this)" hint="For example: at the supplier, or no signal in the basement." value={reason} onChangeText={setReason} maxLength={500} multiline />
          <Button title={pending.eventType === 'check_in' ? 'Check in with reason' : 'Check out with reason'} busy={busy} disabled={reason.trim().length < 3}
            onPress={() => void submit(pending.fix, reason.trim(), pending.workplaceId, pending.eventType, pending.key)} />
          <Button title="Cancel" variant="ghost" disabled={busy} onPress={() => { setPending(null); attemptKey.current = null; }} />
        </View>
      ) : open && closing ? (
        <View>
          <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 16, marginBottom: 4 }}>Before you check out</Text>
          <Text style={{ color: colors.muted, marginBottom: 10 }}>
            Anything your manager should know? What is left, something to update, a problem. You can leave this empty.
          </Text>
          <Field label="Note for your manager (optional)" value={note} onChangeText={setNote} maxLength={1000} multiline
            hint={`${note.length}/1000`} />
          <Button large icon="log-out-outline" variant="danger" title={busy ? 'Finding your location…' : 'Check out now'} busy={busy}
            onPress={() => void tap()} />
          <Button title="Not yet" variant="ghost" disabled={busy} onPress={() => setClosing(false)} />
        </View>
      ) : (
        <Button large icon={open ? 'log-out-outline' : 'log-in-outline'} variant={open ? 'danger' : 'primary'}
          title={busy ? 'Finding your location…' : open ? 'Check out' : 'Check in now'} busy={busy}
          onPress={() => (open ? setClosing(true) : void tap())} />
      )}
      {result ? (
        <View style={{ marginTop: 12, gap: 6 }} accessibilityLiveRegion="polite">
          <Badge text={VERIFICATION_LABEL[result.verification]} tone={result.verification === 'verified' ? 'ok' : 'warn'} />
          <Text style={{ color: colors.ink }}>{OUTCOME_TEXT[result.verification]}</Text>
          {result.distanceM !== null ? (
            <Text style={{ color: colors.muted, fontFamily: mono, fontSize: 12 }}>
              {Math.round(result.distanceM)} m from {place?.name ?? 'workplace'}{result.accuracyM !== null ? ` · GPS ±${Math.round(result.accuracyM)} m` : ''}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}
