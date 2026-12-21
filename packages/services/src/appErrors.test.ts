import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';

describe('app error reports (in-memory adapter mirrors 0047)', () => {
  it('signed-in apps report, repeats within the hour are counted, only the Admin reads them', async () => {
    let t = Date.parse('2026-12-21T10:00:00+05:30');
    const s = createInMemoryServices({ seed: 'full', now: () => t });
    const as = async (who: 'admin' | 'superUser' | 'employee') => {
      await s.auth.signOut();
      await s.auth.signIn(DEMO_ACCOUNTS[who].phone, DEMO_ACCOUNTS[who].password);
    };

    await s.appErrors.report({ app: 'web', message: 'Before sign-in' }); // dropped quietly, never throws
    await as('employee');
    await s.appErrors.report({ app: 'phone', message: 'Network request failed', screen: '/today?x=1', platform: 'android 15', appVersion: '1.0.0' });
    t += 10 * 60_000;
    await s.appErrors.report({ app: 'phone', message: 'Network request failed', screen: '/today' });
    await s.appErrors.report({ app: 'phone', message: '   ' });
    await expect(s.appErrors.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    t += 2 * 3_600_000;
    await s.appErrors.report({ app: 'phone', message: 'Network request failed', screen: '/today' });

    await as('superUser');
    await expect(s.appErrors.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await as('admin');
    const list = await s.appErrors.list();
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ times: 2, screen: '/today', personName: 'Demo Employee', platform: 'android 15' });
    expect(list[0]).toMatchObject({ times: 1 });
  });
});
