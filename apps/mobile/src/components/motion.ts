import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';
import { createSharedFlag } from '@arna/shared';

/** The OS "reduce motion" switch, asked once for the whole app and shared by every button, row and screen. */
const reduceMotion = createSharedFlag({
  read: () => AccessibilityInfo.isReduceMotionEnabled(),
  listen: (onChange) => AccessibilityInfo.addEventListener('reduceMotionChanged', onChange),
});

/** True when the device asks for less motion, and also until the device has answered (so nothing moves by mistake). */
export function useReduceMotion(): boolean {
  return useSyncExternalStore(reduceMotion.subscribe, reduceMotion.get);
}

/** Soft press: a tiny scale-down and spring back. Transform only, on the native thread. */
export function usePressScale(to = 0.97) {
  const reduce = useReduceMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const go = (v: number) => {
    if (reduce) return;
    Animated.spring(scale, { toValue: v, useNativeDriver: true, speed: 40, bounciness: 4 }).start();
  };
  return { style: { transform: [{ scale }] }, onPressIn: () => go(to), onPressOut: () => go(1) };
}

/** Gentle fade and rise once when a screen appears. Opacity and translate only. */
export function useFadeIn(delay = 0) {
  const reduce = useReduceMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduce) { v.setValue(1); return; }
    const a = Animated.timing(v, { toValue: 1, duration: 320, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [reduce, delay, v]);
  return { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] };
}
