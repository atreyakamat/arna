import { describe, expect, it, vi } from 'vitest';
import { createSharedFlag } from './sharedFlag';

function source(initial: Promise<boolean>) {
  let push: (v: boolean) => void = () => undefined;
  const read = vi.fn(() => initial);
  const listen = vi.fn((cb: (v: boolean) => void) => { push = cb; return { remove: vi.fn() }; });
  return { read, listen, push: (v: boolean) => push(v) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('a device setting read once and shared by every component', () => {
  it('asks the device once and listens once, however many components use it', async () => {
    const s = source(Promise.resolve(false));
    const flag = createSharedFlag(s);
    for (let i = 0; i < 30; i++) flag.subscribe(() => undefined);
    await tick();
    expect(s.read).toHaveBeenCalledTimes(1);
    expect(s.listen).toHaveBeenCalledTimes(1);
    expect(flag.get()).toBe(false);
  });
  it('until the device answers, it reports the safe value (no motion)', () => {
    const flag = createSharedFlag(source(new Promise<boolean>(() => undefined)));
    flag.subscribe(() => undefined);
    expect(flag.get()).toBe(true);
    expect(flag.known()).toBe(false);
  });
  it('tells every subscriber when the setting changes, and nobody after they leave', async () => {
    const s = source(Promise.resolve(false));
    const flag = createSharedFlag(s);
    const a = vi.fn(); const b = vi.fn();
    flag.subscribe(a); const leave = flag.subscribe(b);
    await tick();
    a.mockClear(); b.mockClear();
    leave();
    s.push(true);
    expect(flag.get()).toBe(true);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).not.toHaveBeenCalled();
  });
  it('the same value again notifies nobody', async () => {
    const s = source(Promise.resolve(true));
    const flag = createSharedFlag(s);
    const a = vi.fn();
    flag.subscribe(a);
    await tick();
    a.mockClear();
    s.push(true);
    expect(a).not.toHaveBeenCalled();
  });
  it('if the device cannot answer, motion stays on as before', async () => {
    const flag = createSharedFlag(source(Promise.reject(new Error('no'))));
    flag.subscribe(() => undefined);
    await tick();
    expect(flag.get()).toBe(false);
    expect(flag.known()).toBe(true);
  });
  it('nothing is asked until a component first uses it', () => {
    const s = source(Promise.resolve(false));
    createSharedFlag(s);
    expect(s.read).not.toHaveBeenCalled();
  });
});
