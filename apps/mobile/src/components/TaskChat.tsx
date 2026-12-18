import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { TaskPhotos } from './TaskPhotos';
import { Button, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The conversation on one task. Writing is only possible while the task is open. */
export function TaskChat({ itemId, open }: { itemId: string; open: boolean }) {
  const { assigned } = useServices();
  const { data, error, reload } = useAsync(() => assigned.messages(itemId), [itemId]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  const send = useCallback(async () => {
    if (!text.trim()) return;
    setBusy(true); setFail(null);
    try {
      await assigned.postMessage({ itemId, body: text });
      setText('');
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }, [assigned, itemId, reload, text]);

  return (
    <View style={{ marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: colors.bg }}>
      <TaskPhotos itemId={itemId} open={open} />
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {data && data.length === 0 ? <Text style={{ color: colors.muted }}>No messages yet.{open ? ' Write the first one below.' : ''}</Text> : null}
      {(data ?? []).map((m) => (
        <View key={m.id} style={{ marginBottom: 8 }}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{m.authorName ?? 'Someone'} · {when(m.createdAt)}</Text>
          <Text style={{ color: colors.ink }}>{m.body}</Text>
        </View>
      ))}
      {open ? (
        <>
          <Field label="Message" value={text} onChangeText={setText} maxLength={1000} multiline />
          <Button title="Send message" icon="send-outline" busy={busy} disabled={text.trim().length === 0} onPress={() => void send()} />
        </>
      ) : <Text style={{ color: colors.muted, fontSize: 12 }}>This task is closed, so no new messages.</Text>}
    </View>
  );
}
