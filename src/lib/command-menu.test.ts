import { describe, expect, test } from 'vitest';
import { libraryEntries, menuEntries, menuScreens, type MenuBook } from './command-menu';
import { compareText } from './i18n/i18n';

const compare = compareText('en');
const book = (work: string, title: string, change: Partial<MenuBook> = {}): MenuBook => ({ work, title, volumeTitle: null, authors: [], series: null, volume: null, ...change });
const onePiece = { title: 'One Piece', cover: { isbn: '9782723478991' } };
const library = libraryEntries(
  [
    book('wd:Q2', 'One Piece', { volume: '56', series: 'One Piece', authors: ['Eiichirō Oda'] }),
    book('wd:Q1', 'One Piece', { volume: '9', series: 'One Piece', authors: ['Eiichirō Oda'] }),
    book('wd:Q3', 'La Horde du Contrevent', { authors: ['Alain Damasio'] }),
    book('wd:Q4', 'Le Livre', { volumeTitle: 'Tome des cendres' }),
  ],
  // Each book of a Series names it: one entry for the Series.
  new Map([
    ['wd:Q1', onePiece],
    ['wd:Q2', onePiece],
  ]),
);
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

  test('finds a Series once, before its books, by title and Volume order', () => {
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
    expect(labels('cendres')).toEqual(['Le Livre']);
  });

  test('while the Library is read: no Search row, so no row says there is no match', () => {
    expect(menuEntries('dune', menuScreens(false), undefined, compare)).toEqual([]);
    expect(menuEntries('lib', menuScreens(false), undefined, compare).map(({ label }) => label)).toEqual(['Library']);
  });

  test('with no match in the Library: the Search of the app, the words in its address', () => {
    const [search, ...rest] = menuEntries(' Dune & co ', menuScreens(false), library, compare);
    expect(rest).toEqual([]);
    expect(search).toMatchObject({ kind: 'search', label: 'Search for “Dune & co”', href: '/check?mode=search&q=Dune%20%26%20co' });
  });
});
