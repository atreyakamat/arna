import { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Image, Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createArrivals, routeForNotification } from '@arna/services';
import { BRAND } from '@arna/shared';
import type { AppNotification } from '@arna/validation';
import { useServices } from '../services';
import { useSession } from '../session';

const SHOW_MS = 6000;
const GOLD = BRAND.gold;

/** Pop-ups while the app is open: anything new appears at the top by itself. Tap to open it. */
export function LiveToasts() {
  const services = useServices();
  const { session } = useSession();
  const router = useRouter();
  const { top } = useSafeAreaInsets();
  const [queue, setQueue] = useState<AppNotification[]>([]);
  const slide = useRef(new Animated.Value(0)).current;
  const current = queue[0];

  useEffect(() => {
    const arrivals = createArrivals();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let alive = true;
    const check = () => void services.notifications.listMine({ limit: 30 })
      .then((list) => { const fresh = arrivals(list); if (alive && fresh.length) setQueue((q) => [...q, ...fresh].slice(-5)); })
      .catch(() => undefined);
    check();
    const off = services.live.subscribe(() => { clearTimeout(timer); timer = setTimeout(check, 300); });
    // safety net if the live connection drops
    const poll = setInterval(() => { if (AppState.currentState === 'active') check(); }, 20_000);
    return () => { alive = false; off(); clearTimeout(timer); clearInterval(poll); };
  }, [services, session?.profileId]);

  useEffect(() => {
    if (!current) return;
    slide.setValue(0);
    Animated.spring(slide, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 8 }).start();
    const t = setTimeout(() => setQueue((q) => q.slice(1)), SHOW_MS);
    return () => clearTimeout(t);
  }, [current, slide]);

  if (!current || !session) return null;
  const open = () => {
    setQueue((q) => q.slice(1));
    const r = routeForNotification(session.role, current.kind, current.entityId);
    router.navigate({ pathname: r.path, params: r.params } as never);
  };
  return (
    <Animated.View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, top: top + 8, zIndex: 50, opacity: slide, transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [-90, 0] }) }] }}>
      <Pressable accessibilityRole="alert" accessibilityLabel={`${current.title}. ${current.body}`} onPress={open}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#141414', borderRadius: 18, borderWidth: 1.5, borderColor: GOLD, padding: 14, elevation: 8, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 12, shadowOffset: { width: 0, height: 6 } }}>
        <View style={{ width: 42, height: 42, borderRadius: 12, backgroundColor: GOLD, alignItems: 'center', justifyContent: 'center' }}>
          <Image source={require('../../assets/notification-icon.png')} style={{ width: 30, height: 30 }} />
        </View>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={2} style={{ color: '#FFFFFF', fontWeight: '800', fontSize: 16 }}>{current.title}</Text>
          {current.body ? <Text numberOfLines={2} style={{ color: '#D6D3CD', marginTop: 2 }}>{current.body}</Text> : null}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={12} onPress={() => setQueue((q) => q.slice(1))}>
          <Text style={{ color: GOLD, fontSize: 18, fontWeight: '700' }}>✕</Text>
        </Pressable>
      </Pressable>
    </Animated.View>
  );
}
