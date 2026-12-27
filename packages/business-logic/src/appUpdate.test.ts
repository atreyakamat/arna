import { describe, expect, it } from 'vitest';
import { updateRequired } from './appUpdate';

describe('required app update', () => {
  it('lets the app be used when there is nothing new', () => {
    expect(updateRequired({ pending: false, available: false })).toBe(false);
  });
  it('blocks when a newer version is on the server or already downloaded', () => {
    expect(updateRequired({ pending: false, available: true })).toBe(true);
    expect(updateRequired({ pending: true, available: false })).toBe(true);
  });
});
