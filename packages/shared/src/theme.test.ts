import { describe, expect, it } from 'vitest';
import { nextThemePreference, parseThemePreference, resolveTheme, THEME_PREFERENCES, themeLabel } from './theme';

describe('theme preference', () => {
  it('only accepts the three known values; anything else (null, junk, other types) becomes "system"', () => {
    for (const v of THEME_PREFERENCES) expect(parseThemePreference(v)).toBe(v);
    for (const bad of [null, undefined, '', 'Dark', 'blue', 42, {}, [], true]) expect(parseThemePreference(bad)).toBe('system');
  });
  it('system follows the device; light and dark ignore it', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
  it('the switch cycles system, light, dark, then back to system', () => {
    expect(nextThemePreference('system')).toBe('light');
    expect(nextThemePreference('light')).toBe('dark');
    expect(nextThemePreference('dark')).toBe('system');
  });
  it('has a plain label for each choice', () => {
    expect(THEME_PREFERENCES.map(themeLabel)).toEqual(['Match my device', 'Light', 'Dark']);
  });
});
