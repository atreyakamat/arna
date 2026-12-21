import { Pressable, Text, View } from 'react-native';
import type { Ticket } from '@arna/validation';
import { Badge, colors } from './ui';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The tappable top of a ticket card: title, open/closed, details and when it was raised. */
export function TicketSummary({ t, title, expanded, onToggle }: Readonly<{ t: Ticket; title: string; expanded: boolean; onToggle: () => void }>) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded }} onPress={onToggle}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <Text style={{ color: colors.ink, fontWeight: '700', flex: 1 }}>{title}</Text>
        <Badge text={t.status === 'open' ? 'Open' : 'Closed'} tone={t.status === 'open' ? 'warn' : 'ok'} icon={null} />
      </View>
      {t.details ? <Text style={{ color: colors.muted, marginTop: 2 }}>{t.details}</Text> : null}
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>Raised {when(t.createdAt)}{t.closingNote ? ` · Closed: “${t.closingNote}”` : ''}</Text>
    </Pressable>
  );
}
