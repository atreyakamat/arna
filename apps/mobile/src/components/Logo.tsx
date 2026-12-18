import { Image, Text, View } from 'react-native';
import { useTheme } from '../theme';
import { colors } from './ui';

const light = require('../../assets/brand/symbol-light.png');
const dark = require('../../assets/brand/symbol-dark.png');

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
