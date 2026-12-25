import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { mapDbError } from './supabase';

// 25 Dec 2026 (phone test, E3): in aeroplane mode screens said "Something went wrong". This asks the real client library
// with a fetch that fails the way a phone and a browser fail, and checks what the person is told.
describe('no signal reads as "No internet", not "Something went wrong"', () => {
  it.each(['Network request failed', 'Failed to fetch', 'fetch failed'])('%s', async (message) => {
    const client = createClient('http://localhost:1', 'test-key', {
      global: { fetch: () => Promise.reject(new TypeError(message)) },
    });
    const read = await client.from('shifts').select('id');
    const call = await client.rpc('my_checklist');
    expect(mapDbError(read.error!).code).toBe('OFFLINE');
    expect(mapDbError(call.error!).code).toBe('OFFLINE');
  }, 30_000);

  it('an answer from the database keeps its own meaning', () => {
    expect(mapDbError({ code: '42501', message: 'fetch failed' }).code).toBe('FORBIDDEN');
  });
});
