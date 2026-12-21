import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import type { Services } from '@arna/services';
import { defaultServices } from './services';

/** At most this many reports while the app is open, so a loop of errors cannot flood the database. */
const MAX_PER_RUN = 20;
let sent = 0;
let currentScreen: string | null = null;

/** The root layout keeps this up to date, so a report says which screen it came from. */
export function setErrorScreen(path: string | null): void {
  currentScreen = path;
}

function describe(err: unknown): { message: string; stack: string | null } {
  if (err instanceof Error) return { message: `${err.name}: ${err.message}`, stack: err.stack ?? null };
  if (typeof err === 'string') return { message: err, stack: null };
  try { return { message: JSON.stringify(err) ?? String(err), stack: null }; } catch { return { message: String(err), stack: null }; }
}

const platform = () => [Device.modelName, `${Platform.OS} ${Platform.Version}`].filter(Boolean).join(', ').slice(0, 120);

/**
 * Sends one error to the Admin's list (web: Audit log > App errors). Only the error, the screen and the phone type go
 * out: never what was typed. Signed out, nothing is sent. Never throws.
 */
export function reportError(err: unknown, extra?: string | null, services: Services = defaultServices): void {
  if (sent >= MAX_PER_RUN) return;
  sent++;
  const { message, stack } = describe(err);
  services.appErrors.report({
    app: 'phone',
    message,
    stack: [stack, extra].filter(Boolean).join('\n--\n') || null,
    screen: currentScreen,
    appVersion: Constants.expoConfig?.version ?? null,
    platform: platform(),
  }).catch(() => undefined);
}

let installed = false;

/** Errors nobody caught. The app's usual crash handling still runs afterwards. */
export function installErrorReporting(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as {
    ErrorUtils?: { getGlobalHandler: () => (e: unknown, fatal?: boolean) => void; setGlobalHandler: (h: (e: unknown, fatal?: boolean) => void) => void };
    HermesInternal?: { enablePromiseRejectionTracker?: (o: { allRejections: boolean; onUnhandled: (id: number, e: unknown) => void }) => void };
  };
  const previous = g.ErrorUtils?.getGlobalHandler();
  g.ErrorUtils?.setGlobalHandler((e, fatal) => {
    reportError(e, fatal ? 'fatal' : null);
    previous?.(e, fatal);
  });
  // A promise that failed with no handler. Only in release builds: in development the red-box tools keep their own tracker.
  if (!__DEV__) g.HermesInternal?.enablePromiseRejectionTracker?.({ allRejections: true, onUnhandled: (_id, e) => reportError(e, 'unhandled promise') });
}
