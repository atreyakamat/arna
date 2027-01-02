// Arna mobile design system. Tokens follow the Stitch "Workforce" direction: indigo primary, teal for
// management identity, and status colours that always come with words (colour is never the only signal).
import { useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type ScrollViewProps, type TextInputProps } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
// from its own file: the package's main entry would put all 19 icon fonts (3.7 MB of them unused) into every APK and update
import Ionicons from '@expo/vector-icons/Ionicons';
import { avatarFor, LIGHT_PALETTE, type Palette } from '@arna/shared';
import { tidyLocalPhone } from '@arna/validation';
import { BrandStrip } from './Logo';
import { useFadeIn, usePressScale } from './motion';

/** Live colours. `applyPalette` swaps them for light or dark mode; the theme provider then remounts the screens so every component reads the new values. */
export const colors: Palette = { ...LIGHT_PALETTE };


/** Times, distances and coordinates read better in a fixed-width face (09:04, 48 m). */
export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' });

export type IconName = ComponentProps<typeof Ionicons>['name'];
export const Icon = ({ name, size = 20, color = colors.ink }: { name: IconName; size?: number; color?: string }) => (
  <Ionicons name={name} size={size} color={color} accessibilityElementsHidden importantForAccessibility="no" />
);

/** Tab bar icon: filled when selected, outline otherwise. */
export const tabIcon = (name: IconName) => ({ color, focused }: { color: unknown; focused: boolean }) => (
  <Icon name={(focused ? name : `${name}-outline`) as IconName} color={String(color)} size={22} />
);

/**
 * Bottom tab bar style. The bar must grow by the system bar at the bottom (gesture line, 3-button navigation,
 * tablet taskbar); a fixed height makes that bar squash the icons underneath it.
 */
export function useTabBarStyle() {
  const { bottom } = useSafeAreaInsets();
  return { height: 58 + bottom, paddingTop: 6, paddingBottom: Math.max(bottom, 6), backgroundColor: colors.card, borderTopColor: colors.line };
}

export const Screen = ({ children, brand = true }: { children: ReactNode; brand?: boolean }) => (
  <SafeAreaView style={styles.screen}>
    {brand ? <BrandStrip /> : null}
    {children}
  </SafeAreaView>
);

/**
 * A scrolling form that stays clear of the keyboard. Tapping empty space or dragging the page closes the keyboard.
 * Android draws edge to edge, so the window no longer shrinks by itself: the padding here is needed on both platforms.
 */
export function KeyboardScroll({ children, contentContainerStyle, centered, ...p }: ScrollViewProps & { centered?: boolean }) {
  // KeyboardAvoidingView measures from its parent, so a header above it would be missed: measure from the window instead
  const box = useRef<ComponentRef<typeof View>>(null);
  const [top, setTop] = useState(0);
  return (
    <View ref={box} style={{ flex: 1 }} collapsable={false} onLayout={() => box.current?.measureInWindow((_x, y) => { if (Number.isFinite(y)) setTop(y); })}>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={top} style={{ flex: 1 }}>
        <ScrollView {...p} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={[{ flexGrow: 1 }, contentContainerStyle]}>
          <Pressable accessible={false} onPress={Keyboard.dismiss} style={{ flexGrow: 1, justifyContent: centered ? 'center' : 'flex-start' }}>{children}</Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/** Scrolling page with the app header on top. `refresh` adds pull-to-refresh. */
export function Page({ children, header, refreshControl }: { children: ReactNode; header?: ReactNode; refreshControl?: ComponentProps<typeof ScrollView>['refreshControl'] }) {
  const appear = useFadeIn();
  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <BrandStrip />
      {header}
      <KeyboardScroll contentContainerStyle={{ padding: 20, paddingBottom: 40 }} refreshControl={refreshControl}>
        <Animated.View style={appear}>{children}</Animated.View>
      </KeyboardScroll>
    </SafeAreaView>
  );
}

export function Avatar({ name, tone = 'primary', size = 40, seed }: { name: string; tone?: 'primary' | 'teal'; size?: number; seed?: string }) {
  // Generated, never a stored photo: a stable colour per person plus initials. Management gets a teal ring.
  const look = avatarFor(name, seed);
  return (
    <View
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: look.background, alignItems: 'center', justifyContent: 'center',
        borderWidth: tone === 'teal' ? 2 : 0, borderColor: colors.teal }}>
      <Text style={{ color: look.foreground, fontWeight: '700', fontSize: size * 0.36 }}>{look.initials}</Text>
    </View>
  );
}

