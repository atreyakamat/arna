import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { checkPhoto, ASSIGNED_ITEM_STATUS_LABEL, isItemActive, type SiteRequest } from '@arna/validation';
import { TaskChat } from './TaskChat';
import { Badge, Button, Card, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync, useReloadOnFocus } from '../useAsync';

type Picked = { uri: string; contentType: string; data: ArrayBuffer };

/**
 * Property requests: staff checked in at a property report something to the office, and the office people tagged
 * for that property take it, reply and finish it. Shows nothing for someone with neither.
 */
export function SiteRequests({ version = 0, focusId }: { version?: number; focusId?: string }) {
  const { requests, assigned } = useServices();
  const { data, error, reload } = useAsync(async () => {
    const [site, list] = await Promise.all([requests.site(), requests.list()]);
    return { site, list };
  }, [version]);
  useReloadOnFocus(reload);
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<Picked | null>(null);
  const [chatId, setChatId] = useState<string | null>(focusId ?? null);
  useEffect(() => { if (focusId) setChatId(focusId); }, [focusId]);
  const [busy, setBusy] = useState<string | null>(null);
  const [fail, setFail] = useState<string | null>(null);

  async function pick(source: 'camera' | 'gallery') {
    setFail(null);
    try {
      const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return setFail(source === 'camera' ? 'Camera is not allowed. You can allow it in your phone settings.' : 'Photos are not allowed. You can allow them in your phone settings.');
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.5, allowsMultipleSelection: false, exif: false };
      const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (res.canceled || !res.assets[0]) return;
      const a = res.assets[0];
      const bytes = await (await fetch(a.uri)).arrayBuffer();
      const contentType = a.mimeType ?? 'image/jpeg';
      const bad = checkPhoto({ size: bytes.byteLength, contentType });
      if (bad) return setFail(bad);
      setPhoto({ uri: a.uri, contentType, data: bytes });
    } catch (e) { setFail(errorMessage(e)); }
  }

  async function send() {
    setBusy('send'); setFail(null);
    try {
      const { id } = await requests.send(note);
      setNote(''); setWriting(false); setChatId(id);
      const attach = photo;
      setPhoto(null);
      if (attach) {
        try { await assigned.addPhoto({ itemId: id, data: attach.data, contentType: attach.contentType }); }
        catch (e) { setFail(`Your request was sent, but the photo was not. Add it below. (${errorMessage(e)})`); }
      }
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(null); }
  }

  async function act(r: SiteRequest, what: 'take' | 'done') {
    setBusy(r.id); setFail(null);
    try {
      await (what === 'take' ? assigned.accept(r.id) : assigned.complete({ id: r.id }));
    } catch (e) { setFail(errorMessage(e)); }
    await reload({ silent: true }).catch(() => undefined);
    setBusy(null);
  }

  if (!data && !error) return null;
  const list = data?.list ?? [];
  if (data && !data.site && list.length === 0) return null;
  const shown = [...list.filter((r) => isItemActive(r.status)), ...list.filter((r) => !isItemActive(r.status)).slice(0, 3)];
  const waiting = list.filter((r) => r.box === 'received' && r.status === 'open').length;

  return (
    <Card>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>Site requests</Text>
        {waiting > 0 ? <Text style={{ color: colors.warn, fontWeight: '700' }}>{waiting} new</Text> : null}
      </View>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {data?.site ? (writing ? (
        <View>
          <Field label={`What is wrong at ${data.site.name}?`} value={note} onChangeText={setNote} maxLength={1000} multiline />
          {photo ? <Image source={{ uri: photo.uri }} style={{ width: 96, height: 96, borderRadius: 10, marginBottom: 8 }} resizeMethod="resize" /> : null}
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Button title="Take photo" icon="camera-outline" variant="secondary" onPress={() => void pick('camera')} /></View>
            <View style={{ flex: 1 }}><Button title="Gallery" icon="images-outline" variant="secondary" onPress={() => void pick('gallery')} /></View>
          </View>
          <Button title="Send to office" busy={busy === 'send'} disabled={!note.trim()} onPress={() => void send()} />
          <Button title="Cancel" variant="ghost" onPress={() => { setWriting(false); setPhoto(null); }} />
        </View>
      ) : <Button title="Report to office" icon="megaphone-outline" onPress={() => setWriting(true)} />) : null}
      {shown.map((r) => (
        <View key={r.id} style={{ paddingTop: 12, marginTop: 8, borderTopWidth: 1, borderTopColor: colors.line }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
            <Badge text={r.site} tone="neutral" icon={null} />
            <Badge text={r.status === 'open' ? 'Waiting' : ASSIGNED_ITEM_STATUS_LABEL[r.status]} tone={r.status === 'done' ? 'info' : 'warn'} icon={null} />
          </View>
          <Text style={{ color: colors.ink, fontWeight: '600', fontSize: 16 }}>{r.title}</Text>
          {r.details ? <Text style={{ color: colors.muted, marginTop: 2 }}>{r.details}</Text> : null}
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>
            {r.box === 'received' ? `From ${r.requester}` : r.holder ? `${r.holder} has it` : 'Nobody has taken it yet'}
          </Text>
          {r.box === 'received' && r.status === 'open' ? <Button title="Take it" icon="hand-left-outline" busy={busy === r.id} onPress={() => void act(r, 'take')} /> : null}
          {r.box === 'received' && isItemActive(r.status) && r.status !== 'open' ? <Button title="Mark as done" icon="checkmark" variant="secondary" busy={busy === r.id} onPress={() => void act(r, 'done')} /> : null}
          <Button title={chatId === r.id ? 'Hide chat and photos' : 'Chat and photos'} icon="chatbubble-outline" variant="ghost" onPress={() => setChatId(chatId === r.id ? null : r.id)} />
          {chatId === r.id ? <TaskChat itemId={r.id} open={r.status !== 'cancelled'} /> : null}
        </View>
      ))}
    </Card>
  );
}
