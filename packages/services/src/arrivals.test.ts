import { describe, expect, it } from 'vitest';
import type { AppNotification } from '@arna/validation';
import { createArrivals, webRouteForNotification } from './arrivals';

const n = (id: string, readAt: string | null = null): AppNotification => ({ id, title: id, body: '', kind: 'general', entityId: null, flagged: false, readAt, createdAt: id });

describe('on-screen pop-ups', () => {
  it('stays quiet about what was already there, then reports each new one once, oldest first', () => {
    const arrivals = createArrivals();
    expect(arrivals([n('1')])).toEqual([]);
    expect(arrivals([n('3'), n('2'), n('1')]).map((x) => x.id)).toEqual(['2', '3']);
    expect(arrivals([n('3'), n('2'), n('1')])).toEqual([]);
  });
  it('skips ones already read', () => {
    const arrivals = createArrivals();
    arrivals([]);
    expect(arrivals([n('1', 'now')])).toEqual([]);
  });
  it('opens the matching web page', () => {
    expect(webRouteForNotification('leave_request')).toBe('/leave');
    expect(webRouteForNotification('item_message')).toBe('/tasks');
    expect(webRouteForNotification('attendance')).toBe('/today');
  });
});
