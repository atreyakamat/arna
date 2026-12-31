import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import {
  addMinutesToTime, formatDuration, formatTimeIst, istDate, lateExplanation, summarizeDay,
} from '@arna/business-logic';
import { answeredInTime, checkoutTally, latestTap, outOfDateText, todaysRecords, ServiceError, type CheckoutTally, type KnownTap } from '@arna/services';
import type { AttendanceEvent, RecordAttendanceInput, Shift, Workplace } from '@arna/validation';
import { Badge, Button, Card, ErrorBanner, Field, Icon, InfoLine, Loading, StatTile, colors, mono } from '../components/ui';
import { errorMessage } from '../errors';
import { acquireFix, ensureLocation, type Fix } from '../location';
import { useOfflineCheckIns } from '../offline';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

const OFF_TEXT = { override: 'You have the day off', holiday: 'Holiday', weekly_off: 'Weekly day off' } as const;

export interface TodayPlan {
  shift: Shift | null;
  offReason: keyof typeof OFF_TEXT | null;
}

/** Check in / out, as often as needed; repeats are flagged for management. Nothing about position is shown (0053). */
export function CheckIn({ workplaces, plan, onChanged, refreshKey = 0, version = 0 }: { workplaces: Workplace[]; plan: TodayPlan; onChanged?: () => void; refreshKey?: number; version?: number }) {
  const services = useServices();
  const { attendance } = services;
  const today = istDate();
  const [result, setResult] = useState<AttendanceEvent | null>(null); // the line "Checked in at …" under the button
  const [saved, setSaved] = useState<AttendanceEvent | null>(null); // the newest record from this phone, until the list has it
  // read again when the day changes: an app left open overnight must not keep yesterday's button
  const { data: loaded, error: loadError, reload } = useAsync(() => attendance.listMine({ from: today, to: today }), [refreshKey, today]);
  const mine = useMemo(() => todaysRecords(loaded, saved, today), [loaded, saved, today]);
  // and quietly whenever the screen refreshes: the system or a manager may have checked them out meanwhile
  useEffect(() => { if (version > 0) void reload({ silent: true }); }, [version, reload]);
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
  const [note, setNote] = useState('');
  const [closing, setClosing] = useState(false);
  const [tally, setTally] = useState<CheckoutTally | null>(null);
  const attemptKey = useRef<string | null>(null);

  const eventType = open ? 'check_out' : 'check_in';
  const chosen = open && last?.workplaceId ? last.workplaceId : (workplaceId ?? workplaces[0]?.id ?? null);
  const place = workplaces.find((w) => w.id === chosen);
  const shift = plan.shift;
  const deadline = shift ? addMinutesToTime(shift.startTime, place?.graceMinutes ?? shift.graceMinutes) : null;

  function clearForm() {
    attemptKey.current = null;
    setNote('');
    setClosing(false);
    setTally(null);
  }

  /** Show what is done and what is left, then ask to confirm. With no signal the counts are simply left out. */
  async function review() {
    setClosing(true);
    setTally(null);
    try {
      const [lines, jobs] = await Promise.all([services.checklists.myChecklist(), services.assigned.listMine()]);
      setTally(checkoutTally(lines, jobs, today));
    } catch { /* the check-out itself still works */ }
  }

  /** No signal: keep the tap on the phone; it is sent with the same key when back online. */
  async function keepOnPhone(input: RecordAttendanceInput, tappedAt: string) {
    if (input.eventType === 'check_out') {
      // the same request key is kept, so tapping Check out again once connected is a safe retry
      setError('Checking out needs internet. Connect and check out again.');
      return;
    }
    await offline.save({ ...input, capturedAt: tappedAt });
    clearForm();
    setResult(null);
    setSavedOnPhone(true);
  }

  async function submit(fix: Fix, wpId: string, type: 'check_in' | 'check_out', key: string, tappedAt: string) {
    setBusy(true);
    setError(null);
    setSavedOnPhone(false);
    const input: RecordAttendanceInput = {
      workplaceId: wpId, eventType: type, gpsState: fix.gpsState, latitude: fix.latitude, longitude: fix.longitude,
      accuracyM: fix.accuracyM, mocked: fix.mocked, reason: null, exceptionReason: null, idempotencyKey: key,
      note: type === 'check_out' && note.trim() ? note.trim() : null,
    };
    try {
      // taps saved earlier go first, so the server sees them in the order they happened
      if (offline.waiting.length > 0 && !(await offline.sync())) {
        await keepOnPhone(input, tappedAt);
        return;
      }
      let ev: AttendanceEvent;
      try {
        ev = await answeredInTime(attendance.record(input));
      } catch (e) {
        if (e instanceof ServiceError && e.code === 'OFFLINE') {
          await keepOnPhone(input, tappedAt);
          return;
        }
        throw e;
      }
      clearForm();
      setResult(ev);
      setSaved(ev);
      void services.notifications.dispatchPush(); // tell management now; best effort, never blocks the employee
      // the card already shows the new record; a slow refresh must not hold the button
      void reload({ silent: true });
      onChanged?.();
    } catch (e) {
      const stale = outOfDateText(e);
      setError(stale ?? errorMessage(e)); // the same key is kept, so tapping again is a safe retry
      if (stale) {
        clearForm();
        void reload({ silent: true });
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
    const tappedAt = new Date().toISOString(); // finding the position and waiting for an answer take time; the tap is what counts
    attemptKey.current ??= newKey();
    const key = attemptKey.current;
    try {
      if (!(await ensureLocation())) {
        setError('Not saved. Check your phone settings and try again.');
        setBusy(false);
        return;
      }
      const fix = await acquireFix();
      await submit(fix, place.id, eventType, key, tappedAt);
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

  // until today's records arrive (or the phone's copy is read), do not show "Not checked in" with a live button
  if (!mine && !known && offline.waiting.length === 0 && !loadError) {
    return <Card><Loading /></Card>;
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
          <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{shift ? 'Today’s hours' : plan.offReason ? OFF_TEXT[plan.offReason] : 'No work hours today'}</Text>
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

      {!open && workplaces.length > 1 ? (
        <View style={{ marginTop: 12, gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Workplace">
          {workplaces.map((w) => {
            const on = w.id === chosen;
            return (
              <Pressable key={w.id} accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={() => setWorkplaceId(w.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? colors.accent : colors.outline }}>
                <Icon name={on ? 'radio-button-on' : 'radio-button-off'} color={on ? colors.accent : colors.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: colors.ink }}>{w.name}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={{ height: 14 }} />
      <ErrorBanner message={error} />
      {loadError && !mine ? <ErrorBanner message={errorMessage(loadError)} onRetry={() => void reload()} /> : null}
      {offline.waiting.length > 0 ? (
        <View style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginBottom: 12, gap: 4 }} accessibilityLiveRegion="polite">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Icon name="cloud-offline-outline" color={colors.primary} size={20} />
            <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>
              {savedOnPhone ? 'Saved on your phone' : 'Waiting for signal'}
            </Text>
          </View>
          <Text style={{ color: colors.muted }}>
            No internet right now. Your {offline.waiting.length === 1 ? 'tap is' : `${offline.waiting.length} taps are`} kept with the time,
            and sent by itself when you are back online.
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
          <Text style={{ color: colors.muted }}>Tell your manager.</Text>
          <Button title="OK, remove this" variant="ghost" onPress={() => void offline.dismiss(f.item.input.idempotencyKey)} />
        </View>
      ))}
      {open && closing ? (
        <View>
          <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 16, marginBottom: 8 }}>Before you check out</Text>
          {tally ? (
            <View style={{ marginBottom: 12 }} accessibilityLiveRegion="polite">
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <StatTile value={tally.done} label="Tasks done" tone="ok" />
                <StatTile value={tally.notDone} label="Not done" tone={tally.notDone > 0 ? 'warn' : 'neutral'} />
              </View>
              {tally.left.map((title, i) => <Text key={`${i}-${title}`} style={{ color: colors.muted, marginTop: 4 }}>• {title}</Text>)}
            </View>
          ) : null}
          <Text style={{ color: colors.warn, fontWeight: '600', marginBottom: 10 }}>
            After you check out, unfinished tasks are locked until you check in again.
          </Text>
          <Text style={{ color: colors.muted, marginBottom: 10 }}>
            Anything your manager should know? What is left, something to update, a problem. You can leave this empty.
          </Text>
          <Field label="Note for your manager (optional)" value={note} onChangeText={setNote} maxLength={1000} multiline
            hint={`${note.length}/1000`} />
          <Button large icon="log-out-outline" variant="danger" title={busy ? 'Just a moment…' : 'Check out now'} busy={busy}
            onPress={() => void tap()} />
          <Button title="Not yet" variant="ghost" disabled={busy} onPress={() => setClosing(false)} />
        </View>
      ) : (
        <Button large icon={open ? 'log-out-outline' : 'log-in-outline'} variant={open ? 'danger' : 'primary'}
          title={busy ? 'Just a moment…' : open ? 'Check out' : 'Check in now'} busy={busy}
          onPress={() => void (open ? review() : tap())} />
      )}
      {result ? (
        <Text style={{ color: colors.ok, marginTop: 12, fontWeight: '600' }} accessibilityLiveRegion="polite">
          {result.eventType === 'check_in' ? 'Checked in' : 'Checked out'} at {formatTimeIst(result.occurredAt)}
        </Text>
      ) : null}
    </Card>
  );
}
