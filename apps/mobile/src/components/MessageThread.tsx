import { useCallback, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Button, ErrorBanner, Field, colors } from './ui';
import { errorMessage } from '../errors';
import { useAsync } from '../useAsync';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export interface ThreadMessage { id: string; authorName: string | null; body: string; createdAt: string }

interface Props {
  /** Changes when the conversation changes (the task or ticket id), so the messages load again. */
  threadKey: string;
  open: boolean;
  load: () => Promise<ThreadMessage[]>;
  post: (body: string) => Promise<unknown>;
  emptyText: string;
  closedText: string;
  fieldHint?: string;
  /** Shown above the messages, e.g. a task's photos. */
  header?: ReactNode;
}

/** A conversation on a task or a ticket. Writing is only possible while it is open. */
export function MessageThread({ threadKey, open, load, post, emptyText, closedText, fieldHint, header }: Readonly<Props>) {
  const { data, error, reload } = useAsync(load, [threadKey]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);

  const send = useCallback(async () => {
    if (!text.trim()) return;
    setBusy(true); setFail(null);
    try {
      await post(text);
      setText('');
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }, [post, reload, text]);

  return (
    <View style={{ marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: colors.bg }}>
      {header}
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {data && data.length === 0 ? <Text style={{ color: colors.muted }}>{emptyText}</Text> : null}
      {(data ?? []).map((m) => (
        <View key={m.id} style={{ marginBottom: 8 }}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{m.authorName ?? 'Someone'} · {when(m.createdAt)}</Text>
          <Text style={{ color: colors.ink }}>{m.body}</Text>
        </View>
      ))}
      {open ? (
        <>
          <Field label="Message" value={text} onChangeText={setText} maxLength={1000} multiline hint={fieldHint} />
          <Button title="Send message" icon="send-outline" busy={busy} disabled={text.trim().length === 0} onPress={() => void send()} />
        </>
      ) : <Text style={{ color: colors.muted, fontSize: 12 }}>{closedText}</Text>}
    </View>
  );
}
