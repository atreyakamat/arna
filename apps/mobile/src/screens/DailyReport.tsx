import { useCallback, useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { istDate } from '@arna/business-logic';
import { checkReportFile, REPORT_KEEP_DAYS, REPORT_MAX_BYTES, REPORT_MAX_FILES, type EmployeeReport } from '@arna/validation';
import { Badge, Button, Card, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

/**
 * Employee: write today's work report (what was done, issues, remarks) and attach photos [SOW 6.1].
 * One report per day, editable until midnight (IST). PDFs can be attached from the web later; this build attaches pictures.
 */
export default function DailyReport() {
  const { employeeReports } = useServices();
  const { data, error, loading, reload } = useAsync(() => employeeReports.mine());
  const today = (data ?? []).find((r) => r.reportDate === istDate()) ?? null;
  const past = (data ?? []).filter((r) => r !== today);
  const [work, setWork] = useState('');
  const [issues, setIssues] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    if (today) { setWork(today.workDone); setIssues(today.issues ?? ''); setRemarks(today.remarks ?? ''); }
  }, [today?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = useCallback(async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key); setFail(null); setNote(null);
    try { await fn(); if (done) setNote(done); await reload({ silent: true }); } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }, [reload]);

  const save = () => run('save', () => employeeReports.submit({ workDone: work, issues, remarks }), today ? 'Report updated.' : 'Report sent to your manager.');

  const attach = (source: 'camera' | 'gallery') => run('file', async () => {
    if (!today) throw new Error('Save your report first, then add pictures.');
    const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) throw new Error(source === 'camera' ? 'Camera is not allowed. You can allow it in your phone settings.' : 'Photos are not allowed. You can allow them in your phone settings.');
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsMultipleSelection: false, exif: false };
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    const bytes = await (await fetch(a.uri)).arrayBuffer();
    const contentType = a.mimeType ?? 'image/jpeg';
    const bad = checkReportFile({ size: bytes.byteLength, contentType });
    if (bad) throw new Error(bad);
    await employeeReports.addFile({ reportId: today.id, name: a.fileName ?? 'picture.jpg', data: bytes, contentType });
  });

  return (
    <Page>
      <Title overline="End of day">Daily report</Title>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : (
        <Card>
          <Field label="What did you do today?" value={work} onChangeText={setWork} maxLength={2000} multiline />
          <Field label="Any problems? (optional)" value={issues} onChangeText={setIssues} maxLength={1000} multiline />
          <Field label="Remarks (optional)" value={remarks} onChangeText={setRemarks} maxLength={1000} multiline />
          {note ? <Text accessibilityLiveRegion="polite" style={{ color: colors.onOkBg, backgroundColor: colors.okBg, padding: 10, borderRadius: 10, marginBottom: 8 }}>{note}</Text> : null}
          <Button title={today ? 'Update report' : 'Send report'} busy={busy === 'save'} disabled={work.trim().length < 1} onPress={() => void save()} />
        </Card>
      )}
      {today ? (
        <>
          <SectionTitle>Pictures</SectionTitle>
          <Card>
            {today.attachments.length === 0 ? <Text style={{ color: colors.muted, marginBottom: 8 }}>No pictures yet.</Text> : today.attachments.map((f) => (
              <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <View style={{ flex: 1 }}><Button title={f.name} variant="secondary" onPress={() => void run(`open-${f.id}`, async () => { await Linking.openURL(await employeeReports.fileUrl(f.path)); })} /></View>
                <Button title="Remove" variant="dangerOutline" busy={busy === `rm-${f.id}`} onPress={() => void run(`rm-${f.id}`, () => employeeReports.removeFile(f.id))} />
              </View>
            ))}
            {today.attachments.length < REPORT_MAX_FILES ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}><Button title="Take photo" icon="camera-outline" variant="secondary" busy={busy === 'file'} onPress={() => void attach('camera')} /></View>
                <View style={{ flex: 1 }}><Button title="Gallery" icon="images-outline" variant="secondary" busy={busy === 'file'} onPress={() => void attach('gallery')} /></View>
              </View>
            ) : null}
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>{today.attachments.length} of {REPORT_MAX_FILES} files · up to {REPORT_MAX_BYTES / 1024 / 1024} MB each · deleted after {REPORT_KEEP_DAYS} days</Text>
          </Card>
        </>
      ) : null}
      {past.length > 0 ? (
        <>
          <SectionTitle>Earlier reports</SectionTitle>
          {past.map((r: EmployeeReport) => (
            <Card key={r.id}>
              <Badge text={r.reportDate} />
              <Text style={{ color: colors.ink, marginTop: 6 }}>{r.workDone}</Text>
            </Card>
          ))}
        </>
      ) : null}
    </Page>
  );
}
