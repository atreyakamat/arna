import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { BRAND } from '@arna/shared';

// Shown before the theme is loaded, so it uses the fixed brand black, white and gold.
const BLACK = BRAND.onyx;
const GOLD = BRAND.gold;

/** What the app shows while it restores the sign-in, and when it cannot reach the server to do that. */
export function StartScreen({ onRetry, onSignOut }: Readonly<{ onRetry?: () => void; onSignOut?: () => void }>) {
  return (
    <View style={{ flex: 1, backgroundColor: BLACK, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 }}>
      <Image source={require('../../assets/splash-icon.png')} style={{ width: 160, height: 160 }} resizeMode="contain" />
      {onRetry ? (
        <>
          <Text accessibilityRole="alert" style={{ color: '#FFFFFF', fontSize: 20, fontWeight: '700', textAlign: 'center' }}>Could not connect</Text>
          <Text style={{ color: '#D6D3CD', textAlign: 'center' }}>Check your internet and try again. You are still signed in.</Text>
          <Pressable accessibilityRole="button" onPress={onRetry} style={{ backgroundColor: GOLD, borderRadius: 24, minHeight: 48, paddingHorizontal: 32, justifyContent: 'center' }}>
            <Text style={{ color: BLACK, fontWeight: '700', fontSize: 16 }}>Try again</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={onSignOut} style={{ minHeight: 48, justifyContent: 'center' }}>
            <Text style={{ color: GOLD, fontWeight: '600' }}>Sign out</Text>
          </Pressable>
        </>
      ) : <ActivityIndicator color={GOLD} accessibilityLabel="Opening Arna One" />}
    </View>
  );
}
