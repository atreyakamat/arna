import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import type { Ticket } from '@arna/validation';
import { TicketSummary } from '../../components/TicketSummary';
import { TicketThread } from '../../components/TicketThread';
import { Button, Card, Empty, ErrorBanner, Field, Loading, Page, Segmented, Title, colors } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useServices } from '../../services';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/** Management on the phone: tickets employees raised. Write back, then close with a note. */
export default function Tickets() {
  const { tickets } = useServices();
  const params = useLocalSearchParams<{ item?: string }>();
  const { data, error, loading, reload } = useAsync(() => tickets.list());
  useReloadOnFocus(reload);
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [openId, setOpenId] = useState<string | null>(params.item ?? null);
  useEffect(() => { if (params.item) setOpenId(params.item); }, [params.item]);
  const list = (data ?? []).filter((t) => t.status === tab);
  const waiting = (data ?? []).filter((t) => t.status === 'open').length;
  return (
    <Page>
      <Title overline="Raised by employees">Tickets</Title>
      <Segmented value={tab} onChange={setTab} options={[{ value: 'open', label: `Open (${waiting})` }, { value: 'closed', label: 'Closed' }]} />
      <ErrorBanner message={error ? errorMessage(error) : null} />
      {loading && !data ? <Loading /> : null}
      {data && list.length === 0 ? <Empty title={tab === 'open' ? 'No open tickets' : 'Nothing closed yet'} icon="chatbubbles-outline" /> : null}
      {list.map((t) => <TicketCard key={t.id} t={t} open={openId === t.id} onToggle={() => setOpenId(openId === t.id ? null : t.id)} onChanged={() => void reload({ silent: true })} />)}
    </Page>
  );
}

function TicketCard({ t, open, onToggle, onChanged }: Readonly<{ t: Ticket; open: boolean; onToggle: () => void; onChanged: () => void }>) {
  const { tickets } = useServices();
  const [closing, setClosing] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  async function close() {
    setBusy(true); setFail(null);
    try { await tickets.close({ id: t.id, note: note.trim() || null }); setClosing(false); setNote(''); onChanged(); }
    catch (e) { setFail(errorMessage(e)); } finally { setBusy(false); }
  }
  return (
    <Card>
      <TicketSummary t={t} title={`${t.employeeName ?? 'Employee'}: ${t.title}`} expanded={open} onToggle={onToggle} />
      {open ? <TicketThread ticketId={t.id} open={t.status === 'open'} /> : null}
      <ErrorBanner message={fail} />
      {open && t.status === 'open' ? (
        closing ? (
          <View style={{ marginTop: 8 }}>
            <Field label="Closing note (they see it, optional)" value={note} onChangeText={setNote} maxLength={500} multiline />
            <Button title="Close ticket" busy={busy} onPress={() => void close()} />
            <Button title="Back" variant="secondary" onPress={() => setClosing(false)} />
          </View>
        ) : <View style={{ marginTop: 8 }}><Button title="Close ticket…" variant="secondary" onPress={() => setClosing(true)} /></View>
      ) : null}
    </Card>
  );
}
