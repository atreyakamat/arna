import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { dayLabel, formatTimeIst, istDate } from '@arna/business-logic';
import { routeForNotification } from '@arna/services';
import type { AppNotification } from '@arna/validation';
import { BackLink, Badge, Button, Card, Chip, ChipRow, Empty, ErrorBanner, Icon, Loading, Page, SectionTitle, Title, colors, mono } from '../../components/ui';
import { errorMessage } from '../../errors';
import { useCounts } from '../../reviewCount';
import { useServices } from '../../services';
import { useSession } from '../../session';
import { useAsync, useReloadOnFocus } from '../../useAsync';

/**
 * Every check-in and check-out as it happens (the same items the phone push shows). Flagged ones (late,
 * outside the work area, location not confirmed, left early) still count; the flag and the employee's reason
 * are there so management and the client can see them. Tapping one that is answered on another screen (a leave request,
 * a task, a refused penalty) opens that screen, the same as its pop-up does.
 */
export default function Activity() {
  const services = useServices();
  const counts = useCounts();
  const router = useRouter();
  const { session } = useSession();
  const params = useLocalSearchParams<{ filter?: string }>();
  const [flaggedOnly, setFlaggedOnly] = useState(params.filter === 'flagged');
  useEffect(() => { if (params.filter) setFlaggedOnly(params.filter === 'flagged'); }, [params.filter]);
  const { data, error, loading, reload } = useAsync(() => services.notifications.listMine({ flaggedOnly, limit: 200 }), [flaggedOnly]);
  useReloadOnFocus(reload);
  useEffect(() => { void services.notifications.dispatchPush(); }, [services]); // catch up any push still queued
  const [fail, setFail] = useState<string | null>(null);
  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  const today = istDate();

  async function markRead(ids: string[] | null) {
    setFail(null);
    try { await services.notifications.markRead(ids); await reload(); counts.refresh(); } catch (e) { setFail(errorMessage(e)); }
  }

  /** The screen this is answered on, or null when it is only for reading here. */
  const routeOf = (n: AppNotification) => {
    const r = session ? routeForNotification(session.role, n.kind, n.entityId) : null;
    return r && r.path !== '/activity' ? r : null;
  };
  function open(n: AppNotification) {
    if (!n.readAt) void markRead([n.id]);
    const r = routeOf(n);
    if (r) router.navigate({ pathname: r.path, params: r.params } as never);
  }

  // group by IST day, newest first
  const groups: { date: string; items: AppNotification[] }[] = [];
  for (const n of data ?? []) {
    const d = istDate(new Date(n.createdAt));
    const g = groups.at(-1);
    if (g && g.date === d) g.items.push(n); else groups.push({ date: d, items: [n] });
  }

  return (
    <Page refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={() => void reload()} />}>
      <BackLink onPress={() => (router.canGoBack() ? router.back() : router.navigate('/overview'))} />
      <Title>Activity</Title>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <ChipRow>
          <Chip label="All" selected={!flaggedOnly} onPress={() => setFlaggedOnly(false)} />
          <Chip label="Flagged" selected={flaggedOnly} onPress={() => setFlaggedOnly(true)} />
        </ChipRow>
      </View>
      {unread > 0 ? <Button title={`Mark ${unread} as read`} variant="ghost" icon="checkmark-done-outline" onPress={() => void markRead(null)} /> : null}
      <ErrorBanner message={fail ?? (error ? errorMessage(error) : null)} />
      {loading && !data ? <Loading /> : null}
      {data && data.length === 0 ? (
        <Empty icon="notifications-outline" title={flaggedOnly ? 'Nothing flagged' : 'No activity yet'}
          hint={flaggedOnly ? 'Late, outside the work area, no location or tasks not done show up here.' : 'Each check-in and check-out appears here.'} />
      ) : null}
      {groups.map((g) => (
        <View key={g.date}>
          <SectionTitle>{dayLabel(g.date, today)}</SectionTitle>
          {g.items.map((n) => (
            <Pressable key={n.id} accessibilityRole="button" accessibilityHint={routeOf(n) ? 'Opens it' : n.readAt ? undefined : 'Marks as read'} onPress={() => open(n)}>
              <Card tone={n.flagged ? 'danger' : undefined}>
                <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                  <View style={{ width: 10, paddingTop: 6 }}>
                    {!n.readAt ? <View accessibilityLabel="Unread" style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }} /> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ fontWeight: '700', color: colors.ink, flex: 1 }}>{n.title}</Text>
                      <Text style={{ color: colors.muted, fontFamily: mono, fontSize: 12 }}>{formatTimeIst(n.createdAt)}</Text>
                    </View>
                    <Text style={{ color: colors.ink, marginTop: 4 }}>{n.body}</Text>
                    {n.flagged ? <View style={{ marginTop: 8 }}><Badge text="Flagged · still counted" tone="warn" icon="flag" /></View> : null}
                  </View>
                  {n.flagged ? <Icon name="flag" color={colors.warn} size={18} /> : null}
                  {routeOf(n) ? <Icon name="chevron-forward" color={colors.muted} size={18} /> : null}
                </View>
              </Card>
            </Pressable>
          ))}
        </View>
      ))}
    </Page>
  );
}
