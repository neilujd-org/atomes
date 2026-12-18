import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { AccountId } from './accounts';
import { createGuestMailSwitch, handleGuestMailRequest, mailNewGuest, type GuestMailSwitch } from './guest-mail';
import { openDatabase } from './migrate';
import { librarySteps } from './migrations';
import type { Mail } from './mail';
import { createProfiles, type Profiles } from './profile';
import { allPartsOff } from '../library/visible';

const julie = 'account-julie' as AccountId;
const paul = 'account-paul' as AccountId;
const site = 'https://atomes.example.org';
let profiles: Profiles;
let setting: GuestMailSwitch;
let sent: Mail[];
let identities: Record<string, { email?: string; did?: `did:${string}` }>;

const send = (fail = false) => (mail: Mail) => {
  if (fail) return Promise.reject(new Error('smtp down for paul@example.org'));
  sent.push(mail);
  return Promise.resolve();
};
const deps = (sendMail = send()) => ({ accounts: { identitiesOf: (id: AccountId) => identities[id] ?? {} }, profiles, setting, sendMail, site });

beforeEach(() => {
  const db = openDatabase(':memory:', librarySteps);
  profiles = createProfiles(db);
  setting = createGuestMailSwitch(db);
  sent = [];
  identities = { [paul]: { email: 'paul@example.org' }, [julie]: { email: 'julie@example.org' } };
  profiles.save(julie, { name: 'Julie', audience: 'private', parts: allPartsOff, indexing: false, giftCheck: false });
});

describe('the mail to a new Guest', () => {
  test('one mail to the Guest, with the display name of the Profile and its link, in the language of their app', async () => {
    await mailNewGuest(deps(), julie, paul, 'fr');

    const link = `${site}/profile/${profiles.settings(julie).link}`;
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'paul@example.org' });
    expect(sent[0].subject).toContain('Julie');
    expect(sent[0].text).toContain('Julie');
    expect(sent[0].text).toContain(link);
    expect(sent[0].html).toContain('lang="fr"');
    expect(sent[0].html).toContain(link);
    expect(sent[0].text).toMatch(/autoris|lecteur/i);
  });

  test('English when the language was not kept, and no record in the mail', async () => {
    await mailNewGuest(deps(), julie, paul, null);

    expect(sent[0].html).toContain('lang="en"');
    expect(sent[0].text).not.toMatch(/ISBN|owned|volume|To Buy/i);
    expect([...sent[0].html!.matchAll(/href="([^"]*)"/g)].map(([, href]) => href).sort()).toEqual(
      [site, `${site}/profile/${profiles.settings(julie).link}`].sort(),
    );
  });

  test('none when the Guest turned the switch off', async () => {
    setting.setWanted(paul, false);

    await mailNewGuest(deps(), julie, paul, 'en');

    expect(sent).toEqual([]);
  });

  test('none for an Account with only an AT Protocol Account', async () => {
    identities[paul] = { did: 'did:plc:paul' as const };

    await mailNewGuest(deps(), julie, paul, 'en');

    expect(sent).toEqual([]);
  });

  test('a send failure is logged with no address and does not throw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(mailNewGuest(deps(send(true)), julie, paul, 'en')).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0][0])).not.toContain('paul@example.org');
    warn.mockRestore();
  });
});

describe('/api/guest-mail', () => {
  const ask = async (account: AccountId, method = 'GET', body?: unknown) => {
    const response = await handleGuestMailRequest(
      new Request('http://x/api/guest-mail', { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
      { account, setting },
    );
    return { status: response.status, body: (await response.json()) as unknown };
  };

  test('on by default, off and on again for the Account only', async () => {
    expect(await ask(paul)).toEqual({ status: 200, body: { acceptedMail: true } });
    expect((await ask(paul, 'PUT', { acceptedMail: false })).body).toEqual({ acceptedMail: false });
    expect((await ask(julie)).body).toEqual({ acceptedMail: true });
    expect((await ask(paul, 'PUT', { acceptedMail: true })).body).toEqual({ acceptedMail: true });
  });

  test('refuses a value that is not true or false', async () => {
    expect(await ask(paul, 'PUT', { acceptedMail: 'no' })).toMatchObject({ status: 400, body: { error: 'InvalidSetting' } });
  });
});
