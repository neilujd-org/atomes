// The Inventaire client (ATO-202) against the fake Inventaire: never the real
// one, whose edits are public.
import { describe, expect, test } from 'vitest';
import { createSeries, inventaireLogin, readInventaire, searchSeries, updateClaim } from './inventaire';
import { fakeAccount, fakeInventaire } from './inventaire.fake';

const edition = (uri: string, isbn: string, work: string) => ({
  uri,
  type: 'edition',
  labels: {},
  claims: { 'wdt:P212': [isbn], 'wdt:P629': [work] },
});
const world = () =>
  fakeInventaire([
    edition('inv:ed56', '978-2-7234-7899-1', 'inv:work56'),
    edition('inv:ed56b', '978-2-7234-0000-1', 'inv:work56'),
    { uri: 'inv:work56', type: 'work', labels: { fr: 'Merci pour tout' }, claims: { 'wdt:P1545': ['65'] } },
    { uri: 'inv:alias', type: 'work', labels: {}, claims: { 'invp:P1': ['wd:Q42'] } },
    edition('inv:ed-alias', '978-0-00-000000-2', 'inv:alias'),
    { uri: 'inv:s9', type: 'serie', labels: { fr: 'Ma série' }, claims: {} },
  ]);

async function signedIn(fake = world()) {
  const login = await inventaireLogin(fake.fetch, fakeAccount.username, fakeAccount.password);
  if (!('session' in login)) throw new Error('no session');
  return { fake, cookie: login.session.cookie };
}

describe('inventaireLogin', () => {
  test('keeps only the session cookies and the username', async () => {
    const login = await inventaireLogin(world().fetch, fakeAccount.username, fakeAccount.password);
    expect(login).toEqual({ session: { username: 'atomes-admin', cookie: 'inventaire:session=s1; inventaire:session.sig=sig-s1' } });
  });

  test('a wrong password is refused, with no text from Inventaire', async () => {
    expect(await inventaireLogin(world().fetch, fakeAccount.username, 'wrong')).toEqual({ refused: true });
  });

  test('a redirect is never followed with the password', async () => {
    const calls: string[] = [];
    const fetch = (url: string, init?: RequestInit) => {
      calls.push(url);
      expect(init?.redirect).toBe('manual');
      return Promise.resolve(new Response('', { status: 302, headers: { location: 'https://elsewhere.test/' } }));
    };
    expect(await inventaireLogin(fetch, 'a', 'b')).toEqual({ unavailable: true });
    expect(calls).toEqual(['https://inventaire.io/api/auth?action=login']);
  });
});

describe('readInventaire', () => {
  test('gives the edition, its Work and the other Editions of the Work, by ISBN', async () => {
    expect(await readInventaire(world().fetch, '9782723478991')).toEqual({
      edition: { uri: 'inv:ed56', works: ['inv:work56'] },
      work: { uri: 'inv:work56', series: [], ordinal: ['65'] },
      otherIsbns: ['9782723400001'],
    });
  });

  test('an ISBN Inventaire does not know has no edition', async () => {
    expect(await readInventaire(world().fetch, '9791099999993')).toEqual({ otherIsbns: [] });
  });

  test('an inv: Work that is a layer over a wd: entity is the wd: entity: an edit there goes to Wikidata', async () => {
    expect(await readInventaire(world().fetch, '9780000000002')).toMatchObject({ work: { uri: 'wd:Q42' } });
  });
});

describe('updateClaim', () => {
  test('changes the claim, with the old value', async () => {
    const { fake, cookie } = await signedIn();
    expect(await updateClaim(fake.fetch, cookie, 'inv:work56', { property: 'wdt:P1545', old: '65', new: '56' })).toEqual({ ok: true });
    expect(fake.entity('inv:work56')?.claims['wdt:P1545']).toEqual(['56']);
  });

  test('an ended session asks for a new link', async () => {
    const { fake, cookie } = await signedIn();
    fake.endSessions();
    expect(await updateClaim(fake.fetch, cookie, 'inv:work56', { property: 'wdt:P179', old: null, new: 'wd:Q673' })).toEqual({ sessionEnded: true });
  });

  test('a refused edit gives the status only, never the text of Inventaire', async () => {
    const { fake, cookie } = await signedIn();
    fake.state.refuse = true;
    expect(await updateClaim(fake.fetch, cookie, 'inv:work56', { property: 'wdt:P179', old: null, new: 'wd:Q673' })).toEqual({ refused: 403 });
  });

  test('never writes to a wd: or isbn: URI', async () => {
    const { fake, cookie } = await signedIn();
    await expect(updateClaim(fake.fetch, cookie, 'wd:Q42', { property: 'wdt:P179', old: null, new: 'wd:Q673' })).rejects.toThrow();
    await expect(updateClaim(fake.fetch, cookie, 'isbn:9782723478991', { property: 'wdt:P179', old: null, new: 'wd:Q673' })).rejects.toThrow();
    expect(fake.writes).toEqual([]);
  });
});

describe('createSeries and searchSeries', () => {
  test('a new Series is a book series with one label, made on inv:', async () => {
    const { fake, cookie } = await signedIn();
    expect(await createSeries(fake.fetch, cookie, 'Une série', 'fre')).toEqual({ uri: 'inv:made1' });
    expect(fake.writes[0].body).toEqual({ prefix: 'inv', labels: { fr: 'Une série' }, claims: { 'wdt:P31': ['wd:Q277759'] } });
  });

  test('the Series of the same title are found', async () => {
    expect(await searchSeries(world().fetch, 'Ma série')).toEqual([{ uri: 'inv:s9', label: 'Ma série' }]);
  });
});
