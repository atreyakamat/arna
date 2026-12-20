import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { Button, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync } from '../useAsync';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The conversation on one ticket. Writing is only possible while the ticket is open. */
export function TicketThread({ ticketId, open }: { ticketId: string; open: boolean }) {
  const { tickets } = useServices();
  const { data, error, reload } = useAsync(() => tickets.messages(ticketId), [ticketId]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  const send = useCallback(async () => {
    if (!text.trim()) return;
    setBusy(true); setFail(null);
    try {
      await tickets.post({ ticketId, body: text });
      setText('');
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }, [tickets, ticketId, reload, text]);

  return (
    <View style={{ marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: colors.bg }}>
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {data && data.length === 0 ? <Text style={{ color: colors.muted }}>No replies yet.{open ? ' Write below.' : ''}</Text> : null}
      {(data ?? []).map((m) => (
        <View key={m.id} style={{ marginBottom: 8 }}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{m.authorName ?? 'Someone'} · {when(m.createdAt)}</Text>
          <Text style={{ color: colors.ink }}>{m.body}</Text>
        </View>
      ))}
      {open ? (
        <>
          <Field label="Message" value={text} onChangeText={setText} maxLength={1000} multiline hint="Type it, or speak it with your keyboard's microphone." />
          <Button title="Send message" icon="send-outline" busy={busy} disabled={text.trim().length === 0} onPress={() => void send()} />
        </>
      ) : <Text style={{ color: colors.muted, fontSize: 12 }}>This ticket is closed, so no new messages.</Text>}
    </View>
  );
}
