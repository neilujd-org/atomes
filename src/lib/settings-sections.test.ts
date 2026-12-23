import { describe, expect, it } from 'vitest';
import { oldSettingsTarget } from './settings-sections';

describe('oldSettingsTarget', () => {
  it('opens the section that an old hash named', () => {
    expect(oldSettingsTarget('#profile-title')).toBe('/settings/profile');
    expect(oldSettingsTarget('#account-title')).toBe('/settings/account');
  });

  it('keeps the list for no hash, a row of the list, or an unknown hash', () => {
    expect(oldSettingsTarget('')).toBeUndefined();
    expect(oldSettingsTarget('#reading-title')).toBeUndefined();
    expect(oldSettingsTarget('#admin-title')).toBeUndefined();
    expect(oldSettingsTarget('#profile')).toBeUndefined();
  });

  it('never builds an address from the hash', () => {
    expect(oldSettingsTarget('#//evil.test-title')).toBeUndefined();
    expect(oldSettingsTarget('#../admin-title')).toBeUndefined();
    expect(oldSettingsTarget('#constructor-title')).toBeUndefined();
  });
});
