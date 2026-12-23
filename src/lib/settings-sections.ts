import type { MessageKey } from './i18n/i18n';

// The sections of Settings (ATO-264), each with its own page `/settings/<section>`,
// and its title: the title of its page and of its row in the list of `/settings`.
export const sectionTitle = {
  account: 'settings.account',
  alerts: 'settings.alerts',
  display: 'settings.display',
  invite: 'settings.invite',
  data: 'settings.your-data',
  profile: 'profile.title',
  experimental: 'settings.experimental',
  about: 'settings.about',
} as const satisfies Record<string, MessageKey>;
export type SettingsSection = keyof typeof sectionTitle;

export function isSettingsSection(value: unknown): value is SettingsSection {
  return typeof value === 'string' && Object.hasOwn(sectionTitle, value);
}

// The section that a hash of the old one-page Settings named (`#profile-title`),
// or none: the list. Only a page of the fixed list, never a path from the hash.
export function oldSettingsTarget(hash: string): string | undefined {
  const section = /^#([a-z]+)-title$/.exec(hash)?.[1];
  return isSettingsSection(section) ? `/settings/${section}` : undefined;
}
