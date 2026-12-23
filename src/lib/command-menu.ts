// The command menu (⌘K, ATO-267): the screens of the frame, and the Series and
// books it is given, filtered by the typed words. Pure; the island
// src/islands/CommandMenu.tsx draws it, and gives no Series or book yet (part 2).
import { fold } from './library/browse';
import { t } from './i18n/i18n';
import { sectionTitle, type SettingsSection } from './settings-sections';

export interface MenuEntry {
  kind: 'screen' | 'section' | 'series' | 'book' | 'search';
  label: string;
  // Under the label: "Settings" for a section of Settings.
  detail?: string;
  href: string;
  // Folded text the typed words are looked for in.
  searched: string;
}

// A Library holds hundreds of books: the menu lists the first ones found.
const mostFound = 30;

// The sections of Settings with their own page (ATO-264). Not New Volume alerts:
// its row shows only when the instance sends pushes, which only the page script knows.
const sections: SettingsSection[] = ['account', 'display', 'invite', 'data', 'profile', 'experimental', 'about'];

// The screens of the frame (AppShell), in the sidebar order, then the sections of
// Settings. The admin panel only for an Admin (ADR 0020): the entry is a link,
// the panel checks the role itself.
export function menuScreens(admin: boolean): MenuEntry[] {
  const screens: [string, string][] = [
    [t('nav.home'), '/'],
    [t('nav.library'), '/library'],
    [t('nav.new'), '/new'],
    [t('nav.to-buy'), '/to-buy'],
    [t('nav.statistics'), '/statistics'],
    [t('nav.check-book'), '/check?scan=1'],
    [t('nav.settings'), '/settings'],
    ...(admin ? [[t('admin.title'), '/admin'] as [string, string]] : []),
  ];
  const settings = t('nav.settings');
  return [
    ...screens.map(([label, href]): MenuEntry => ({ kind: 'screen', label, href, searched: fold(label) })),
    ...sections.map((section): MenuEntry => {
      const label = t(sectionTitle[section]);
      return { kind: 'section', label, detail: settings, href: `/settings/${section}`, searched: fold(`${label} ${settings}`) };
    }),
  ];
}

// With no words, the screens. Else the screens, sections, Series and books that
// hold every typed word: screens and sections in their
// order, then Series and books by title (Volumes in number order). With no
// Series or book found, the Search of the app (Check a book) with the same words.
export function menuEntries(words: string, screens: MenuEntry[], library: MenuEntry[], compare: (a: string, b: string) => number): MenuEntry[] {
  const wanted = fold(words).split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return screens.filter(({ kind }) => kind === 'screen');
  const matches = ({ searched }: MenuEntry) => wanted.every((word) => searched.includes(word));
  const kinds = ['series', 'book'];
  const found = library
    .filter(matches)
    .sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || compare(a.label, b.label) || compare(a.detail ?? '', b.detail ?? ''))
    .slice(0, mostFound);
  const typed = words.trim();
  const search: MenuEntry[] =
    found.length > 0 ? [] : [{ kind: 'search', label: t('menu.search', typed), href: `/check?mode=search&q=${encodeURIComponent(typed)}`, searched: '' }];
  return [...screens.filter(matches), ...found, ...search];
}
