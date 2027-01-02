/// <reference types="node" />
// Static guards over both apps' source: the classes of mistakes that turn user-typed text into code
// or leak secrets into a client bundle.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (['node_modules', 'dist', '.expo', 'android', 'ios', '.git'].includes(n)) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}
const files = [...walk(join(root, 'apps')), ...walk(join(root, 'packages'))];
const read = (f: string) => readFileSync(f, 'utf8');

describe('static security guards', () => {
  it('scans a realistic number of files', () => expect(files.length).toBeGreaterThan(50));

  it('never renders raw HTML or evaluates strings', () => {
    const bad = files.filter((f) => /dangerouslySetInnerHTML|\binnerHTML\s*=|\beval\(|new Function\(|document\.write\(/.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('never puts a service-role or secret key in client code', () => {
    const bad = files.filter((f) => /service_role|SERVICE_ROLE|sb_secret_|BEGIN PRIVATE KEY/.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('only EXPO_PUBLIC_/VITE_ variables are read by app code (no secret env in bundles)', () => {
    const offenders: string[] = [];
    for (const f of files.filter((x) => x.includes('/apps/'))) {
      for (const m of read(f).matchAll(/process\.env\.(\w+)|import\.meta\.env\.(\w+)/g)) {
        const name = m[1] ?? m[2]!;
        if (!/^(EXPO_PUBLIC_|VITE_|NODE_ENV$|MODE$|DEV$|PROD$|BASE_URL$)/.test(name)) offenders.push(`${f}: ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('logs no passwords or tokens', () => {
    const bad = files.filter((f) => /console\.(log|info|debug)\([^)]*(password|token|access_token|refresh_token)/i.test(read(f)));
    expect(bad).toEqual([]);
  });

  it('migrations never grant execute to anon or PUBLIC on API functions', () => {
    const dir = join(root, 'supabase', 'migrations');
    const sql = readdirSync(dir).sort().map((f) => read(join(dir, f))).join('\n');
    expect(sql).not.toMatch(/grant\s+execute\s+on\s+(all\s+functions|function)[^;]*\bto\s+(public|anon)\b/i);
  });
});

describe('mobile navigation matches the shared tab list', () => {
  it('every tab in mobileTabsFor has a route file and every Tabs.Screen is listed', async () => {
    const { mobileTabsFor } = await import('@arna/shared');
    for (const [group, role] of [['(employee)', 'employee'], ['(management)', 'admin']] as const) {
      const layout = read(join(root, 'apps', 'mobile', 'app', group, '_layout.tsx'));
      // a screen with href: null has a route and no tab of its own (old addresses, the bell and the gear)
      const screens = [...layout.matchAll(/Tabs\.Screen name="([\w-]+)"[^\n]*/g)].filter((m) => !m[0].includes('href: null')).map((m) => m[1]);
      expect(screens).toEqual([...mobileTabsFor(role)]);
    }
  });
});

describe('mobile app opens on a real screen', () => {
  // The app launches at "/", which has no screen of its own: without app/index.tsx the phone shows "Unmatched Route".
  const app = join(root, 'apps', 'mobile', 'app');
  const exists = (p: string) => { try { return statSync(p).isFile(); } catch { return false; } };

  it('has an index route that sends each session state to an existing screen', () => {
    expect(exists(join(app, 'index.tsx'))).toBe(true);
    const src = read(join(app, 'index.tsx'));
    const targets = Object.fromEntries([...src.matchAll(/'?([\w-]+)'?: '\/([\w-]+)'/g)].map((m) => [m[1], m[2]]));
    expect(Object.keys(targets).sort()).toEqual(['change-password', 'employee', 'management', 'mfa', 'sign-in']);
    const groups: Record<string, string> = { 'sign-in': '(auth)', 'change-password': '(auth)', mfa: '(auth)', employee: '(employee)', management: '(management)' };
    for (const [state, screen] of Object.entries(targets)) {
      expect(exists(join(app, groups[state]!, `${screen}.tsx`)), `${state} -> /${screen}`).toBe(true);
    }
  });
});

describe('mobile builds are connected to the real backend', () => {
  // EAS builds run on Expo's servers and do not see the GitHub workflow's env: without these in eas.json the APK
  // silently runs on built-in demo data. Public (publishable) values only, never a secret key.
  const eas = JSON.parse(read(join(root, 'apps', 'mobile', 'eas.json'))) as { build: Record<string, { env?: Record<string, string> }> };
  it.each(['development', 'preview'])('%s profile sets the Supabase URL and publishable key', (profile) => {
    const env = eas.build[profile]?.env ?? {};
    expect(env.EXPO_PUBLIC_SUPABASE_URL).toMatch(/^https:\/\/[a-z0-9]+\.supabase\.co$/);
    expect(env.EXPO_PUBLIC_SUPABASE_ANON_KEY).toMatch(/^sb_publishable_/);
    expect(Object.keys(env).every((k) => k.startsWith('EXPO_PUBLIC_'))).toBe(true);
  });
});

describe('mobile tab bar grows with the system bar', () => {
  // A fixed tab bar height squashed the icons under the Android navigation bar / tablet taskbar.
  it.each(['(employee)', '(management)'])('%s layout uses useTabBarStyle, no fixed height', (group) => {
    const layout = read(join(root, 'apps', 'mobile', 'app', group, '_layout.tsx'));
    expect(layout).toContain('useTabBarStyle()');
    expect(layout).not.toMatch(/tabBarStyle:\s*\{[^}]*height/);
  });
});

describe('phone: permissions up front, people management, live screens', () => {
  const mobile = join(root, 'apps', 'mobile');
  it('the Set up your phone screen exists and is reachable only when signed in', () => {
    expect(statSync(join(mobile, 'app', 'permissions.tsx')).isFile()).toBe(true);
    expect(read(join(mobile, 'app', '_layout.tsx'))).toMatch(/guard=\{route === 'employee' \|\| route === 'management'\}>\s*<Stack\.Screen name="permissions"/);
  });
  it('first sign-in on a phone goes through the permissions screen, once', () => {
    const index = read(join(mobile, 'app', 'index.tsx'));
    expect(index).toContain("'/permissions'");
    expect(index).toContain('setupDone');
  });
  it('a refused permission never blocks the app: Continue is always offered', () => {
    expect(read(join(mobile, 'src', 'screens', 'Permissions.tsx'))).toMatch(/Continue without allowing/);
  });
  it.each(['person', 'add-person'])('management can reach the %s screen from People', (name) => {
    expect(statSync(join(mobile, 'app', '(management)', 'people', `${name}.tsx`)).isFile()).toBe(true);
    // and the address it had under More still leads there
    expect(read(join(mobile, 'app', '(management)', 'more', `${name}.tsx`))).toContain(`/people/${name}`);
  });
  it('screens refresh themselves from the live feed and a 30 s safety poll', () => {
    const hook = read(join(mobile, 'src', 'useAsync.ts'));
    expect(hook).toContain('services.live.subscribe');
    expect(hook).toContain('POLL_MS');
  });
});
