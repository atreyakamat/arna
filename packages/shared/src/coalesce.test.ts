import { describe, expect, it } from 'vitest';
import { coalesce } from './coalesce';

const deferred = () => { let resolve!: () => void; const p = new Promise<void>((r) => { resolve = r; }); return { p, resolve }; };

describe('coalesce: background refreshes never pile up', () => {
  it('runs straight away when nothing is running', async () => {
    let runs = 0;
    const go = coalesce(async () => { runs++; });
    await go();
    expect(runs).toBe(1);
  });
  it('calls while one is running collapse into exactly one more run after it', async () => {
    const gates = [deferred(), deferred()];
    let runs = 0;
    const go = coalesce(() => gates[runs++]!.p);
    const first = go();
    void go(); void go(); void go(); // three requests while the first is still running
    expect(runs).toBe(1);
    gates[0]!.resolve();
    await first;
    await Promise.resolve(); await Promise.resolve();
    expect(runs).toBe(2); // one catch-up run, so a change made mid-request is still picked up
    gates[1]!.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(runs).toBe(2);
  });
  it('a failed run still lets the next one through', async () => {
    let runs = 0;
    const go = coalesce(async () => { runs++; if (runs === 1) throw new Error('offline'); });
    await expect(go()).rejects.toThrow('offline');
    await go();
    expect(runs).toBe(2);
  });
});
