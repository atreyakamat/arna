import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { splitTaskText } from '@arna/business-logic';
import { TicketThread } from '../components/TicketThread';
import { Badge, Button, Card, Empty, ErrorBanner, Field, Loading, Page, SectionTitle, Title, colors } from '../components/ui';
import { errorMessage } from '../errors';
import { useServices } from '../services';
import { useAsync, useReloadOnFocus } from '../useAsync';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Employee: raise a ticket for the office (a quote to approve, a repair, a question) and follow the answers. */
export default function Tickets() {
  const { tickets } = useServices();
  const router = useRouter();
  const params = useLocalSearchParams<{ item?: string }>();
  const { data, error, loading, reload } = useAsync(() => tickets.listMine());
  useReloadOnFocus(reload);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(params.item ?? null);
  const { title, details } = splitTaskText(text);

  async function raise() {
    setBusy(true); setFail(null); setNote(null);
    try {
      const t = await tickets.raise({ title, details });
      setText(''); setNote('Sent. The office has been told.'); setOpenId(t.id);
      await reload({ silent: true });
    } catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }

  return (
    <Page>
      <Title overline="Ask the office">Tickets</Title>
      <Card>
        <Text style={{ fontWeight: '700', color: colors.ink, marginBottom: 4 }}>Raise a ticket</Text>
        <Text style={{ color: colors.muted, marginBottom: 10 }}>For a quote to approve, something to fix, or a question. Your manager answers here.</Text>
        <Field label="What is it about?" value={text} onChangeText={(t) => { setText(t); setNote(null); }} maxLength={1000} multiline
          hint="Type it, or tap the microphone on your keyboard and say it. The first sentence becomes the title." />
        {title ? <Text style={{ color: colors.muted, marginTop: -6, marginBottom: 10 }}>Title: {title}</Text> : null}
        <ErrorBanner message={fail} />
        {note ? <Text accessibilityLiveRegion="polite" style={{ color: colors.onOkBg, backgroundColor: colors.okBg, padding: 10, borderRadius: 10, marginBottom: 8 }}>{note}</Text> : null}
        <Button title="Send ticket" busy={busy} disabled={title.length === 0} onPress={() => void raise()} />
      </Card>
      <SectionTitle>Your tickets</SectionTitle>
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? <Empty title="No tickets yet" icon="chatbubbles-outline" /> : null}
      {data?.map((t) => (
        <Card key={t.id}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: openId === t.id }} onPress={() => setOpenId(openId === t.id ? null : t.id)}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{t.title}</Text>
              <Badge text={t.status === 'open' ? 'Open' : 'Closed'} tone={t.status === 'open' ? 'warn' : 'ok'} icon={null} />
            </View>
            {t.details ? <Text style={{ color: colors.muted, marginTop: 2 }}>{t.details}</Text> : null}
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>Raised {when(t.createdAt)}{t.closingNote ? ` · Closed: “${t.closingNote}”` : ''}</Text>
          </Pressable>
          {openId === t.id ? <TicketThread ticketId={t.id} open={t.status === 'open'} /> : null}
        </Card>
      ))}
      <Button title="Back" variant="secondary" onPress={() => router.back()} />
    </Page>
  );
}
