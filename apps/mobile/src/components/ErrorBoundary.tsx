import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { Button, colors } from './ui';
import { reportError } from '../errorReporting';

/** Last-resort guard so a rendering bug shows a message instead of a crash. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error', error, info.componentStack);
    reportError(error, info.componentStack ?? null);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View accessibilityRole="alert" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.bg }}>
        <Text style={{ fontSize: 18, fontWeight: '600', marginBottom: 8, color: colors.ink }}>Something went wrong</Text>
        <Button title="Try again" onPress={() => this.setState({ failed: false })} />
      </View>
    );
  }
}
