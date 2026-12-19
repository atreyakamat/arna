import { useCallback, useState } from 'react';
import { Image, Pressable, Text, View, Linking } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { checkPhoto, PHOTO_MAX_PER_TASK, type TaskPhoto } from '@arna/validation';
import { Button, ErrorBanner, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

function Thumb({ photo }: { photo: TaskPhoto }) {
  const { assigned } = useServices();
  const { data: url, error } = useAsync(() => assigned.photoUrl(photo.path), [photo.path]);
  return (
    <Pressable accessibilityRole="imagebutton" accessibilityLabel="Open photo" disabled={!url} onPress={() => url && void Linking.openURL(url)}
      style={{ width: 72, height: 72, borderRadius: 10, backgroundColor: colors.subtle, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      {/* resizeMethod: Android decodes the photo at thumbnail size, not the full camera resolution (far less memory on cheap phones) */}
      {url ? <Image source={{ uri: url }} style={{ width: 72, height: 72 }} resizeMethod="resize" /> : <Text style={{ color: colors.muted, fontSize: 11 }}>{error ? 'Unavailable' : '…'}</Text>}
    </Pressable>
  );
}

/** Photos on one task: camera or gallery, picture quality lowered on the phone, up to 5 per task, removed automatically after 30 days. */
export function TaskPhotos({ itemId, open }: { itemId: string; open: boolean }) {
  const { assigned } = useServices();
  const { data, error, reload } = useAsync(() => assigned.photos(itemId), [itemId]);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const photos = data ?? [];

  const add = useCallback(async (source: 'camera' | 'gallery') => {
    setFail(null);
    try {
      const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) { setFail(source === 'camera' ? 'Camera is not allowed. You can allow it in your phone settings, or pick from the gallery.' : 'Photos are not allowed. You can allow them in your phone settings, or use the camera.'); return; }
      // quality 0.5 shrinks a typical phone photo to well under 2 MB; the 6 MB limit is still checked below.
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.5, allowsMultipleSelection: false, exif: false };
      const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (res.canceled || !res.assets[0]) return;
      const a = res.assets[0];
      setBusy(true);
      const data = await (await fetch(a.uri)).arrayBuffer();
      const contentType = a.mimeType ?? 'image/jpeg';
      const bad = checkPhoto({ size: data.byteLength, contentType });
      if (bad) { setFail(bad); return; }
      await assigned.addPhoto({ itemId, data, contentType });
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }, [assigned, itemId, reload]);

  return (
    <View style={{ marginBottom: 10 }}>
      <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 6 }}>Photos</Text>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {photos.length === 0 ? <Text style={{ color: colors.muted, marginBottom: 6 }}>No photos yet.</Text> : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>{photos.map((p) => <Thumb key={p.id} photo={p} />)}</View>
      )}
      {open && photos.length < PHOTO_MAX_PER_TASK ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Button title="Take photo" icon="camera-outline" variant="secondary" busy={busy} onPress={() => void add('camera')} /></View>
          <View style={{ flex: 1 }}><Button title="Gallery" icon="images-outline" variant="secondary" busy={busy} onPress={() => void add('gallery')} /></View>
        </View>
      ) : null}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>{photos.length} of {PHOTO_MAX_PER_TASK} photos · removed automatically after 30 days</Text>
    </View>
  );
}
