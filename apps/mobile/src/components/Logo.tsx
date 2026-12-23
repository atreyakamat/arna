import { Image, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { colors } from './ui';

const light = require('../../assets/brand/symbol-light.png');
const dark = require('../../assets/brand/symbol-dark.png');
const lockupLight = require('../../assets/brand/lockup-light.png');
const lockupDark = require('../../assets/brand/lockup-dark.png');

/** The whole Arna Luxury Living logo, for sign-in. The artwork is 1269 x 1500. */
export function CompanyLogo({ width = 150 }: { width?: number }) {
  const { mode } = useTheme();
  return (
    <Image source={mode === 'dark' ? lockupDark : lockupLight} style={{ width, height: width * 1.18, alignSelf: 'center' }} resizeMode="contain"
      accessible accessibilityLabel="Arna Luxury Living" accessibilityIgnoresInvertColors />
  );
}

/** A slim strip that puts the company on every screen. */
export function BrandStrip() {
  const { mode } = useTheme();
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Arna Luxury Living"
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 6 }}>
      <Image source={mode === 'dark' ? dark : light} style={{ width: 16, height: 16 }} resizeMode="contain" accessibilityIgnoresInvertColors />
      <Text style={{ fontSize: 10, letterSpacing: 2, color: colors.muted }}>ARNA LUXURY LIVING</Text>
    </View>
  );
}

/** Arna One mark (Onyx strokes on light screens, Ivory strokes on dark ones) with the name beside it. */
export default function Logo({ size = 32, showName = true, descriptor = false }: { size?: number; showName?: boolean; descriptor?: boolean }) {
  const { mode } = useTheme();
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Arna One" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Image source={mode === 'dark' ? dark : light} style={{ width: size, height: size }} resizeMode="contain" accessibilityIgnoresInvertColors />
      {showName ? (
        <View>
          <Text style={{ fontSize: size * 0.62, fontWeight: '700', color: colors.ink }}>Arna <Text style={{ color: colors.accent }}>One</Text></Text>
          {descriptor ? <Text style={{ fontSize: 11, letterSpacing: 1.6, color: colors.muted, textTransform: 'uppercase' }}>Workforce Management</Text> : null}
        </View>
      ) : null}
    </View>
  );
}
