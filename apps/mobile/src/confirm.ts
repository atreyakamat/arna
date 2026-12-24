import { Alert, Platform } from 'react-native';

/** Asks before something that is hard to take back. */
export function confirm(title: string, message: string, action: string, run: () => void): void {
  if (Platform.OS === 'web') {
    // react-native-web has no Alert
    if ((globalThis as unknown as { confirm: (m: string) => boolean }).confirm(`${title}\n${message}`)) run();
    return;
  }
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: action, onPress: run }]);
}
