import { describe, expect, test } from 'vitest';
import { menuEntries, menuScreens, type MenuEntry } from './command-menu';
import { fold } from './library/browse';
import { compareText } from './i18n/i18n';

const compare = compareText('en');
// As the books and Series of the Library will come (part 2 of ATO-267).
const entry = (kind: MenuEntry['kind'], label: string, detail: string, href: string): MenuEntry => ({ kind, label, detail, href, searched: fold(`${label} ${detail}`) });
const library = [
  entry('book', 'One Piece', 'Volume 56 · Eiichirō Oda', '/book?work=wd%3AQ2'),
  entry('book', 'One Piece', 'Volume 9 · Eiichirō Oda', '/book?work=wd%3AQ1'),
  entry('series', 'One Piece', 'Series', '/series?isbn=9782723478991'),
  entry('book', 'La Horde du Contrevent', 'Alain Damasio', '/book?work=wd%3AQ3'),
];
const labels = (words: string, admin = false) => menuEntries(words, menuScreens(admin), library, compare).map(({ label }) => label);

describe('menuScreens', () => {
  test('lists the screens of the frame, and the admin panel for an Admin only', () => {
    const screens = (admin: boolean) => menuScreens(admin).filter(({ kind }) => kind === 'screen').map(({ href }) => href);
    expect(screens(false)).toEqual(['/', '/library', '/new', '/to-buy', '/statistics', '/check?scan=1', '/settings']);
    expect(screens(true)).toEqual([...screens(false), '/admin']);
  });

  test('then the sections of Settings with their own page, but New Volume alerts', () => {
    const sections = menuScreens(false).filter(({ kind }) => kind === 'section');
    expect(sections.map(({ href }) => href)).toEqual(['/settings/account', '/settings/display', '/settings/invite', '/settings/data', '/settings/profile', '/settings/experimental', '/settings/about']);
    expect(sections[0]).toMatchObject({ label: 'Account', detail: 'Settings' });
  });
});

describe('menuEntries', () => {
  test('with no words: the screens only, not the whole Library', () => {
    expect(labels('  ')).toEqual(['Home', 'Library', 'New & upcoming', 'To Buy', 'Statistics', 'Check a book', 'Settings']);
  });

  test('filters the screens and sections by every typed word, case aside; a screen found does not hide the Search', () => {
    expect(labels('display')).toEqual(['Display', 'Search for “display”']);
    expect(labels('settings').slice(0, 3)).toEqual(['Settings', 'Account', 'Display']);
    expect(labels('LIB')).toEqual(['Library', 'Search for “LIB”']);
    expect(labels('admin')).toEqual(['Search for “admin”']);
    expect(labels('admin', true)).toEqual(['Admin panel', 'Search for “admin”']);
  });

  test('lists Series before books, by title and Volume order', () => {
    const found = menuEntries('one piece', [], library, compare);
    expect(found.map(({ kind, label, detail }) => [kind, label, detail])).toEqual([
      ['series', 'One Piece', 'Series'],
      ['book', 'One Piece', 'Volume 9 · Eiichirō Oda'],
      ['book', 'One Piece', 'Volume 56 · Eiichirō Oda'],
    ]);
    expect(found.map(({ href }) => href)).toEqual(['/series?isbn=9782723478991', '/book?work=wd%3AQ1', '/book?work=wd%3AQ2']);
  });

  test('finds a book by author, with no accent typed', () => {
    expect(menuEntries('oda 56', [], library, compare).map(({ href }) => href)).toEqual(['/book?work=wd%3AQ2']);
    expect(labels('damasio')).toEqual(['La Horde du Contrevent']);
  });

  test('with no match in the Library: the Search of the app, the words in its address', () => {
    const [search, ...rest] = menuEntries(' Dune & co ', menuScreens(false), library, compare);
    expect(rest).toEqual([]);
    expect(search).toMatchObject({ kind: 'search', label: 'Search for “Dune & co”', href: '/check?mode=search&q=Dune%20%26%20co' });
  });
});