/** Top bar: who is signed in and in what role. */
export function AppHeader({ name, subtitle, management, seed, right }: { name: string; subtitle: string; management?: boolean; seed?: string; right?: ReactNode }) {
  return (
    <View style={styles.header} accessibilityRole="header">
      <Avatar name={name || '?'} seed={seed} tone={management ? 'teal' : 'primary'} />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ink }} numberOfLines={1}>{name}</Text>
        <Text style={{ fontSize: 14, color: management ? colors.teal : colors.muted, fontWeight: management ? '600' : '400' }} numberOfLines={1}>{subtitle}</Text>
      </View>
      {right}
    </View>
  );
}

/** An icon button in the top bar, with an optional count. */
export function HeaderButton({ icon, label, badge = 0, onPress }: { icon: IconName; label: string; badge?: number; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={4} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={24} />
      {badge > 0 ? (
        <View style={{ position: 'absolute', top: 2, right: 0, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: colors.onSolid, fontSize: 11, fontWeight: '700' }}>{badge > 99 ? '99+' : badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** The other screens of a tab, side by side under its title. A count says something there is waiting. */
export function Shortcuts({ items }: { items: readonly { label: string; icon: IconName; count?: number; onPress: () => void }[] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
      {items.map((x) => (
        <Pressable key={x.label} accessibilityRole="button" accessibilityLabel={x.count ? `${x.label}, ${x.count} waiting` : x.label} onPress={x.onPress}
          style={({ pressed }) => [{ flex: 1, minHeight: 64, alignItems: 'center', justifyContent: 'center', gap: 4, padding: 8, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card }, pressed && { opacity: 0.85 }]}>
          <Icon name={x.icon} color={colors.accent} size={20} />
          <Text style={{ color: colors.ink, fontSize: 12, fontWeight: '600', textAlign: 'center' }}>{x.label}{x.count ? ` (${x.count})` : ''}</Text>
        </Pressable>
      ))}
    </View>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'success' | 'danger' | 'dangerOutline' | 'ghost';
const buttonColors = (): Record<ButtonVariant, { bg: string; fg: string; border?: string }> => ({
  primary: { bg: colors.primary, fg: colors.onPrimary },
  secondary: { bg: colors.card, fg: colors.ink, border: colors.outline },
  success: { bg: colors.ok, fg: colors.onSolid },
  danger: { bg: colors.danger, fg: colors.onSolid },
  dangerOutline: { bg: colors.card, fg: colors.danger, border: colors.danger },
  ghost: { bg: 'transparent', fg: colors.accent },
});

export function Button({
  title, onPress, variant = 'primary', disabled, large, icon, busy,
}: { title: string; onPress: () => void; variant?: ButtonVariant; disabled?: boolean; large?: boolean; icon?: IconName; busy?: boolean }) {
  const v = buttonColors()[variant];
  const press = usePressScale();
  return (
    <Animated.View style={press.style}>
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      onPress={() => { Keyboard.dismiss(); onPress(); }}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: v.bg, borderColor: v.border ?? v.bg, borderWidth: v.border ? 1.5 : 0 },
        large ? { minHeight: 60, borderRadius: 30 } : null,
        pressed && { opacity: 0.85 },
        (disabled || busy) && { opacity: 0.5 },
      ]}
    >
      {busy ? <ActivityIndicator color={v.fg} /> : icon ? <Icon name={icon} size={large ? 24 : 18} color={v.fg} /> : null}
      <Text style={[styles.buttonText, { color: v.fg }, large ? { fontSize: 20 } : null]}>{title}</Text>
    </Pressable>
    </Animated.View>
  );
}

export function Field({ label, error, hint, ...p }: TextInputProps & { label: string; error?: string; hint?: string }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput {...p} accessibilityLabel={label} placeholderTextColor={colors.muted} style={[styles.input, p.multiline ? { minHeight: 72, textAlignVertical: 'top' } : null]} />
      {hint && !error ? <Text style={styles.hint}>{hint}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/** Phone field with a fixed "+91" in front: people type the 10 digits; a pasted +91 / 0 / 91 is tidied on leaving the box. */
export function PhoneField({ label = 'Phone number', value, onChange, error, hint, autoComplete }: {
  label?: string; value: string; onChange: (v: string) => void; error?: string; hint?: string; autoComplete?: TextInputProps['autoComplete'];
}) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
        <View style={{ justifyContent: 'center', paddingHorizontal: 12, backgroundColor: colors.subtle, borderWidth: 1, borderColor: colors.outline, borderRightWidth: 0, borderTopLeftRadius: 12, borderBottomLeftRadius: 12 }}>
          <Text style={{ color: colors.muted, fontWeight: '600' }}>+91</Text>
        </View>
        <TextInput
          accessibilityLabel={label}
          keyboardType="phone-pad"
          autoComplete={autoComplete ?? 'username'}
          placeholder="98765 43210"
          placeholderTextColor={colors.muted}
          value={value}
          onChangeText={onChange}
          onBlur={() => onChange(tidyLocalPhone(value))}
          style={[styles.input, { flex: 1, borderTopLeftRadius: 0, borderBottomLeftRadius: 0 }]}
        />
      </View>
      {hint && !error ? <Text style={styles.hint}>{hint}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

export const ErrorBanner = ({ message, onRetry }: { message?: string | null; onRetry?: () => void }) =>
  message ? (
    <View accessibilityRole="alert" style={styles.banner}>
      <Icon name="alert-circle" size={18} color={colors.danger} />
      <Text style={{ color: colors.onDangerBg, flex: 1 }}>{message}</Text>
      {onRetry ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={onRetry} hitSlop={12}>
          <Text style={{ color: colors.onDangerBg, fontWeight: '700', textDecorationLine: 'underline' }}>Try again</Text>
        </Pressable>
      ) : null}
    </View>
  ) : null;

/** Top-left way back for screens that open on top of the tabs. */
export const BackLink = ({ onPress }: { onPress: () => void }) => (
  <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onPress} hitSlop={8}
    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', minHeight: 40, paddingRight: 12 }}>
    <Icon name="chevron-back" color={colors.accent} />
    <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 16 }}>Back</Text>
  </Pressable>
);

export const Loading = () => (
  <View style={styles.center}><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View>
);

export const Empty = ({ title, hint, icon = 'checkmark-done-circle-outline' }: { title: string; hint?: string; icon?: IconName }) => (
  <View style={styles.empty}>
    <Icon name={icon} size={28} color={colors.muted} />
    <Text style={{ fontWeight: '600', color: colors.ink, marginTop: 6 }}>{title}</Text>
    {hint ? <Text style={{ color: colors.muted, marginTop: 4, textAlign: 'center' }}>{hint}</Text> : null}
  </View>
);

export const Card = ({ children, tone }: { children: ReactNode; tone?: 'danger' | 'primary' }) => (
  <View style={[styles.card, tone === 'danger' ? { borderColor: colors.danger } : tone === 'primary' ? { borderColor: colors.accent, borderWidth: 2 } : null]}>{children}</View>
);

export type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'neutral';
export const tones = (): Record<Tone, { bg: string; fg: string; strong: string }> => ({
  ok: { bg: colors.okBg, fg: colors.onOkBg, strong: colors.ok },
  bad: { bg: colors.dangerBg, fg: colors.onDangerBg, strong: colors.danger },
  warn: { bg: colors.warnBg, fg: colors.onWarnBg, strong: colors.warn },
  info: { bg: colors.infoBg, fg: colors.onPrimarySoft, strong: colors.accent },
  neutral: { bg: colors.subtle, fg: colors.muted, strong: colors.ink },
});
const TONE_ICON: Partial<Record<Tone, IconName>> = { ok: 'checkmark-circle', bad: 'alert-circle', warn: 'time' };

/** Small coloured label with words (and an icon for status tones). */
export function Badge({ text, tone = 'neutral', icon }: { text: string; tone?: Tone; icon?: IconName | null }) {
  const t = tones()[tone];
  const name = icon === null ? undefined : (icon ?? TONE_ICON[tone]);
  return (
    <View style={{ backgroundColor: t.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      {name ? <Icon name={name} size={13} color={t.fg} /> : null}
      <Text style={{ color: t.fg, fontSize: 12, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

/** Horizontal progress bar with an accessible value. */
export function ProgressBar({ done, total, label, color }: { done: number; total: number; label: string; color?: string }) {
  const pct = total <= 0 ? 0 : Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: pct }}>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' }}>
        <View style={{ width: `${pct}%`, height: 8, backgroundColor: color ?? (pct === 100 ? colors.ok : colors.teal) }} />
      </View>
    </View>
  );
}

/** Overview tile: label, big number, one line that explains the number. */
export function StatCard({ label, value, caption, tone = 'neutral', onPress }: { label: string; value: string | number; caption?: string; tone?: Tone; onPress?: () => void }) {
  const body = (
    <>
      <Text style={{ fontSize: 13, fontWeight: '600', color: colors.muted }}>{label}</Text>
      <Text style={{ fontSize: 30, fontWeight: '800', color: tones()[tone].strong, marginTop: 6 }}>{value}</Text>
      {caption ? <Text style={{ fontSize: 12, color: tone === 'bad' ? colors.danger : colors.muted, marginTop: 2 }}>{caption}</Text> : null}
    </>
  );
  const style = [styles.card, { flex: 1, minWidth: 140, marginBottom: 0 }];
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${value}. ${caption ?? ''}`} onPress={onPress} style={style}>{body}</Pressable>
  ) : (
    <View accessible accessibilityLabel={`${label}: ${value}. ${caption ?? ''}`} style={style}>{body}</View>
  );
}

/** Compact variant used inside cards. */
export function StatTile({ value, label, tone = 'neutral' }: { value: number | string; label: string; tone?: Tone }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flex: 1, minWidth: 90, backgroundColor: colors.subtle, borderRadius: 14, padding: 12 }}>
      <Text style={{ fontSize: 20, fontWeight: '800', color: tones()[tone].strong }}>{value}</Text>
      <Text style={{ fontSize: 12, color: colors.muted }}>{label}</Text>
    </View>
  );
}

export const Grid = ({ children }: { children: ReactNode }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 16 }}>{children}</View>
);

/** Tappable alert strip, e.g. "3 waiting for your decision". */
export function Banner({ title, detail, tone, icon, onPress }: { title: string; detail?: string; tone: Tone; icon: IconName; onPress?: () => void }) {
  const t = tones()[tone];
  return (
    <Pressable accessibilityRole={onPress ? 'button' : 'summary'} onPress={onPress} disabled={!onPress}
      style={{ backgroundColor: t.bg, borderRadius: 20, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 }}>
      <Icon name={icon} size={24} color={t.fg} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.fg, fontWeight: '700', fontSize: 16 }}>{title}</Text>
        {detail ? <Text style={{ color: t.fg, marginTop: 2 }}>{detail}</Text> : null}
      </View>
      {onPress ? <Icon name="chevron-forward" size={20} color={t.fg} /> : null}
    </Pressable>
  );
}

/** Two to four mutually exclusive options in a pill track. */
export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.subtle, borderRadius: 999, padding: 4, marginBottom: 16 }} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(o.value)}
            style={{ flex: 1, minHeight: 44, justifyContent: 'center', borderRadius: 999, backgroundColor: on ? colors.card : 'transparent', alignItems: 'center' }}>
            <Text style={{ fontWeight: '700', fontSize: 13, color: on ? colors.accent : colors.muted }} numberOfLines={1}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Selectable pill. The tick shows what is on, so a row of them reads like checkboxes. */
export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const press = usePressScale(0.94);
  return (
    <Animated.View style={press.style}>
      <Pressable accessibilityRole="button" accessibilityState={{ selected }} accessibilityLabel={label} onPress={onPress} onPressIn={press.onPressIn} onPressOut={press.onPressOut}
        style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: selected ? colors.primary : colors.outline, backgroundColor: selected ? colors.primary : colors.card }}>
        <Text style={{ color: selected ? colors.onPrimary : colors.ink, fontWeight: '600', fontSize: 14 }}>{selected ? `✓ ${label}` : label}</Text>
      </Pressable>
    </Animated.View>
  );
}

/** Wraps onto more lines, so no choice hides off the side of the screen. */
export const ChipRow = ({ children }: { children: ReactNode }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 12 }}>{children}</View>
);

/** Row in a settings-style list. */
export function ListRow({ title, detail, icon, onPress }: { title: string; detail?: string; icon: IconName; onPress: () => void }) {
  const press = usePressScale(0.98);
  return (
    <Animated.View style={press.style}>
    <Pressable accessibilityRole="button" onPress={onPress} onPressIn={press.onPressIn} onPressOut={press.onPressOut} style={({ pressed }) => [styles.card, { flexDirection: 'row', alignItems: 'center', gap: 14 }, pressed && { opacity: 0.85 }]}>
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} color={colors.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>{title}</Text>
        {detail ? <Text style={{ color: colors.muted, marginTop: 2 }}>{detail}</Text> : null}
      </View>
      <Icon name="chevron-forward" color={colors.muted} />
    </Pressable>
    </Animated.View>
  );
}

export const Title = ({ children, overline }: { children: ReactNode; overline?: string }) => (
  <View style={{ marginBottom: 16 }}>
    {overline ? <Text style={{ color: colors.muted, fontWeight: '600', fontSize: 14, marginBottom: 2 }}>{overline}</Text> : null}
    <Text style={styles.title} accessibilityRole="header">{children}</Text>
  </View>
);

export const SectionTitle = ({ children, right }: { children: ReactNode; right?: ReactNode }) => (
  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, marginBottom: 10 }}>
    <Text style={{ fontWeight: '700', fontSize: 20, color: colors.ink }} accessibilityRole="header">{children}</Text>
    {right}
  </View>
);

/** "label ........ value" line used in detail boxes. */
export const InfoLine = ({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 3 }}>
    <Text style={{ color: colors.muted }}>{label}</Text>
    <Text style={{ color: valueColor ?? colors.ink, fontFamily: mono, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
  </View>
);

export const Quote = ({ children }: { children: ReactNode }) => (
  <View style={{ backgroundColor: colors.subtle, borderRadius: 12, padding: 12, marginVertical: 8 }}>
    <Text style={{ color: colors.ink }}>“{children}”</Text>
  </View>
);

const makeStyles = () => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12, backgroundColor: colors.card, borderBottomWidth: 1, borderBottomColor: colors.line },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  title: { fontSize: 28, fontWeight: '800', color: colors.ink },
  label: { fontSize: 14, fontWeight: '600', color: colors.ink, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: colors.outline, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.card },
  hint: { fontSize: 12, color: colors.muted, marginTop: 4 },
  error: { fontSize: 12, color: colors.danger, marginTop: 4 },
  button: { minHeight: 48, borderRadius: 24, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, marginTop: 4 },
  buttonPrimary: { backgroundColor: colors.primary },
  buttonSecondary: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.outline },
  buttonText: { color: colors.onPrimary, fontWeight: '700', fontSize: 16 },
  banner: { backgroundColor: colors.dangerBg, padding: 12, borderRadius: 12, marginBottom: 12, flexDirection: 'row', gap: 8, alignItems: 'center' },
  empty: { alignItems: 'center', justifyContent: 'center', paddingVertical: 28, paddingHorizontal: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.outline, borderRadius: 20, marginBottom: 12 },
  card: { backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 18, marginBottom: 12 },
});
export const styles = makeStyles();

/** Switch every colour at once (light or dark). Components read `colors` and `styles` while rendering, so remount after calling this. */
export function applyPalette(p: Palette): void {
  Object.assign(colors, p);
  Object.assign(styles, makeStyles());
}

/** Password input with a show/hide toggle. */
export function PasswordField({ label, error, hint, ...p }: TextInputProps & { label: string; error?: string; hint?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={styles.label}>{label}</Text>
      <View>
        <TextInput {...p} secureTextEntry={!shown} autoCapitalize="none" autoCorrect={false} accessibilityLabel={label}
          placeholderTextColor={colors.muted} style={[styles.input, { paddingRight: 64 }]} />
        <Pressable onPress={() => setShown((v) => !v)} accessibilityRole="button" accessibilityLabel={shown ? `Hide ${label}` : `Show ${label}`}
          style={{ position: 'absolute', right: 0, top: 0, bottom: 0, justifyContent: 'center', paddingHorizontal: 14 }}>
          <Text style={{ color: colors.accent, fontWeight: '600' }}>{shown ? 'Hide' : 'Show'}</Text>
        </Pressable>
      </View>
      {hint && !error ? <Text style={styles.hint}>{hint}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}
